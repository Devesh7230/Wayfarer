import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  Flag,
  MapPin,
  Trash2,
} from 'lucide-react';
import type {
  Destination,
  GeocodeResult,
  LocationPoint,
  QuotaSnapshot,
  RouteProfile,
  RouteResult,
  Trip,
} from './types';
import { formatDistance, formatDuration, haversineDistanceMeters } from './utils/geo';
import { LiveMap } from './components/LiveMap';
import { DestinationSearch } from './components/DestinationSearch';
import { ParticipantList } from './components/ParticipantList';
import { TripChat } from './components/TripChat';
import { CrowdCompass } from './components/CrowdCompass';
import { TripHistoryView } from './components/TripHistoryView';
import { ApiQuotaView } from './components/ApiQuotaView';
import { TripSetupCard } from './components/TripSetupCard';

type ActiveTab = 'trip' | 'compass' | 'history' | 'quotas';
type SidePanelTab = 'members' | 'chat';

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<{
    level: number;
    charging: boolean;
    addEventListener: (type: string, listener: () => void) => void;
    removeEventListener: (type: string, listener: () => void) => void;
  }>;
}

function getOrCreateParticipantId(): string {
  const key = 'wayfarer_participant_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function getSavedName(): string {
  try {
    return localStorage.getItem('wayfarer_display_name') || '';
  } catch {
    return '';
  }
}

