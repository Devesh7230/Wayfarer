import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import {
  Crosshair,
  Maximize2,
  MapPin,
  Navigation,
  Route as RouteIcon,
} from 'lucide-react';
import type { Destination, Participant, RouteProfile, RouteResult } from '../types';
import { formatDistance, formatDuration, formatRelativeTime } from '../utils/geo';

interface LiveMapProps {
  participants: Participant[];
  destinations: Destination[];
  currentUserId: string;
  route: RouteResult | null;
  routeProfile: RouteProfile;
  selectedFriendId: string | null;
  pinDropMode: boolean;
  onTogglePinDropMode: () => void;
  onMapPickLocation: (lat: number, lng: number) => void;
  onSelectFriend: (participantId: string) => void;
  onTileBatchLoaded: (count: number) => void;
  onChangeRouteProfile: (profile: RouteProfile) => void;
}

const OSM_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
        'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
        'https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  layers: [
    {
      id: 'osm-tiles',
      type: 'raster',
      source: 'osm',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

export function LiveMap({
  participants,
  destinations,
  currentUserId,
  route,
  routeProfile,
  selectedFriendId,
  pinDropMode,
  onTogglePinDropMode,
  onMapPickLocation,
  onSelectFriend,
  onTileBatchLoaded,
  onChangeRouteProfile,
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const participantMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const destMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const hasFittedOnceRef = useRef(false);
  const pinDropRef = useRef(pinDropMode);
  const onPickRef = useRef(onMapPickLocation);
  const onTileBatchRef = useRef(onTileBatchLoaded);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    pinDropRef.current = pinDropMode;
  }, [pinDropMode]);

  useEffect(() => {
    onPickRef.current = onMapPickLocation;
  }, [onMapPickLocation]);

  useEffect(() => {
    onTileBatchRef.current = onTileBatchLoaded;
  }, [onTileBatchLoaded]);

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OSM_STYLE,
      center: [-122.4194, 37.7749],
      zoom: 12,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    let pendingTiles = 0;
    let tileFlushTimer: ReturnType<typeof setTimeout> | null = null;

    map.on('sourcedata', (e) => {
      if (e.sourceId === 'osm' && e.isSourceLoaded && e.tile) {
        pendingTiles += 1;
        if (!tileFlushTimer) {
          tileFlushTimer = setTimeout(() => {
            const batch = pendingTiles;
            pendingTiles = 0;
            tileFlushTimer = null;
            if (batch > 0) {
              onTileBatchRef.current(Math.min(batch, 50));
            }
          }, 2200);
        }
      }
    });

    map.on('load', () => {
      map.addSource('trip-route', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      });

      map.addLayer({
        id: 'trip-route-casing',
        type: 'line',
        source: 'trip-route',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#1E3A8A',
          'line-width': 7,
          'line-opacity': 0.25,
        },
      });

      map.addLayer({
        id: 'trip-route-line',
        type: 'line',
        source: 'trip-route',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#2563EB',
          'line-width': 4,
          'line-opacity': 0.92,
        },
      });

      map.addSource('friend-vector', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      });

      map.addLayer({
        id: 'friend-vector-line',
        type: 'line',
        source: 'friend-vector',
        paint: {
          'line-color': '#059669',
          'line-width': 2.5,
          'line-dasharray': [2, 2],
          'line-opacity': 0.85,
        },
      });

      setMapReady(true);
    });

    map.on('click', (e) => {
      if (pinDropRef.current) {
        onPickRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    mapRef.current = map;

    return () => {
      if (tileFlushTimer) clearTimeout(tileFlushTimer);
      participantMarkersRef.current.forEach((m) => m.remove());
      participantMarkersRef.current.clear();
      destMarkersRef.current.forEach((m) => m.remove());
      destMarkersRef.current.clear();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Update cursor when pin drop mode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pinDropMode ? 'crosshair' : '';
  }, [pinDropMode]);

  // Update GeoJSON Route Layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource('trip-route') as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    if (route && route.geometry) {
      source.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: route.geometry,
          },
        ],
      });
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [route, mapReady]);

  // Update dashed line from Me -> Selected Friend
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource('friend-vector') as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    const me = participants.find((p) => p.id === currentUserId);
    const friend = participants.find((p) => p.id === selectedFriendId && p.id !== currentUserId);
    const myLoc = me?.location || me?.lastLocation;
    const friendLoc = friend?.location || friend?.lastLocation;

    if (myLoc && friendLoc) {
      source.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [
                [myLoc.lng, myLoc.lat],
                [friendLoc.lng, friendLoc.lat],
              ],
            },
          },
        ],
      });
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [participants, currentUserId, selectedFriendId, mapReady]);

  // Sync Destination Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set(destinations.map((d) => d.id));
    for (const [id, marker] of destMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        destMarkersRef.current.delete(id);
      }
    }

    destinations.forEach((dest, idx) => {
      const existing = destMarkersRef.current.get(dest.id);
      if (existing) {
        existing.setLngLat([dest.lng, dest.lat]);
        const badge = existing.getElement().querySelector('[data-stop-index]');
        if (badge) badge.textContent = String(idx + 1);
        return;
      }

      const el = document.createElement('div');
      el.className = 'flex flex-col items-center cursor-pointer select-none';

      const pin = document.createElement('div');
      pin.dataset.stopIndex = String(idx + 1);
      pin.className =
        'w-8 h-8 rounded-full bg-slate-900 text-white font-mono text-xs font-semibold flex items-center justify-center shadow-md border-2 border-white';
      pin.textContent = String(idx + 1);

      const label = document.createElement('div');
      label.className =
        'mt-1 px-2 py-0.5 rounded bg-white/95 text-slate-900 text-[11px] font-semibold shadow border border-slate-200 max-w-[140px] truncate';
      label.textContent = dest.name;

      el.appendChild(pin);
      el.appendChild(label);

      const popupEl = document.createElement('div');
      popupEl.className = 'p-1 text-xs text-slate-800 max-w-[220px]';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold text-slate-900 mb-0.5';
      titleEl.textContent = `Stop ${idx + 1}: ${dest.name}`;
      const subEl = document.createElement('div');
      subEl.className = 'text-slate-500 text-[11px]';
      subEl.textContent = dest.displayName;
      popupEl.appendChild(titleEl);
      popupEl.appendChild(subEl);

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([dest.lng, dest.lat])
        .setPopup(new maplibregl.Popup({ offset: 18 }).setDOMContent(popupEl))
        .addTo(map);

      destMarkersRef.current.set(dest.id, marker);
    });
  }, [destinations]);

  // Sync Participant Markers (Live location OR Last Known Location)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const visibleIds = new Set<string>();

    participants.forEach((p) => {
      const pos = p.location || p.lastLocation;
      if (!pos) return;
      visibleIds.add(p.id);

      const isMe = p.id === currentUserId;
      const isLive = Boolean(p.online && p.sharingEnabled && p.location);
      const batteryLabel = p.batteryLevel !== null ? `${p.batteryLevel}%` : '—';
      const initial = (p.name.trim()[0] || '?').toUpperCase();

      let marker = participantMarkersRef.current.get(p.id);
      if (!marker) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'group flex flex-col items-center focus:outline-none';
        el.addEventListener('click', () => {
          onSelectFriend(p.id);
        });

        const avatar = document.createElement('div');
        avatar.dataset.avatar = 'true';
        avatar.className =
          'w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold shadow-md border-2 border-white transition-transform group-hover:scale-105';
        avatar.style.backgroundColor = p.color;
        avatar.textContent = initial;

        const tag = document.createElement('div');
        tag.dataset.tag = 'true';
        tag.className =
          'mt-1 px-2 py-0.5 rounded bg-white/95 text-slate-900 text-[11px] font-medium shadow border border-slate-200 whitespace-nowrap';

        el.appendChild(avatar);
        el.appendChild(tag);

        marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([pos.lng, pos.lat])
          .addTo(map);

        participantMarkersRef.current.set(p.id, marker);
      }

      marker.setLngLat([pos.lng, pos.lat]);
      const el = marker.getElement();
      const avatar = el.querySelector('[data-avatar]') as HTMLElement | null;
      const tag = el.querySelector('[data-tag]') as HTMLElement | null;

      if (avatar) {
        avatar.textContent = initial;
        avatar.style.backgroundColor = p.color;
        avatar.style.opacity = isLive ? '1' : '0.68';
        avatar.style.boxShadow =
          p.id === selectedFriendId
            ? `0 0 0 3px ${p.color}40, 0 4px 10px rgba(0,0,0,0.18)`
            : '0 2px 8px rgba(0,0,0,0.2)';
      }

      if (tag) {
        const prefix = isMe ? 'You' : p.name.split(' ')[0];
        const stateText = isLive
          ? p.movementState === 'moving'
            ? 'Moving'
            : 'Live'
          : `Last seen ${formatRelativeTime(p.lastSeenAt)}`;
        tag.textContent = `${prefix} · ${stateText} · ${batteryLabel}`;
      }
    });

    for (const [id, marker] of participantMarkersRef.current.entries()) {
      if (!visibleIds.has(id)) {
        marker.remove();
        participantMarkersRef.current.delete(id);
      }
    }

    // Fit bounds automatically on first coordinate appearance
    if (!hasFittedOnceRef.current && visibleIds.size + destinations.length > 0) {
      hasFittedOnceRef.current = true;
      fitAllBounds();
    }
  }, [participants, destinations, currentUserId, selectedFriendId]);

  const fitAllBounds = () => {
    const map = mapRef.current;
    if (!map) return;

    const coords: [number, number][] = [];
    participants.forEach((p) => {
      const pos = p.location || p.lastLocation;
      if (pos) coords.push([pos.lng, pos.lat]);
    });
    destinations.forEach((d) => {
      coords.push([d.lng, d.lat]);
    });

    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.flyTo({ center: coords[0], zoom: 15, duration: 700 });
      return;
    }

    const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
    coords.forEach((c) => bounds.extend(c));
    map.fitBounds(bounds, { padding: 72, maxZoom: 16, duration: 700 });
  };

  const centerOnMe = () => {
    const map = mapRef.current;
    if (!map) return;
    const me = participants.find((p) => p.id === currentUserId);
    const pos = me?.location || me?.lastLocation;
    if (pos) {
      map.flyTo({ center: [pos.lng, pos.lat], zoom: 16, duration: 600 });
    }
  };

  return (
    <div className="relative w-full h-full min-h-[420px] bg-slate-100 rounded-2xl overflow-hidden border border-slate-200">
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left Route Summary Overlay (clean unboxed single card) */}
      <div className="absolute top-3 left-3 right-3 sm:right-auto z-10 flex flex-wrap items-center gap-2 pointer-events-none">
        {route && (
          <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl px-3.5 py-2 shadow-sm flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5 text-slate-900 font-semibold">
              <RouteIcon className="w-4 h-4 text-blue-600" />
              <span className="font-mono tabular-nums">
                {formatDistance(route.distanceMeters)}
              </span>
            </div>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <div className="text-slate-700 font-medium font-mono tabular-nums">
              ETA {formatDuration(route.durationSeconds)}
            </div>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeRouteProfile('driving')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  routeProfile === 'driving'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Drive
              </button>
              <button
                type="button"
                onClick={() => onChangeRouteProfile('foot')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  routeProfile === 'foot'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Walk
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Top-Right Map Quick Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-col gap-2">
        <button
          type="button"
          onClick={fitAllBounds}
          title="Fit all friends and destinations"
          className="h-10 px-3 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          Fit All
        </button>

        <button
          type="button"
          onClick={centerOnMe}
          title="Center on my location"
          className="h-10 px-3 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Crosshair className="w-3.5 h-3.5" />
          My Spot
        </button>

        <button
          type="button"
          onClick={onTogglePinDropMode}
          title="Click anywhere on the map to set or move your pin"
          className={`h-10 px-3 rounded-xl border shadow-sm text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
            pinDropMode
              ? 'bg-blue-600 text-white border-blue-600'
              : 'bg-white/95 backdrop-blur-md text-slate-700 border-slate-200 hover:bg-white'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          {pinDropMode ? 'Click Map...' : 'Set Pin'}
        </button>
      </div>

      {pinDropMode && (
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-10 bg-slate-900 text-white text-xs font-medium px-4 py-2 rounded-xl shadow-lg flex items-center gap-2">
          <Navigation className="w-3.5 h-3.5 text-blue-400" />
          <span>Click anywhere on the map to update your GPS position</span>
        </div>
      )}
    </div>
  );
}
