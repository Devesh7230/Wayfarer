import fs from 'fs';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ApiProviderId,
  ApiProviderQuota,
  ApiRequestLogEntry,
  ChatMessage,
  Destination,
  GeocodeResult,
  LocationPoint,
  MovementState,
  Participant,
  QuotaSnapshot,
  RouteProfile,
  RouteResult,
  Trip,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

const PARTICIPANT_COLORS = [
  '#2563EB', // Cobalt
  '#059669', // Emerald
  '#D97706', // Amber
  '#DC2626', // Crimson
  '#7C3AED', // Violet
  '#0891B2', // Cyan
  '#DB2777', // Rose
  '#4F46E5', // Indigo
];

interface InternalProviderState {
  id: ApiProviderId;
  name: string;
  provider: string;
  policySummary: string;
  burstLimitMs: number;
  minuteLimit: number;
  dailyLimit: number;
  minuteUsed: number;
  minuteWindowStartMs: number;
  dailyUsed: number;
  dailyWindowStartMs: number;
  cacheHits: number;
  lastRequestMs: number | null;
  lastStatus: 'ok' | 'rate_limited' | 'error' | 'idle';
}

interface PersistedStore {
  trips: Record<string, Trip>;
  providers: Record<ApiProviderId, InternalProviderState>;
  recentLogs: ApiRequestLogEntry[];
}

function getUtcDayStartMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function getNextUtcMidnightIso(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
  ).toISOString();
}

function createInitialProviders(nowMs = Date.now()): Record<ApiProviderId, InternalProviderState> {
  const dayStart = getUtcDayStartMs(nowMs);
  return {
    nominatim: {
      id: 'nominatim',
      name: 'Nominatim Geocoding',
      provider: 'OpenStreetMap Foundation',
      policySummary: 'Free OSM Search & Reverse Geocoding · Max 1 req/sec · 30/min · 1,000/day fair-use',
      burstLimitMs: 1000,
      minuteLimit: 30,
      dailyLimit: 1000,
      minuteUsed: 0,
      minuteWindowStartMs: nowMs,
      dailyUsed: 0,
      dailyWindowStartMs: dayStart,
      cacheHits: 0,
      lastRequestMs: null,
      lastStatus: 'idle',
    },
    osrm: {
      id: 'osrm',
      name: 'OSRM Routing & ETA',
      provider: 'Project OSRM Demo Server',
      policySummary: 'Free Driving & Walking Routes · Max 1 req/500ms · 30/min · 500/day fair-use',
      burstLimitMs: 500,
      minuteLimit: 30,
      dailyLimit: 500,
      minuteUsed: 0,
      minuteWindowStartMs: nowMs,
      dailyUsed: 0,
      dailyWindowStartMs: dayStart,
      cacheHits: 0,
      lastRequestMs: null,
      lastStatus: 'idle',
    },
    tiles: {
      id: 'tiles',
      name: 'OpenStreetMap / CARTO Tiles',
      provider: 'CARTO & OSM Contributors',
      policySummary: 'Free MapLibre Raster/Vector Tiles · 250/min · 5,000/day monitored fair-use',
      burstLimitMs: 0,
      minuteLimit: 250,
      dailyLimit: 5000,
      minuteUsed: 0,
      minuteWindowStartMs: nowMs,
      dailyUsed: 0,
      dailyWindowStartMs: dayStart,
      cacheHits: 0,
      lastRequestMs: null,
      lastStatus: 'idle',
    },
  };
}

function loadStore(): PersistedStore {
  const nowMs = Date.now();
  const fallback: PersistedStore = {
    trips: {},
    providers: createInitialProviders(nowMs),
    recentLogs: [],
  };

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      return fallback;
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    const defaults = createInitialProviders(nowMs);
    const providers: Record<ApiProviderId, InternalProviderState> = {
      nominatim: { ...defaults.nominatim, ...(parsed.providers?.nominatim ?? {}) },
      osrm: { ...defaults.osrm, ...(parsed.providers?.osrm ?? {}) },
      tiles: { ...defaults.tiles, ...(parsed.providers?.tiles ?? {}) },
    };

    // Mark all participants offline on fresh server boot until sockets reconnect
    const trips: Record<string, Trip> = {};
    if (parsed.trips && typeof parsed.trips === 'object') {
      for (const [code, trip] of Object.entries(parsed.trips)) {
        if (!trip || typeof trip !== 'object') continue;
        trips[code] = {
          ...trip,
          participants: Array.isArray(trip.participants)
            ? trip.participants.map((p) => ({
                ...p,
                online: false,
                movementState: p.sharingEnabled ? 'offline' : 'paused',
              }))
            : [],
        };
      }
    }

    return {
      trips,
      providers,
      recentLogs: Array.isArray(parsed.recentLogs) ? parsed.recentLogs.slice(0, 40) : [],
    };
  } catch (err) {
    console.error('Failed to load persisted store, starting fresh:', err);
    return fallback;
  }
}

const store = loadStore();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tempFile = `${STORE_FILE}.tmp`;
      fs.writeFileSync(tempFile, JSON.stringify(store, null, 2), 'utf-8');
      fs.renameSync(tempFile, STORE_FILE);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }, 400);
}

function refreshProviderWindows(p: InternalProviderState, nowMs = Date.now()) {
  if (nowMs - p.minuteWindowStartMs >= 60_000) {
    p.minuteUsed = 0;
    p.minuteWindowStartMs = nowMs;
  }
  const currentDayStart = getUtcDayStartMs(nowMs);
  if (p.dailyWindowStartMs < currentDayStart) {
    p.dailyUsed = 0;
    p.dailyWindowStartMs = currentDayStart;
  }
}

