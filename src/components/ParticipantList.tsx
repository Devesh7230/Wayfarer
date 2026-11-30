import { useEffect, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  BatteryLow,
  Compass,
  MapPin,
  Navigation,
  PauseCircle,
  PlayCircle,
  WifiOff,
} from 'lucide-react';
import type { Destination, Participant } from '../types';
import { formatDistance, formatRelativeTime, haversineDistanceMeters } from '../utils/geo';

interface ParticipantListProps {
  participants: Participant[];
  destinations: Destination[];
  currentUserId: string;
  sharingEnabled: boolean;
  onToggleSharing: () => void;
  statusText: string;
  onUpdateStatusText: (text: string) => void;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  batterySource: 'hardware' | 'manual' | 'unavailable';
  onManualBatteryChange: (level: number) => void;
  onOpenCompassForFriend: (friendId: string) => void;
  onFocusFriendOnMap: (friendId: string) => void;
}

const STATUS_PRESETS = [
  'On the way',
  'Stuck in traffic',
  'Looking for parking',
  'At meeting spot',
  'Arrived',
];

export function ParticipantList({
  participants,
  destinations,
  currentUserId,
  sharingEnabled,
  onToggleSharing,
  statusText,
  onUpdateStatusText,
  batteryLevel,
  batteryCharging,
  batterySource,
  onManualBatteryChange,
  onOpenCompassForFriend,
  onFocusFriendOnMap,
}: ParticipantListProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const me = participants.find((p) => p.id === currentUserId);
  const myLoc = me?.location || me?.lastLocation;
  const nextDest = destinations[0] || null;

  const renderBattery = (
    level: number | null,
    charging: boolean | null
  ) => {
    if (level === null) {
      return (
        <span className="inline-flex items-center gap-1 text-slate-400 font-mono tabular-nums">
          <Battery className="w-3.5 h-3.5" />
          —
        </span>
      );
    }
    const isLow = level <= 20 && !charging;
    const isMid = level <= 45 && !charging;
    const colorClass = charging
      ? 'text-emerald-700'
      : isLow
      ? 'text-red-600 font-semibold'
      : isMid
      ? 'text-amber-700'
      : 'text-slate-700';

    return (
      <span className={`inline-flex items-center gap-1 font-mono tabular-nums ${colorClass}`}>
        {charging ? (
          <BatteryCharging className="w-3.5 h-3.5 text-emerald-600" />
        ) : isLow ? (
          <BatteryLow className="w-3.5 h-3.5 text-red-600" />
        ) : (
          <Battery className="w-3.5 h-3.5" />
        )}
        {level}%{charging ? ' charging' : isLow ? ' low' : ''}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* My Sharing & Status Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">
              Your Live Broadcast
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {sharingEnabled
                ? 'Streaming GPS & battery to trip members'
                : 'Paused — friends see your last known spot'}
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleSharing}
            className={`h-10 px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              sharingEnabled
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {sharingEnabled ? (
              <>
                <PauseCircle className="w-4 h-4" />
                Pause Sharing
              </>
            ) : (
              <>
                <PlayCircle className="w-4 h-4" />
                Start Sharing
              </>
            )}
          </button>
        </div>

        {/* Status Presets */}
        <div>
          <div className="text-[11px] font-medium text-slate-500 mb-1.5">
            Live trip status
          </div>
          <div className="flex flex-wrap gap-1.5">
            {STATUS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onUpdateStatusText(preset)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  statusText === preset
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {/* Battery readout (automatic or manual if browser blocks Battery API) */}
        <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
          <div className="text-slate-600">
            <span>Device Battery: </span>
            {renderBattery(batteryLevel, batteryCharging)}
          </div>
          {batterySource !== 'hardware' && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Set %</span>
              <input
                type="range"
                min={5}
                max={100}
                value={batteryLevel ?? 80}
                onChange={(e) => onManualBatteryChange(Number(e.target.value))}
                className="w-20 accent-blue-600"
                aria-label="Set battery percentage"
              />
            </div>
          )}
        </div>
      </div>

      {/* Trip Members List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Trip Members ({participants.length})
          </h3>
          <span className="text-xs text-slate-500">
            {participants.filter((p) => p.online && p.sharingEnabled).length} live
          </span>
        </div>

        <ul className="divide-y divide-slate-100">
          {participants.map((p) => {
            const isMe = p.id === currentUserId;
            const pos = p.location || p.lastLocation;
            const isLive = p.online && p.sharingEnabled && Boolean(p.location);
            const distFromMe =
              !isMe && myLoc && pos
                ? haversineDistanceMeters(myLoc.lat, myLoc.lng, pos.lat, pos.lng)
                : null;
            const distToDest =
              nextDest && pos
                ? haversineDistanceMeters(pos.lat, pos.lng, nextDest.lat, nextDest.lng)
                : null;

            const movementLabel = !p.online
              ? 'Offline'
              : !p.sharingEnabled
              ? 'Paused'
              : p.movementState === 'moving'
              ? 'Moving'
              : 'Stopped';

            return (
              <li key={p.id} className="p-4 hover:bg-slate-50/70 transition-colors">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onFocusFriendOnMap(p.id)}
                    className="flex items-start gap-3 text-left min-w-0 flex-1"
                  >
                    <div
                      className="w-9 h-9 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5"
                      style={{
                        backgroundColor: p.color,
                        opacity: isLive ? 1 : 0.65,
                      }}
                    >
                      {(p.name[0] || '?').toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <span className="truncate">
                          {p.name}
                          {isMe ? ' (You)' : ''}
                        </span>
                        {p.isHost && (
                          <span className="text-[11px] font-medium text-blue-700">
                            Host
                          </span>
                        )}
                      </div>

                      {/* Zero-pill inline telemetry metadata */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isLive
                              ? p.movementState === 'moving'
                                ? 'text-emerald-700'
                                : 'text-blue-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {!p.online ? (
                            <WifiOff className="w-3 h-3" />
                          ) : (
                            <Navigation className="w-3 h-3" />
                          )}
                          {movementLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        {renderBattery(p.batteryLevel, p.batteryCharging)}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatRelativeTime(p.lastSeenAt, nowMs)}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 mt-1">
                        {p.statusText}
                        {distFromMe !== null && (
                          <span className="text-slate-400 font-mono tabular-nums">
                            {' '}
                            · {formatDistance(distFromMe)} from you
                          </span>
                        )}
                        {distToDest !== null && nextDest && (
                          <span className="text-slate-400 font-mono tabular-nums">
                            {' '}
                            · {formatDistance(distToDest)} to {nextDest.name}
                          </span>
                        )}
                      </div>

                      {pos && (
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {!isLive ? 'Last spot: ' : ''}
                            {pos.placeLabel || `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`}
                          </span>
                        </div>
                      )}
                    </div>
                  </button>

                  {!isMe && (
                    <button
                      type="button"
                      onClick={() => onOpenCompassForFriend(p.id)}
                      title={`Find ${p.name} using Crowd Compass`}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <Compass className="w-3.5 h-3.5 text-blue-600" />
                      Compass
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