export default function App() {
  const [participantId] = useState<string>(() => getOrCreateParticipantId());
  const [displayName, setDisplayName] = useState<string>(() => getSavedName());

  // Navigation & Setup State
  const [activeTab, setActiveTab] = useState<ActiveTab>('trip');
  const [sideTab, setSideTab] = useState<SidePanelTab>('members');
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [clonedDestinations, setClonedDestinations] = useState<GeocodeResult[]>([]);

  // Active Trip State
  const [trip, setTrip] = useState<Trip | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [pinDropMode, setPinDropMode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [arrivalBanner, setArrivalBanner] = useState<string | null>(null);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const lastSeenMsgCountRef = useRef(0);

  // Local Sensor & Location State
  const [sharingEnabled, setSharingEnabled] = useState(true);
  const [statusText, setStatusText] = useState('On the way');
  const [myLocation, setMyLocation] = useState<LocationPoint | null>(null);
  const [gpsStatusNote, setGpsStatusNote] = useState<string | null>(null);
  const [manualLocationLock, setManualLocationLock] = useState(false);

  // Battery State
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [batteryCharging, setBatteryCharging] = useState<boolean | null>(null);
  const [batterySource, setBatterySource] = useState<'hardware' | 'manual' | 'unavailable'>(
    'unavailable'
  );

  // Routing State (OSRM)
  const [route, setRoute] = useState<RouteResult | null>(null);

  // History & Quota State
  const [historyTrips, setHistoryTrips] = useState<Trip[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);
  const [quotaRefreshing, setQuotaRefreshing] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const tripRef = useRef<Trip | null>(null);
  tripRef.current = trip;

  // Read URL ?trip=CODE or ?gmaps=URL on first mount
  const initialQueryCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('trip') || '').trim().toUpperCase();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const gmapsUrl = params.get('gmaps');
    if (!gmapsUrl) return;
    fetch('/api/parse-map-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: gmapsUrl }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.quota) setQuota(data.quota);
        if (data.result) {
          setClonedDestinations([data.result as GeocodeResult]);
        } else if (data.error) {
          setSetupError(data.error);
        }
      })
      .catch(() => {
        setSetupError('Could not import destination from ?gmaps link');
      });
  }, []);

  // Load Battery API if supported
  useEffect(() => {
    const nav = navigator as NavigatorWithBattery;
    if (!nav.getBattery) {
      setBatteryLevel(85);
      setBatteryCharging(false);
      setBatterySource('manual');
      return;
    }

    let batteryObj: Awaited<ReturnType<NonNullable<NavigatorWithBattery['getBattery']>>> | null =
      null;

    const syncBattery = () => {
      if (!batteryObj) return;
      setBatteryLevel(Math.round(batteryObj.level * 100));
      setBatteryCharging(Boolean(batteryObj.charging));
      setBatterySource('hardware');
    };

    nav
      .getBattery()
      .then((bat) => {
        batteryObj = bat;
        syncBattery();
        bat.addEventListener('levelchange', syncBattery);
        bat.addEventListener('chargingchange', syncBattery);
      })
      .catch(() => {
        setBatteryLevel(85);
        setBatteryCharging(false);
        setBatterySource('manual');
      });

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  // Fetch initial quota snapshot
  const refreshQuota = useCallback(async () => {
    setQuotaRefreshing(true);
    try {
      const res = await fetch('/api/quota');
      if (res.ok) {
        const data = (await res.json()) as QuotaSnapshot;
        setQuota(data);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setQuotaRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refreshQuota();
  }, [refreshQuota]);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch('/api/trips');
      if (res.ok) {
        const data = (await res.json()) as { trips: Trip[] };
        setHistoryTrips(data.trips || []);
      }
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'history') {
      fetchHistory();
    } else if (activeTab === 'quotas') {
      refreshQuota();
    }
  }, [activeTab, fetchHistory, refreshQuota]);

  // Reverse geocode sparingly when user drops a pin or first GPS fix arrives
  const reverseGeocodeLabel = useCallback(
    async (lat: number, lng: number): Promise<string | undefined> => {
      try {
        const res = await fetch(
          `/api/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
        );
        if (!res.ok) return undefined;
        const data = (await res.json()) as { label?: string; quota?: QuotaSnapshot };
        if (data.quota) setQuota(data.quota);
        return data.label;
      } catch {
        return undefined;
      }
    },
    []
  );

  // Watch browser GPS when in an active trip & sharingEnabled & not manually locked
  useEffect(() => {
    if (!trip || !sharingEnabled || manualLocationLock) return;
    if (!('geolocation' in navigator)) {
      setGpsStatusNote('Browser GPS unavailable — click "Set Pin" on the map to place your spot.');
      return;
    }

    let firstFixDone = false;
    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        setGpsStatusNote(null);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let placeLabel: string | undefined;
        if (!firstFixDone) {
          firstFixDone = true;
          placeLabel = await reverseGeocodeLabel(lat, lng);
        }
        setMyLocation((prev) => ({
          lat,
          lng,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          updatedAt: new Date().toISOString(),
          placeLabel: placeLabel || prev?.placeLabel,
        }));
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatusNote(
            'Location permission denied — use "Set Pin" on the map to set your position manually.'
          );
        } else {
          setGpsStatusNote(
            'Waiting for GPS fix — or click "Set Pin" on the map to drop your spot.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 12000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [trip?.code, sharingEnabled, manualLocationLock, reverseGeocodeLabel]);

  // WebSocket Room Connection
  useEffect(() => {
    const tripCode = trip?.code;
    if (!tripCode) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'trip:join',
            tripCode,
            participantId,
            name: displayName || 'Friend',
            statusText,
            batteryLevel,
            batteryCharging,
            batterySource,
            location: sharingEnabled ? myLocation : null,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data as string) as {
            type: string;
            trip?: Trip;
            participantName?: string;
            destinationName?: string;
          };
          if (payload.type === 'trip:state' && payload.trip) {
            setTrip(payload.trip);
          } else if (payload.type === 'arrival:notified') {
            setArrivalBanner(
              `${payload.participantName} has arrived at ${payload.destinationName}!`
            );
            setTimeout(() => setArrivalBanner(null), 6500);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
    };
  }, [trip?.code, participantId]);

  // Track unread chat messages when Chat tab isn't open
  useEffect(() => {
    if (!trip) {
      lastSeenMsgCountRef.current = 0;
      setUnreadChatCount(0);
      return;
    }
    if (activeTab === 'trip' && sideTab === 'chat') {
      lastSeenMsgCountRef.current = trip.messages.length;
      setUnreadChatCount(0);
    } else if (trip.messages.length > lastSeenMsgCountRef.current) {
      setUnreadChatCount(trip.messages.length - lastSeenMsgCountRef.current);
    }
  }, [trip?.messages.length, activeTab, sideTab]);

  // Push local updates (location, sharing toggle, battery, status) over WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !trip) return;

    ws.send(
      JSON.stringify({
        type: 'location:update',
        sharingEnabled,
        statusText,
        batteryLevel,
        batteryCharging,
        batterySource,
        location: sharingEnabled ? myLocation : null,
      })
    );
  }, [myLocation, sharingEnabled, statusText, batteryLevel, batteryCharging, batterySource, trip?.code]);

  // Auto-select first friend for Compass if none selected
  const friends = useMemo(
    () => (trip ? trip.participants.filter((p) => p.id !== participantId) : []),
    [trip, participantId]
  );

  useEffect(() => {
    if (friends.length > 0 && (!selectedFriendId || !friends.some((f) => f.id === selectedFriendId))) {
      setSelectedFriendId(friends[0].id);
    }
  }, [friends, selectedFriendId]);

  // Calculate OSRM Route from my location (or first active member) through all destinations
  useEffect(() => {
    if (!trip || trip.destinations.length === 0) {
      setRoute(null);
      return;
    }

    const me = trip.participants.find((p) => p.id === participantId);
    const origin = myLocation || me?.location || me?.lastLocation;
    const waypoints: { lat: number; lng: number }[] = [];
    if (origin) {
      waypoints.push({ lat: origin.lat, lng: origin.lng });
    }
    trip.destinations.forEach((d) => waypoints.push({ lat: d.lat, lng: d.lng }));

    if (waypoints.length < 2) {
      setRoute(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: trip.routeProfile,
            waypoints,
          }),
        });
        const data = await res.json();
        if (data.quota) setQuota(data.quota);
        if (!cancelled && res.ok) {
          setRoute(data as RouteResult);
          if (
            wsRef.current?.readyState === WebSocket.OPEN &&
            (Math.abs((tripRef.current?.totalRouteDistanceMeters || 0) - data.distanceMeters) > 50)
          ) {
            wsRef.current.send(
              JSON.stringify({
                type: 'destinations:update',
                destinations: tripRef.current?.destinations || [],
                routeProfile: tripRef.current?.routeProfile || 'driving',
                totalRouteDistanceMeters: data.distanceMeters,
                estimatedDurationSeconds: data.durationSeconds,
              })
            );
          }
        }
      } catch {
        // ignore transient OSRM error
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    trip?.code,
    trip?.destinations,
    trip?.routeProfile,
    myLocation?.lat.toFixed(3),
    myLocation?.lng.toFixed(3),
  ]);

  // Actions
  const persistName = (val: string) => {
    setDisplayName(val);
    try {
      localStorage.setItem('wayfarer_display_name', val);
    } catch {
      // ignore
    }
  };

  const handleCreateTrip = async ({
    title,
    hostName,
    routeProfile,
    destinations,
  }: {
    title: string;
    hostName: string;
    routeProfile: RouteProfile;
    destinations: GeocodeResult[];
  }) => {
    setSetupBusy(true);
    setSetupError(null);
    persistName(hostName);
    try {
      const res = await fetch('/api/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          hostName,
          hostId: participantId,
          routeProfile,
          destinations,
          location: myLocation,
          batteryLevel,
          batteryCharging,
          batterySource,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSetupError(data.error || 'Could not create trip');
        return;
      }
      setTrip(data.trip);
      setClonedDestinations([]);
      setActiveTab('trip');
      window.history.replaceState(null, '', `/?trip=${data.trip.code}`);
    } catch {
      setSetupError('Network error creating trip');
    } finally {
      setSetupBusy(false);
    }
  };

  const handleJoinTrip = async ({ code, name }: { code: string; name: string }) => {
    setSetupBusy(true);
    setSetupError(null);
    persistName(name);
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(code)}`);
      const data = await res.json();
      if (!res.ok) {
        setSetupError(data.error || 'Trip code not found');
        return;
      }
      setTrip(data.trip);
      setActiveTab('trip');
      window.history.replaceState(null, '', `/?trip=${data.trip.code}`);
    } catch {
      setSetupError('Network error joining trip');
    } finally {
      setSetupBusy(false);
    }
  };

  const handleMapPickLocation = async (lat: number, lng: number) => {
    setPinDropMode(false);
    setManualLocationLock(true);
    setSharingEnabled(true);
    setGpsStatusNote('Using manually placed map pin');
    const label = await reverseGeocodeLabel(lat, lng);
    setMyLocation({
      lat,
      lng,
      accuracy: 8,
      speed: 1.5,
      heading: null,
      updatedAt: new Date().toISOString(),
      placeLabel: label,
    });
  };

  const handleUpdateDestinations = (nextDestinations: Destination[], nextProfile?: RouteProfile) => {
    if (!trip) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'destinations:update',
          destinations: nextDestinations,
          routeProfile: nextProfile || trip.routeProfile,
        })
      );
    }
  };

  const handleAddStopFromSearch = (item: GeocodeResult) => {
    if (!trip) return;
    const newStop: Destination = {
      id: crypto.randomUUID(),
      name: item.name,
      displayName: item.displayName,
      lat: item.lat,
      lng: item.lng,
      addedBy: displayName || 'Member',
      addedAt: new Date().toISOString(),
      arrivedParticipantIds: [],
    };
    handleUpdateDestinations([...trip.destinations, newStop]);
  };

  const handleMoveStop = (index: number, dir: -1 | 1) => {
    if (!trip) return;
    const target = index + dir;
    if (target < 0 || target >= trip.destinations.length) return;
    const copy = [...trip.destinations];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    handleUpdateDestinations(copy);
  };

  const handleRemoveStop = (id: string) => {
    if (!trip) return;
    handleUpdateDestinations(trip.destinations.filter((d) => d.id !== id));
  };

  const handleSendChatMessage = (text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat:send', text }));
    }
  };

  const handleEndTrip = async () => {
    if (!trip) return;
    try {
      await fetch(`/api/trips/${encodeURIComponent(trip.code)}/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorName: displayName || 'Member' }),
      });
      setTrip(null);
      setRoute(null);
      window.history.replaceState(null, '', '/');
      setActiveTab('history');
      fetchHistory();
    } catch {
      // ignore
    }
  };

  const handleLeaveTripView = () => {
    setTrip(null);
    setRoute(null);
    window.history.replaceState(null, '', '/');
    setActiveTab('trip');
  };

  const handleCopyInvite = async () => {
    if (!trip) return;
    const inviteUrl = `${window.location.origin}/?trip=${trip.code}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      // ignore clipboard fallback
    }
  };

  const handleTileBatchLoaded = useCallback(async (count: number) => {
    try {
      const res = await fetch('/api/quota/tiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count }),
      });
      if (res.ok) {
        const data = (await res.json()) as QuotaSnapshot;
        setQuota(data);
      }
    } catch {
      // ignore
    }
  }, []);

  const me = trip?.participants.find((p) => p.id === participantId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('trip');
            }}
            className="text-xl font-bold tracking-tight text-slate-900 font-display whitespace-nowrap shrink-0"
          >
            Wayfarer
          </a>

          {/* Zone 2: Clean Single-Line Text Nav Links */}
          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('trip')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'trip'
                  ? 'border-blue-600 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Live Trip
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('compass')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'compass'
                  ? 'border-blue-600 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Crowd Compass
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'history'
                  ? 'border-blue-600 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Trip History
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('quotas')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'quotas'
                  ? 'border-blue-600 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              API Quotas
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            {trip ? (
              <button
                type="button"
                onClick={handleCopyInvite}
                className="h-10 px-4 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {copiedInvite ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied Link
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Invite ({trip.code})
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('trip')}
                className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                New Trip
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Arrival Toast Banner */}
      {arrivalBanner && (
        <div className="bg-emerald-600 text-white px-4 py-2.5 text-xs font-semibold text-center flex items-center justify-center gap-2">
          <BellRing className="w-4 h-4" />
          <span>{arrivalBanner}</span>
        </div>
      )}

      {/* Main Content Canvas */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'trip' && !trip && (
          <TripSetupCard
            initialMode={initialQueryCode ? 'join' : 'create'}
            initialJoinCode={initialQueryCode}
            initialName={displayName}
            initialDestinations={clonedDestinations}
            onCreateTrip={handleCreateTrip}
            onJoinTrip={handleJoinTrip}
            onQuotaUpdate={setQuota}
            busy={setupBusy}
            error={setupError}
          />
        )}

        {activeTab === 'trip' && trip && (
          <div className="space-y-5">
            {/* Compact Active Trip Header Strip */}
            <div className="bg-white border border-slate-200 rounded-2xl px-5 py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="text-lg font-bold text-slate-900 truncate">
                    {trip.title}
                  </h1>
                  <span className="font-mono text-xs text-slate-500">
                    Code: {trip.code}
                  </span>
                  <span
                    className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                      wsConnected ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {wsConnected ? 'Live sync connected' : 'Reconnecting...'}
                  </span>
                </div>

                {gpsStatusNote && (
                  <div className="text-xs text-amber-700 mt-1 flex items-center gap-2">
                    <span>{gpsStatusNote}</span>
                    {manualLocationLock && (
                      <button
                        type="button"
                        onClick={() => {
                          setManualLocationLock(false);
                          setGpsStatusNote(null);
                        }}
                        className="underline font-medium text-blue-700"
                      >
                        Resume GPS
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {trip.status === 'active' ? (
                  <button
                    type="button"
                    onClick={handleEndTrip}
                    className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Flag className="w-3.5 h-3.5 text-slate-500" />
                    End & Save Trip
                  </button>
                ) : (
                  <span className="text-xs font-medium text-slate-500 px-2">
                    Completed Snapshot
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleLeaveTripView}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap"
                >
                  Switch Trip
                </button>
              </div>
            </div>

            {/* Primary 2-Column Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Map + Multi-Destination Manager */}
              <div className="lg:col-span-8 space-y-5">
                <div className="h-[480px] sm:h-[540px]">
                  <LiveMap
                    participants={trip.participants}
                    destinations={trip.destinations}
                    currentUserId={participantId}
                    route={route}
                    routeProfile={trip.routeProfile}
                    selectedFriendId={selectedFriendId}
                    pinDropMode={pinDropMode}
                    onTogglePinDropMode={() => setPinDropMode((v) => !v)}
                    onMapPickLocation={handleMapPickLocation}
                    onSelectFriend={(id) => setSelectedFriendId(id)}
                    onTileBatchLoaded={handleTileBatchLoaded}
                    onChangeRouteProfile={(profile) =>
                      handleUpdateDestinations(trip.destinations, profile)
                    }
                  />
                </div>

                {/* Multi-Destination Route Stops */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Trip Destinations ({trip.destinations.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Add one or multiple stops. Members receive automatic notifications upon arrival within 75 m.
                      </p>
                    </div>
                    {route && (
                      <div className="text-xs font-mono tabular-nums text-slate-700 font-medium">
                        {formatDistance(route.distanceMeters)} · ETA {formatDuration(route.durationSeconds)}
                      </div>
                    )}
                  </div>

                  <DestinationSearch
                    onSelect={handleAddStopFromSearch}
                    onQuotaUpdate={setQuota}
                    placeholder="Add another destination stop via OpenStreetMap..."
                  />

                  {trip.destinations.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                      No destinations added yet. Search above to set a meeting spot or multi-stop route.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {trip.destinations.map((dest, idx) => {
                        const myPos = myLocation || me?.lastLocation;
                        const distToStop = myPos
                          ? haversineDistanceMeters(myPos.lat, myPos.lng, dest.lat, dest.lng)
                          : null;
                        const arrivedNames = trip.participants
                          .filter((p) => dest.arrivedParticipantIds.includes(p.id))
                          .map((p) => p.name);

                        return (
                          <li
                            key={dest.id}
                            className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <span className="w-6 h-6 rounded-full bg-slate-900 text-white font-mono text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 truncate">
                                  {dest.name}
                                </div>
                                <div className="text-xs text-slate-500 truncate">
                                  {dest.displayName}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 mt-1">
                                  <span>Added by {dest.addedBy}</span>
                                  {distToStop !== null && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono tabular-nums">
                                        {formatDistance(distToStop)} away
                                      </span>
                                    </>
                                  )}
                                  {arrivedNames.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                                        <CheckCircle2 className="w-3 h-3" />
                                        Arrived: {arrivedNames.join(', ')}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMoveStop(idx, -1)}
                                disabled={idx === 0}
                                title="Move stop up"
                                className="h-8 w-8 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 inline-flex items-center justify-center"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveStop(idx, 1)}
                                disabled={idx === trip.destinations.length - 1}
                                title="Move stop down"
                                className="h-8 w-8 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 inline-flex items-center justify-center"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveStop(dest.id)}
                                title="Remove stop"
                                className="h-8 w-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              {/* Right Sidebar: Members & Trip Chat */}
              <div className="lg:col-span-4 space-y-4">
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setSideTab('members')}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                      sideTab === 'members'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Members ({trip.participants.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab('chat')}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                      sideTab === 'chat'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Trip Chat{unreadChatCount > 0 ? ` (${unreadChatCount})` : ''}
                  </button>
                </div>

                {sideTab === 'members' ? (
                  <ParticipantList
                    participants={trip.participants}
                    destinations={trip.destinations}
                    currentUserId={participantId}
                    sharingEnabled={sharingEnabled}
                    onToggleSharing={() => setSharingEnabled((v) => !v)}
                    statusText={statusText}
                    onUpdateStatusText={setStatusText}
                    batteryLevel={batteryLevel}
                    batteryCharging={batteryCharging}
                    batterySource={batterySource}
                    onManualBatteryChange={(lvl) => {
                      setBatteryLevel(lvl);
                      setBatterySource('manual');
                    }}
                    onOpenCompassForFriend={(fid) => {
                      setSelectedFriendId(fid);
                      setActiveTab('compass');
                    }}
                    onFocusFriendOnMap={(fid) => setSelectedFriendId(fid)}
                  />
                ) : (
                  <TripChat
                    messages={trip.messages}
                    currentUserId={participantId}
                    onSendMessage={handleSendChatMessage}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'compass' && (
          <>
            {!trip ? (
              <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center">
                <MapPin className="w-8 h-8 text-blue-600 mx-auto mb-3" />
                <h2 className="text-lg font-semibold text-slate-900">
                  Join or start a trip to use Crowd Compass
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Crowd Compass locks onto friends inside an active trip so you can find each other in crowded venues.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('trip')}
                  className="mt-5 h-10 px-4 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors"
                >
                  Go to Live Trip
                </button>
              </div>
            ) : (
              <CrowdCompass
                me={me}
                friends={friends}
                selectedFriendId={selectedFriendId}
                onSelectFriend={setSelectedFriendId}
                onSendQuickPing={(friendName, dist) => {
                  handleSendChatMessage(
                    `@${friendName} I'm using Crowd Compass to head toward you (${dist} away)!`
                  );
                  setActiveTab('trip');
                  setSideTab('chat');
                }}
              />
            )}
          </>
        )}

        {activeTab === 'history' && (
          <TripHistoryView
            trips={historyTrips}
            currentTripCode={trip?.code || null}
            loading={historyLoading}
            onOpenTrip={async (code) => {
              await handleJoinTrip({
                code,
                name: displayName || 'Member',
              });
            }}
            onCloneTrip={(pastTrip) => {
              setClonedDestinations(
                pastTrip.destinations.map((d) => ({
                  placeId: d.id,
                  name: d.name,
                  displayName: d.displayName,
                  lat: d.lat,
                  lng: d.lng,
                  type: 'stop',
                }))
              );
              setTrip(null);
              setActiveTab('trip');
            }}
            onDeleteTrip={async (code) => {
              await fetch(`/api/trips/${encodeURIComponent(code)}`, { method: 'DELETE' });
              if (trip?.code === code) {
                setTrip(null);
              }
              fetchHistory();
            }}
            onStartNewTrip={() => {
              setTrip(null);
              setActiveTab('trip');
            }}
          />
        )}

        {activeTab === 'quotas' && (
          <ApiQuotaView
            quota={quota}
            onRefresh={refreshQuota}
            refreshing={quotaRefreshing}
          />
        )}
      </main>
    </div>
  );
}