function buildQuotaSnapshot(): QuotaSnapshot {
  const nowMs = Date.now();
  const list: ApiProviderQuota[] = (['nominatim', 'osrm', 'tiles'] as ApiProviderId[]).map(
    (id) => {
      const p = store.providers[id];
      refreshProviderWindows(p, nowMs);
      const burstRemaining =
        p.lastRequestMs && p.burstLimitMs > 0
          ? Math.max(0, p.burstLimitMs - (nowMs - p.lastRequestMs))
          : 0;
      return {
        id: p.id,
        name: p.name,
        provider: p.provider,
        policySummary: p.policySummary,
        burstLimitMs: p.burstLimitMs,
        burstCooldownRemainingMs: burstRemaining,
        minuteUsed: p.minuteUsed,
        minuteLimit: p.minuteLimit,
        minuteResetsAt: new Date(p.minuteWindowStartMs + 60_000).toISOString(),
        dailyUsed: p.dailyUsed,
        dailyLimit: p.dailyLimit,
        dailyResetsAt: getNextUtcMidnightIso(nowMs),
        cacheHits: p.cacheHits,
        lastRequestAt: p.lastRequestMs ? new Date(p.lastRequestMs).toISOString() : null,
        lastStatus: p.lastStatus,
      };
    }
  );

  return {
    providers: list,
    recentLogs: store.recentLogs.slice(0, 25),
    serverTime: new Date(nowMs).toISOString(),
  };
}

function recordApiLog(entry: Omit<ApiRequestLogEntry, 'id' | 'timestamp'>) {
  store.recentLogs.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (store.recentLogs.length > 40) {
    store.recentLogs.length = 40;
  }
  scheduleSave();
}

// Simple in-memory caches to save free Nominatim & OSRM quota
const geocodeCache = new Map<string, { expiresAt: number; results: GeocodeResult[] }>();
const reverseCache = new Map<string, { expiresAt: number; label: string }>();
const routeCache = new Map<
  string,
  { expiresAt: number; route: Omit<RouteResult, 'cached' | 'quota'> }
>();

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function generateTripCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return store.trips[code] ? generateTripCode() : code;
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

// Room tracking for WebSockets
const tripRooms = new Map<string, Map<WebSocket, { participantId: string }>>();

function broadcastToTrip(tripCode: string, payload: unknown, excludeWs?: WebSocket) {
  const room = tripRooms.get(tripCode);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const [client] of room.entries()) {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(raw);
    }
  }
}

async function consumeProviderSlot(
  id: 'nominatim' | 'osrm'
): Promise<{ allowed: true } | { allowed: false; reason: string; retryAfterMs: number }> {
  const p = store.providers[id];
  const nowMs = Date.now();
  refreshProviderWindows(p, nowMs);

  if (p.dailyUsed >= p.dailyLimit) {
    p.lastStatus = 'rate_limited';
    return {
      allowed: false,
      reason: `${p.name} daily free limit (${p.dailyLimit}) reached.`,
      retryAfterMs: Date.parse(getNextUtcMidnightIso(nowMs)) - nowMs,
    };
  }

  if (p.minuteUsed >= p.minuteLimit) {
    p.lastStatus = 'rate_limited';
    return {
      allowed: false,
      reason: `${p.name} per-minute limit (${p.minuteLimit}/min) reached.`,
      retryAfterMs: Math.max(1000, p.minuteWindowStartMs + 60_000 - nowMs),
    };
  }

  // Respect strict burst cooldown (wait briefly up to 1.2s if needed so rapid typing works smoothly)
  if (p.lastRequestMs && p.burstLimitMs > 0) {
    const elapsed = nowMs - p.lastRequestMs;
    if (elapsed < p.burstLimitMs) {
      const waitMs = p.burstLimitMs - elapsed;
      if (waitMs <= 1200) {
        await new Promise((r) => setTimeout(r, waitMs));
      } else {
        p.lastStatus = 'rate_limited';
        return {
          allowed: false,
          reason: `${p.name} burst limit cooldown active.`,
          retryAfterMs: waitMs,
        };
      }
    }
  }

  const afterWaitMs = Date.now();
  refreshProviderWindows(p, afterWaitMs);
  p.minuteUsed += 1;
  p.dailyUsed += 1;
  p.lastRequestMs = afterWaitMs;
  p.lastStatus = 'ok';
  scheduleSave();
  return { allowed: true };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Health & Quota endpoints
  app.get('/api/quota', (_req, res) => {
    res.json(buildQuotaSnapshot());
  });

  app.post('/api/quota/tiles', (req, res) => {
    const count = Number(req.body?.count);
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      res.status(400).json({ error: 'Invalid tile count' });
      return;
    }
    const p = store.providers.tiles;
    const nowMs = Date.now();
    refreshProviderWindows(p, nowMs);
    p.minuteUsed = Math.min(p.minuteLimit, p.minuteUsed + count);
    p.dailyUsed = Math.min(p.dailyLimit, p.dailyUsed + count);
    p.lastRequestMs = nowMs;
    p.lastStatus = p.dailyUsed >= p.dailyLimit ? 'rate_limited' : 'ok';
    recordApiLog({
      provider: 'tiles',
      endpoint: `MapLibre Tile Batch (+${count})`,
      cached: false,
      status: 200,
      durationMs: 1,
    });
    res.json(buildQuotaSnapshot());
  });

  // Free Nominatim Geocoding Proxy
  app.get('/api/geocode', async (req, res) => {
    const query = sanitizeText(req.query.q, 140);
    if (query.length < 2) {
      res.status(400).json({ error: 'Query must be at least 2 characters' });
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      store.providers.nominatim.cacheHits += 1;
      recordApiLog({
        provider: 'nominatim',
        endpoint: `/search?q=${query}`,
        cached: true,
        status: 200,
        durationMs: 1,
      });
      res.json({
        results: cached.results,
        cached: true,
        quota: buildQuotaSnapshot(),
      });
      return;
    }

    const slot = await consumeProviderSlot('nominatim');
    if (!slot.allowed) {
      recordApiLog({
        provider: 'nominatim',
        endpoint: `/search?q=${query}`,
        cached: false,
        status: 429,
        durationMs: 1,
      });
      res.status(429).json({
        error: slot.reason,
        retryAfterMs: slot.retryAfterMs,
        quota: buildQuotaSnapshot(),
      });
      return;
    }

    const started = Date.now();
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', query);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('limit', '6');
      url.searchParams.set('addressdetails', '1');

      const response = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'WayfarerTripApp/1.0 (contact@wayfarer-trip.local)',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(8000),
      });

      const durationMs = Date.now() - started;
      if (!response.ok) {
        store.providers.nominatim.lastStatus = response.status === 429 ? 'rate_limited' : 'error';
        recordApiLog({
          provider: 'nominatim',
          endpoint: `/search?q=${query}`,
          cached: false,
          status: response.status,
          durationMs,
        });
        res.status(response.status).json({
          error: `Nominatim returned status ${response.status}`,
          quota: buildQuotaSnapshot(),
        });
        return;
      }

      const rawList = (await response.json()) as Array<{
        place_id: number;
        name?: string;
        display_name: string;
        lat: string;
        lon: string;
        type?: string;
      }>;

      const results: GeocodeResult[] = rawList
        .map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!isValidCoord(lat, lng)) return null;
          const shortName =
            item.name && item.name.trim().length > 0
              ? item.name.trim()
              : item.display_name.split(',')[0].trim();
          return {
            placeId: String(item.place_id),
            name: shortName,
            displayName: item.display_name,
            lat,
            lng,
            type: item.type || 'place',
          };
        })
        .filter((x): x is GeocodeResult => x !== null);

      geocodeCache.set(cacheKey, { expiresAt: Date.now() + 60_000, results });
      recordApiLog({
        provider: 'nominatim',
        endpoint: `/search?q=${query}`,
        cached: false,
        status: 200,
        durationMs,
      });

      res.json({
        results,
        cached: false,
        quota: buildQuotaSnapshot(),
      });
    } catch (err) {
      const durationMs = Date.now() - started;
      store.providers.nominatim.lastStatus = 'error';
      recordApiLog({
        provider: 'nominatim',
        endpoint: `/search?q=${query}`,
        cached: false,
        status: 502,
        durationMs,
      });
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Geocoding lookup failed',
        quota: buildQuotaSnapshot(),
      });
    }
  });

  // Free Nominatim Reverse Geocoding Proxy (for human-readable last location label)
  app.get('/api/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidCoord(lat, lng)) {
      res.status(400).json({ error: 'Invalid coordinates' });
      return;
    }

    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = reverseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      store.providers.nominatim.cacheHits += 1;
      res.json({ label: cached.label, cached: true, quota: buildQuotaSnapshot() });
      return;
    }

    const slot = await consumeProviderSlot('nominatim');
    if (!slot.allowed) {
      res.status(429).json({
        error: slot.reason,
        retryAfterMs: slot.retryAfterMs,
        quota: buildQuotaSnapshot(),
      });
      return;
    }

    const started = Date.now();
    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lng));
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('zoom', '16');

      const response = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'WayfarerTripApp/1.0 (contact@wayfarer-trip.local)',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(7000),
      });

      const durationMs = Date.now() - started;
      if (!response.ok) {
        store.providers.nominatim.lastStatus = 'error';
        recordApiLog({
          provider: 'nominatim',
          endpoint: `/reverse?lat=${lat.toFixed(3)}`,
          cached: false,
          status: response.status,
          durationMs,
        });
        res.status(response.status).json({ error: 'Reverse geocode failed', quota: buildQuotaSnapshot() });
        return;
      }

      const data = (await response.json()) as {
        name?: string;
        display_name?: string;
        address?: Record<string, string>;
      };

      const addr = data.address || {};
      const parts = [
        data.name || addr.road || addr.pedestrian || addr.neighbourhood,
        addr.suburb || addr.city || addr.town || addr.village,
      ].filter(Boolean);
      const label =
        parts.length > 0
          ? parts.join(', ')
          : (data.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`).split(',').slice(0, 2).join(', ');

      reverseCache.set(cacheKey, { expiresAt: Date.now() + 180_000, label });
      recordApiLog({
        provider: 'nominatim',
        endpoint: `/reverse?lat=${lat.toFixed(3)}`,
        cached: false,
        status: 200,
        durationMs,
      });

      res.json({ label, cached: false, quota: buildQuotaSnapshot() });
    } catch {
      store.providers.nominatim.lastStatus = 'error';
      res.status(502).json({ error: 'Reverse geocoding failed', quota: buildQuotaSnapshot() });
    }
  });

  // Google Maps Share Link Parser (SSRF-safe allowlist + manual redirect validation)
  const isAllowedGoogleMapsHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    if (host === 'maps.app.goo.gl' || host === 'goo.gl') return true;
    return /^(www\.|maps\.)?google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/.test(host);
  };

  const extractGoogleUrlFromText = (rawText: string): URL | null => {
    const match = rawText.match(/https?:\/\/[^\s"'<>]+/i);
    const candidate = match ? match[0] : rawText.trim();
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (!isAllowedGoogleMapsHost(parsed.hostname)) return null;
      // Upgrade http to https for outbound requests
      parsed.protocol = 'https:';
      return parsed;
    } catch {
      return null;
    }
  };

  const parseCoordsAndPlaceFromUrl = (
    u: URL
  ): { lat: number | null; lng: number | null; name: string | null } => {
    const fullStr = decodeURIComponent(u.pathname + u.search + u.hash);

    let lat: number | null = null;
    let lng: number | null = null;
    let name: string | null = null;

    // 1. Exact pin coords !3d<lat>!4d<lng>
    const pinMatches = [...fullStr.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
    if (pinMatches.length > 0) {
      const last = pinMatches[pinMatches.length - 1];
      const pLat = Number(last[1]);
      const pLng = Number(last[2]);
      if (isValidCoord(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }

    // 2. Camera center @<lat>,<lng>
    if (lat === null || lng === null) {
      const atMatch = fullStr.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
      if (atMatch) {
        const aLat = Number(atMatch[1]);
        const aLng = Number(atMatch[2]);
        if (isValidCoord(aLat, aLng)) {
          lat = aLat;
          lng = aLng;
        }
      }
    }

    // 3. Query params: q, query, destination, ll, center, sll
    for (const key of ['q', 'query', 'destination', 'll', 'center', 'sll']) {
      const val = u.searchParams.get(key);
      if (!val) continue;
      const coordMatch = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (coordMatch) {
        const qLat = Number(coordMatch[1]);
        const qLng = Number(coordMatch[2]);
        if (isValidCoord(qLat, qLng) && lat === null) {
          lat = qLat;
          lng = qLng;
        }
      } else if (!name && val.trim().length > 1 && val.trim().toLowerCase() !== 'my location') {
        name = val.trim();
      }
    }

    // 4. Pathname segments: /maps/place/<Name>/ or /maps/search/<Name>/ or /maps/dir/<Origin>/<Dest>/
    const placeMatch = u.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (placeMatch && placeMatch[1]) {
      name = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
    } else if (!name) {
      const searchMatch = u.pathname.match(/\/maps\/search\/([^/@]+)/);
      if (searchMatch && searchMatch[1]) {
        name = decodeURIComponent(searchMatch[1].replace(/\+/g, ' ')).trim();
      } else {
        const dirMatch = u.pathname.match(/\/maps\/dir\/[^/]*\/([^/@]+)/);
        if (dirMatch && dirMatch[1] && dirMatch[1] !== 'data=') {
          name = decodeURIComponent(dirMatch[1].replace(/\+/g, ' ')).trim();
        }
      }
    }

    return { lat, lng, name };
  };

  app.post('/api/parse-map-link', async (req, res) => {
    const rawText = sanitizeText(req.body?.url, 1500);
    const initialUrl = extractGoogleUrlFromText(rawText);
    if (!initialUrl) {
      res.status(400).json({
        error: 'Please paste a valid Google Maps link (maps.app.goo.gl or google.com/maps).',
      });
      return;
    }

    let finalUrl = initialUrl;

    // Expand short share links (maps.app.goo.gl / goo.gl) with strict redirect allowlist
    if (finalUrl.hostname === 'maps.app.goo.gl' || finalUrl.hostname === 'goo.gl') {
      try {
        let current = finalUrl;
        for (let hop = 0; hop < 5; hop++) {
          const resp = await fetch(current.toString(), {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; WayfarerTripApp/1.0)',
            },
            signal: AbortSignal.timeout(6000),
          });
          const loc = resp.headers.get('location');
          if (loc && resp.status >= 300 && resp.status < 400) {
            const nextUrl = new URL(loc, current);
            if (nextUrl.protocol !== 'https:' || !isAllowedGoogleMapsHost(nextUrl.hostname)) {
              res.status(400).json({
                error: 'Redirect left allowed Google Maps domains.',
              });
              return;
            }
            current = nextUrl;
            finalUrl = current;
            const parsedCheck = parseCoordsAndPlaceFromUrl(finalUrl);
            if (parsedCheck.lat !== null && parsedCheck.lng !== null) {
              break;
            }
          } else {
            // Check canonical/og URL in HTML meta if Google returns 200 landing page
            if (resp.ok) {
              const html = await resp.text();
              const metaMatch =
                html.match(/https:\/\/(?:www\.|maps\.)?google\.[^"'\s<>]+\/maps[^"'\s<>]*/i) ||
                html.match(/content="0;\s*url=([^"]+)"/i);
              if (metaMatch) {
                const candidate = metaMatch[1] || metaMatch[0];
                const nextUrl = new URL(candidate.replace(/&amp;/g, '&'), current);
                if (nextUrl.protocol === 'https:' && isAllowedGoogleMapsHost(nextUrl.hostname)) {
                  finalUrl = nextUrl;
                }
              }
            }
            break;
          }
        }
      } catch {
        res.status(502).json({
          error:
            'Could not expand short Google Maps link. Try copying the full URL from your browser or searching the place name directly.',
        });
        return;
      }
    }

    let { lat, lng, name } = parseCoordsAndPlaceFromUrl(finalUrl);

    // If we found a place name without coordinates, resolve via Nominatim (tracked in quota)
    if ((lat === null || lng === null) && name) {
      const cacheKey = name.toLowerCase();
      const cached = geocodeCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now() && cached.results.length > 0) {
        store.providers.nominatim.cacheHits += 1;
        const hit = cached.results[0];
        res.json({
          result: hit,
          source: 'google_maps_link_plus_nominatim_cache',
          expandedUrl: finalUrl.toString(),
          quota: buildQuotaSnapshot(),
        });
        return;
      }

      const slot = await consumeProviderSlot('nominatim');
      if (slot.allowed) {
        try {
          const url = new URL('https://nominatim.openstreetmap.org/search');
          url.searchParams.set('q', name);
          url.searchParams.set('format', 'jsonv2');
          url.searchParams.set('limit', '1');
          const started = Date.now();
          const geoResp = await fetch(url.toString(), {
            headers: {
              'User-Agent': 'WayfarerTripApp/1.0 (contact@wayfarer-trip.local)',
              'Accept-Language': 'en',
            },
            signal: AbortSignal.timeout(7000),
          });
          const durationMs = Date.now() - started;
          if (geoResp.ok) {
            const items = (await geoResp.json()) as Array<{
              place_id: number;
              name?: string;
              display_name: string;
              lat: string;
              lon: string;
              type?: string;
            }>;
            recordApiLog({
              provider: 'nominatim',
              endpoint: `/search?q=${name} (from Google link)`,
              cached: false,
              status: 200,
              durationMs,
            });
            if (items[0]) {
              const gLat = Number(items[0].lat);
              const gLng = Number(items[0].lon);
              if (isValidCoord(gLat, gLng)) {
                const result: GeocodeResult = {
                  placeId: `gmaps-${items[0].place_id}`,
                  name: items[0].name || name,
                  displayName: items[0].display_name,
                  lat: gLat,
                  lng: gLng,
                  type: items[0].type || 'place',
                };
                res.json({
                  result,
                  source: 'google_maps_link_plus_nominatim',
                  expandedUrl: finalUrl.toString(),
                  quota: buildQuotaSnapshot(),
                });
                return;
              }
            }
          }
        } catch {
          // fall through to error if coords still missing
        }
      }
    }

    if (lat === null || lng === null || !isValidCoord(lat, lng)) {
      res.status(422).json({
        error:
          'Could not find coordinates in that Google Maps link. Try copying the full URL after selecting a pin in Google Maps.',
        expandedUrl: finalUrl.toString(),
        quota: buildQuotaSnapshot(),
      });
      return;
    }

    // If we have coordinates but no readable place name, fetch reverse label gently
    let displayName = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (!name) {
      const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      const cachedRev = reverseCache.get(cacheKey);
      if (cachedRev && cachedRev.expiresAt > Date.now()) {
        name = cachedRev.label;
        displayName = cachedRev.label;
      } else {
        const slot = await consumeProviderSlot('nominatim');
        if (slot.allowed) {
          try {
            const url = new URL('https://nominatim.openstreetmap.org/reverse');
            url.searchParams.set('lat', String(lat));
            url.searchParams.set('lon', String(lng));
            url.searchParams.set('format', 'jsonv2');
            url.searchParams.set('zoom', '16');
            const started = Date.now();
            const revResp = await fetch(url.toString(), {
              headers: {
                'User-Agent': 'WayfarerTripApp/1.0 (contact@wayfarer-trip.local)',
                'Accept-Language': 'en',
              },
              signal: AbortSignal.timeout(6000),
            });
            if (revResp.ok) {
              const revData = (await revResp.json()) as {
                name?: string;
                display_name?: string;
              };
              recordApiLog({
                provider: 'nominatim',
                endpoint: `/reverse?lat=${lat.toFixed(3)} (from Google link)`,
                cached: false,
                status: 200,
                durationMs: Date.now() - started,
              });
              name =
                revData.name ||
                revData.display_name?.split(',')[0]?.trim() ||
                'Google Maps Pin';
              displayName = revData.display_name || displayName;
            }
          } catch {
            // fallback cleanly
          }
        }
      }
    } else {
      displayName = `${name} (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    }

    const result: GeocodeResult = {
      placeId: `gmaps-${lat.toFixed(5)}-${lng.toFixed(5)}`,
      name: name || 'Google Maps Destination',
      displayName,
      lat,
      lng,
      type: 'google_maps_link',
    };

    res.json({
      result,
      source: 'google_maps_link',
      expandedUrl: finalUrl.toString(),
      quota: buildQuotaSnapshot(),
    });
  });

  // Free OSRM Routing & ETA Proxy
  app.post('/api/route', async (req, res) => {
    const profile: RouteProfile = req.body?.profile === 'foot' ? 'foot' : 'driving';
    const rawPoints = req.body?.waypoints;
    if (!Array.isArray(rawPoints) || rawPoints.length < 2 || rawPoints.length > 10) {
      res.status(400).json({ error: 'Provide between 2 and 10 waypoints' });
      return;
    }

    const waypoints: { lat: number; lng: number }[] = [];
    for (const pt of rawPoints) {
      const lat = Number(pt?.lat);
      const lng = Number(pt?.lng);
      if (!isValidCoord(lat, lng)) {
        res.status(400).json({ error: 'Invalid waypoint coordinates' });
        return;
      }
      waypoints.push({ lat, lng });
    }

    const coordString = waypoints.map((w) => `${w.lng.toFixed(5)},${w.lat.toFixed(5)}`).join(';');
    const cacheKey = `${profile}:${coordString}`;
    const cached = routeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      store.providers.osrm.cacheHits += 1;
      recordApiLog({
        provider: 'osrm',
        endpoint: `/route/v1/${profile} (${waypoints.length} pts)`,
        cached: true,
        status: 200,
        durationMs: 1,
      });
      res.json({ ...cached.route, cached: true, quota: buildQuotaSnapshot() });
      return;
    }

    const slot = await consumeProviderSlot('osrm');
    if (!slot.allowed) {
      recordApiLog({
        provider: 'osrm',
        endpoint: `/route/v1/${profile}`,
        cached: false,
        status: 429,
        durationMs: 1,
      });
      res.status(429).json({
        error: slot.reason,
        retryAfterMs: slot.retryAfterMs,
        quota: buildQuotaSnapshot(),
      });
      return;
    }

    const started = Date.now();
    try {
      const url = `https://router.project-osrm.org/route/v1/${profile}/${coordString}?overview=full&geometries=geojson&steps=false`;
      const response = await fetch(url, {
        headers: { 'User-Agent': 'WayfarerTripApp/1.0' },
        signal: AbortSignal.timeout(9000),
      });
      const durationMs = Date.now() - started;

      if (!response.ok) {
        store.providers.osrm.lastStatus = 'error';
        recordApiLog({
          provider: 'osrm',
          endpoint: `/route/v1/${profile}`,
          cached: false,
          status: response.status,
          durationMs,
        });
        res.status(response.status).json({ error: 'Routing service unavailable', quota: buildQuotaSnapshot() });
        return;
      }

      const data = (await response.json()) as {
        code: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry: { type: 'LineString'; coordinates: [number, number][] };
          legs?: Array<{ distance: number; duration: number }>;
        }>;
      };

      if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
        res.status(404).json({ error: 'No route found between waypoints', quota: buildQuotaSnapshot() });
        return;
      }

      const best = data.routes[0];
      const routePayload: Omit<RouteResult, 'cached' | 'quota'> = {
        distanceMeters: best.distance,
        durationSeconds: best.duration,
        geometry: best.geometry,
        legs: (best.legs || []).map((l) => ({
          distanceMeters: l.distance,
          durationSeconds: l.duration,
        })),
      };

      routeCache.set(cacheKey, { expiresAt: Date.now() + 20_000, route: routePayload });
      recordApiLog({
        provider: 'osrm',
        endpoint: `/route/v1/${profile} (${waypoints.length} pts)`,
        cached: false,
        status: 200,
        durationMs,
      });

      res.json({ ...routePayload, cached: false, quota: buildQuotaSnapshot() });
    } catch (err) {
      store.providers.osrm.lastStatus = 'error';
      recordApiLog({
        provider: 'osrm',
        endpoint: `/route/v1/${profile}`,
        cached: false,
        status: 502,
        durationMs: Date.now() - started,
      });
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Routing failed',
        quota: buildQuotaSnapshot(),
      });
    }
  });

  // Trip REST endpoints (Creation, Join Lookup, History)
  app.get('/api/trips', (_req, res) => {
    const list = Object.values(store.trips).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    res.json({ trips: list });
  });

  app.get('/api/trips/:code', (req, res) => {
    const code = sanitizeText(req.params.code, 16).toUpperCase();
    const trip = store.trips[code];
    if (!trip) {
      res.status(404).json({ error: 'Trip not found' });
      return;
    }
    res.json({ trip });
  });

  app.post('/api/trips', (req, res) => {
    const title = sanitizeText(req.body?.title, 80) || 'Group Meetup Trip';
    const hostName = sanitizeText(req.body?.hostName, 40) || 'Trip Host';
    const hostId = sanitizeText(req.body?.hostId, 64) || crypto.randomUUID();
    const routeProfile: RouteProfile = req.body?.routeProfile === 'foot' ? 'foot' : 'driving';
    const rawDestinations = Array.isArray(req.body?.destinations) ? req.body.destinations : [];

    const destinations: Destination[] = [];
    for (const d of rawDestinations.slice(0, 8)) {
      const lat = Number(d?.lat);
      const lng = Number(d?.lng);
      if (!isValidCoord(lat, lng)) continue;
      destinations.push({
        id: crypto.randomUUID(),
        name: sanitizeText(d?.name, 80) || 'Destination',
        displayName: sanitizeText(d?.displayName, 200) || sanitizeText(d?.name, 80) || 'Destination',
        lat,
        lng,
        addedBy: hostName,
        addedAt: new Date().toISOString(),
        arrivedParticipantIds: [],
      });
    }

    const code = generateTripCode();
    const nowIso = new Date().toISOString();

    const hostLocation: LocationPoint | null = isValidCoord(
      req.body?.location?.lat,
      req.body?.location?.lng
    )
      ? {
          lat: Number(req.body.location.lat),
          lng: Number(req.body.location.lng),
          accuracy: typeof req.body.location.accuracy === 'number' ? req.body.location.accuracy : null,
          speed: typeof req.body.location.speed === 'number' ? req.body.location.speed : null,
          heading: typeof req.body.location.heading === 'number' ? req.body.location.heading : null,
          updatedAt: nowIso,
        }
      : null;

    const hostParticipant: Participant = {
      id: hostId,
      name: hostName,
      color: PARTICIPANT_COLORS[0],
      isHost: true,
      online: true,
      sharingEnabled: Boolean(hostLocation),
      movementState: hostLocation ? 'stopped' : 'paused',
      statusText: 'Created trip',
      batteryLevel:
        typeof req.body?.batteryLevel === 'number'
          ? Math.max(0, Math.min(100, Math.round(req.body.batteryLevel)))
          : null,
      batteryCharging:
        typeof req.body?.batteryCharging === 'boolean' ? req.body.batteryCharging : null,
      batterySource:
        req.body?.batterySource === 'hardware' || req.body?.batterySource === 'manual'
          ? req.body.batterySource
          : 'unavailable',
      location: hostLocation,
      lastLocation: hostLocation,
      lastSeenAt: nowIso,
      joinedAt: nowIso,
      totalDistanceMeters: 0,
    };

    const trip: Trip = {
      code,
      title,
      status: 'active',
      routeProfile,
      createdAt: nowIso,
      endedAt: null,
      hostId,
      destinations,
      participants: [hostParticipant],
      messages: [
        {
          id: crypto.randomUUID(),
          tripCode: code,
          senderId: 'system',
          senderName: 'Wayfarer',
          senderColor: '#2563EB',
          text: `${hostName} started "${title}". Share invite code ${code} with friends.`,
          type: 'system',
          createdAt: nowIso,
        },
      ],
      totalRouteDistanceMeters: 0,
      estimatedDurationSeconds: 0,
    };

    store.trips[code] = trip;
    scheduleSave();
    res.status(201).json({ trip });
  });

  app.post('/api/trips/:code/end', (req, res) => {
    const code = sanitizeText(req.params.code, 16).toUpperCase();
    const trip = store.trips[code];
    if (!trip) {
      res.status(404).json({ error: 'Trip not found' });
      return;
    }
    const actorName = sanitizeText(req.body?.actorName, 40) || 'Member';
    const nowIso = new Date().toISOString();
    trip.status = 'completed';
    trip.endedAt = nowIso;
    trip.messages.push({
      id: crypto.randomUUID(),
      tripCode: code,
      senderId: 'system',
      senderName: 'Wayfarer',
      senderColor: '#64748B',
      text: `${actorName} ended the trip and archived it to Trip History.`,
      type: 'system',
      createdAt: nowIso,
    });
    scheduleSave();
    broadcastToTrip(code, { type: 'trip:state', trip });
    res.json({ trip });
  });

  app.delete('/api/trips/:code', (req, res) => {
    const code = sanitizeText(req.params.code, 16).toUpperCase();
    if (!store.trips[code]) {
      res.status(404).json({ error: 'Trip not found' });
      return;
    }
    delete store.trips[code];
    scheduleSave();
    res.json({ deleted: true });
  });

  // Vite or Static Frontend Middleware
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let currentTripCode: string | null = null;
    let currentParticipantId: string | null = null;

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (type === 'trip:join') {
        const code = sanitizeText(msg.tripCode, 16).toUpperCase();
        const trip = store.trips[code];
        if (!trip) {
          ws.send(JSON.stringify({ type: 'error', error: 'Trip not found' }));
          return;
        }

        const participantId = sanitizeText(msg.participantId, 64) || crypto.randomUUID();
        const name = sanitizeText(msg.name, 40) || 'Friend';
        const nowIso = new Date().toISOString();

        // Remove from previous room if switching
        if (currentTripCode && tripRooms.has(currentTripCode)) {
          tripRooms.get(currentTripCode)?.delete(ws);
        }

        currentTripCode = code;
        currentParticipantId = participantId;

        if (!tripRooms.has(code)) {
          tripRooms.set(code, new Map());
        }
        tripRooms.get(code)!.set(ws, { participantId });

        let participant = trip.participants.find((p) => p.id === participantId);
        const isNewMember = !participant;
        const rawLoc = msg.location as Record<string, unknown> | undefined;
        const incomingLoc: LocationPoint | null =
          rawLoc && isValidCoord(rawLoc.lat, rawLoc.lng)
            ? {
                lat: Number(rawLoc.lat),
                lng: Number(rawLoc.lng),
                accuracy: typeof rawLoc.accuracy === 'number' ? rawLoc.accuracy : null,
                speed: typeof rawLoc.speed === 'number' ? rawLoc.speed : null,
                heading: typeof rawLoc.heading === 'number' ? rawLoc.heading : null,
                updatedAt: nowIso,
                placeLabel: sanitizeText(rawLoc.placeLabel, 120) || undefined,
              }
            : null;

        if (!participant) {
          const color = PARTICIPANT_COLORS[trip.participants.length % PARTICIPANT_COLORS.length];
          participant = {
            id: participantId,
            name,
            color,
            isHost: trip.hostId === participantId,
            online: true,
            sharingEnabled: Boolean(incomingLoc),
            movementState: incomingLoc ? 'stopped' : 'paused',
            statusText: sanitizeText(msg.statusText, 60) || 'Joined trip',
            batteryLevel:
              typeof msg.batteryLevel === 'number'
                ? Math.max(0, Math.min(100, Math.round(msg.batteryLevel)))
                : null,
            batteryCharging:
              typeof msg.batteryCharging === 'boolean' ? msg.batteryCharging : null,
            batterySource:
              msg.batterySource === 'hardware' || msg.batterySource === 'manual'
                ? msg.batterySource
                : 'unavailable',
            location: incomingLoc,
            lastLocation: incomingLoc,
            lastSeenAt: nowIso,
            joinedAt: nowIso,
            totalDistanceMeters: 0,
          };
          trip.participants.push(participant);
        } else {
          participant.name = name || participant.name;
          participant.online = true;
          participant.lastSeenAt = nowIso;
          if (incomingLoc) {
            participant.location = incomingLoc;
            participant.lastLocation = incomingLoc;
          }
          if (typeof msg.batteryLevel === 'number') {
            participant.batteryLevel = Math.max(0, Math.min(100, Math.round(msg.batteryLevel)));
          }
          if (typeof msg.batteryCharging === 'boolean') {
            participant.batteryCharging = msg.batteryCharging;
          }
          if (msg.batterySource === 'hardware' || msg.batterySource === 'manual') {
            participant.batterySource = msg.batterySource;
          }
        }

        if (isNewMember) {
          trip.messages.push({
            id: crypto.randomUUID(),
            tripCode: code,
            senderId: 'system',
            senderName: 'Wayfarer',
            senderColor: participant.color,
            text: `${participant.name} joined the trip.`,
            type: 'system',
            createdAt: nowIso,
          });
        }

        scheduleSave();
        ws.send(JSON.stringify({ type: 'trip:state', trip }));
        broadcastToTrip(code, { type: 'trip:state', trip }, ws);
        return;
      }

      if (!currentTripCode || !currentParticipantId) return;
      const trip = store.trips[currentTripCode];
      if (!trip) return;
      const participant = trip.participants.find((p) => p.id === currentParticipantId);
      if (!participant) return;

      if (type === 'location:update') {
        const nowIso = new Date().toISOString();
        const sharingEnabled =
          typeof msg.sharingEnabled === 'boolean'
            ? msg.sharingEnabled
            : participant.sharingEnabled;
        participant.sharingEnabled = sharingEnabled;
        participant.online = true;
        participant.lastSeenAt = nowIso;

        if (typeof msg.statusText === 'string') {
          participant.statusText = sanitizeText(msg.statusText, 60) || participant.statusText;
        }
        if (typeof msg.batteryLevel === 'number') {
          participant.batteryLevel = Math.max(0, Math.min(100, Math.round(msg.batteryLevel)));
        }
        if (typeof msg.batteryCharging === 'boolean') {
          participant.batteryCharging = msg.batteryCharging;
        }
        if (msg.batterySource === 'hardware' || msg.batterySource === 'manual' || msg.batterySource === 'unavailable') {
          participant.batterySource = msg.batterySource;
        }

        const rawLoc = msg.location as Record<string, unknown> | undefined;
        if (sharingEnabled && rawLoc && isValidCoord(rawLoc.lat, rawLoc.lng)) {
          const lat = Number(rawLoc.lat);
          const lng = Number(rawLoc.lng);
          const speed = typeof rawLoc.speed === 'number' && Number.isFinite(rawLoc.speed) ? rawLoc.speed : null;

          // Compute delta distance & movement state
          let movedMeters = 0;
          if (participant.lastLocation) {
            movedMeters = haversineMeters(
              participant.lastLocation.lat,
              participant.lastLocation.lng,
              lat,
              lng
            );
            if (movedMeters >= 3 && movedMeters < 5000) {
              participant.totalDistanceMeters += movedMeters;
            }
          }

          const isMoving = (speed !== null && speed > 0.7) || movedMeters >= 4;
          const movementState: MovementState = isMoving ? 'moving' : 'stopped';
          participant.movementState = movementState;

          const newLoc: LocationPoint = {
            lat,
            lng,
            accuracy: typeof rawLoc.accuracy === 'number' ? rawLoc.accuracy : null,
            speed,
            heading: typeof rawLoc.heading === 'number' ? rawLoc.heading : null,
            updatedAt: nowIso,
            placeLabel:
              sanitizeText(rawLoc.placeLabel, 120) || participant.lastLocation?.placeLabel,
          };

          participant.location = newLoc;
          participant.lastLocation = newLoc;

          // Check destination proximity (<= 75m triggers arrival notification!)
          for (const dest of trip.destinations) {
            if (!dest.arrivedParticipantIds.includes(participant.id)) {
              const distToDest = haversineMeters(lat, lng, dest.lat, dest.lng);
              if (distToDest <= 75) {
                dest.arrivedParticipantIds.push(participant.id);
                const arrivalMsg: ChatMessage = {
                  id: crypto.randomUUID(),
                  tripCode: trip.code,
                  senderId: participant.id,
                  senderName: participant.name,
                  senderColor: participant.color,
                  text: `${participant.name} reached ${dest.name}!`,
                  type: 'arrival',
                  createdAt: nowIso,
                };
                trip.messages.push(arrivalMsg);
                broadcastToTrip(trip.code, {
                  type: 'arrival:notified',
                  participantId: participant.id,
                  participantName: participant.name,
                  destinationId: dest.id,
                  destinationName: dest.name,
                });
              }
            }
          }
        } else if (!sharingEnabled) {
          participant.location = null;
          participant.movementState = 'paused';
        }

        scheduleSave();
        broadcastToTrip(trip.code, { type: 'trip:state', trip });
        return;
      }

      if (type === 'destinations:update') {
        const rawList = Array.isArray(msg.destinations) ? msg.destinations : [];
        const updated: Destination[] = [];
        for (const d of rawList.slice(0, 8)) {
          const lat = Number((d as Record<string, unknown>)?.lat);
          const lng = Number((d as Record<string, unknown>)?.lng);
          if (!isValidCoord(lat, lng)) continue;
          const existingId = sanitizeText((d as Record<string, unknown>)?.id, 64);
          const prev = trip.destinations.find((x) => x.id === existingId);
          updated.push({
            id: existingId || crypto.randomUUID(),
            name: sanitizeText((d as Record<string, unknown>)?.name, 80) || 'Stop',
            displayName: sanitizeText((d as Record<string, unknown>)?.displayName, 200) || 'Stop',
            lat,
            lng,
            addedBy: prev?.addedBy || participant.name,
            addedAt: prev?.addedAt || new Date().toISOString(),
            arrivedParticipantIds: prev?.arrivedParticipantIds || [],
          });
        }
        trip.destinations = updated;
        if (msg.routeProfile === 'foot' || msg.routeProfile === 'driving') {
          trip.routeProfile = msg.routeProfile;
        }
        if (typeof msg.totalRouteDistanceMeters === 'number' && Number.isFinite(msg.totalRouteDistanceMeters)) {
          trip.totalRouteDistanceMeters = msg.totalRouteDistanceMeters;
        }
        if (typeof msg.estimatedDurationSeconds === 'number' && Number.isFinite(msg.estimatedDurationSeconds)) {
          trip.estimatedDurationSeconds = msg.estimatedDurationSeconds;
        }
        scheduleSave();
        broadcastToTrip(trip.code, { type: 'trip:state', trip });
        return;
      }

      if (type === 'chat:send') {
        const text = sanitizeText(msg.text, 400);
        if (!text) return;
        const chatMsg: ChatMessage = {
          id: crypto.randomUUID(),
          tripCode: trip.code,
          senderId: participant.id,
          senderName: participant.name,
          senderColor: participant.color,
          text,
          type: 'chat',
          createdAt: new Date().toISOString(),
        };
        trip.messages.push(chatMsg);
        if (trip.messages.length > 150) {
          trip.messages = trip.messages.slice(-150);
        }
        scheduleSave();
        broadcastToTrip(trip.code, { type: 'trip:state', trip });
      }
    });

    ws.on('close', () => {
      if (currentTripCode && tripRooms.has(currentTripCode)) {
        tripRooms.get(currentTripCode)!.delete(ws);
      }
      if (currentTripCode && currentParticipantId) {
        const trip = store.trips[currentTripCode];
        if (trip) {
          const p = trip.participants.find((x) => x.id === currentParticipantId);
          if (p) {
            p.online = false;
            p.movementState = p.sharingEnabled ? 'offline' : 'paused';
            p.lastSeenAt = new Date().toISOString();
            scheduleSave();
            broadcastToTrip(currentTripCode, { type: 'trip:state', trip });
          }
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Wayfarer server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Wayfarer server:', err);
  process.exit(1);
});
