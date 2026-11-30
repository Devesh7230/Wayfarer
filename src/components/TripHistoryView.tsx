import { useMemo, useState } from 'react';
import {
  Battery,
  Calendar,
  CopyPlus,
  ExternalLink,
  MapPin,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { Trip } from '../types';
import { formatDistance, formatDuration, formatRelativeTime } from '../utils/geo';

interface TripHistoryViewProps {
  trips: Trip[];
  currentTripCode: string | null;
  loading: boolean;
  onOpenTrip: (code: string) => void;
  onCloneTrip: (trip: Trip) => void;
  onDeleteTrip: (code: string) => void;
  onStartNewTrip: () => void;
}

export function TripHistoryView({
  trips,
  currentTripCode,
  loading,
  onOpenTrip,
  onCloneTrip,
  onDeleteTrip,
  onStartNewTrip,
}: TripHistoryViewProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trips.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      if (!q) return true;
      const inTitle = t.title.toLowerCase().includes(q) || t.code.toLowerCase().includes(q);
      const inDest = t.destinations.some((d) => d.name.toLowerCase().includes(q));
      const inPeople = t.participants.some((p) => p.name.toLowerCase().includes(q));
      return inTitle || inDest || inPeople;
    });
  }, [trips, filter, search]);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Trip History</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Review past routes, destination stops, member distances, and last battery readings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(['all', 'active', 'completed'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors ${
                    filter === tab
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter trips..."
                className="h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>
        </div>

        <div className="mt-6">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-xl bg-slate-100 animate-pulse"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-14 text-center border border-dashed border-slate-200 rounded-2xl">
              <Calendar className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-900">
                {trips.length === 0 ? 'No trips recorded yet' : 'No matching trips found'}
              </h3>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                {trips.length === 0
                  ? 'Create a trip and invite friends. Every active and completed trip is archived here automatically.'
                  : 'Try clearing your search or switching the status filter.'}
              </p>
              {trips.length === 0 && (
                <button
                  type="button"
                  onClick={onStartNewTrip}
                  className="mt-4 h-10 px-4 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
                >
                  Start First Trip
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
              {filtered.map((trip) => {
                const startMs = Date.parse(trip.createdAt);
                const endMs = trip.endedAt ? Date.parse(trip.endedAt) : Date.now();
                const durationSec = Math.max(0, Math.round((endMs - startMs) / 1000));
                const isCurrent = trip.code === currentTripCode;

                return (
                  <div
                    key={trip.code}
                    className="p-5 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h3 className="text-base font-semibold text-slate-900 truncate">
                          {trip.title}
                        </h3>
                        <span className="font-mono text-xs text-slate-500">
                          {trip.code}
                        </span>
                        <span
                          className={`text-xs font-medium ${
                            trip.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {trip.status === 'active' ? 'Active' : 'Completed'}
                        </span>
                        {isCurrent && (
                          <span className="text-xs font-medium text-blue-600">
                            Current session
                          </span>
                        )}
                      </div>

                      {/* Unboxed clean metadata line */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {new Date(trip.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Duration {formatDuration(durationSec)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Users className="w-3.5 h-3.5" />
                          {trip.participants.length} members
                        </span>
                        {trip.totalRouteDistanceMeters > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Route {formatDistance(trip.totalRouteDistanceMeters)}
                            </span>
                          </>
                        )}
                      </div>

                      {/* Destinations */}
                      {trip.destinations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700">
                          <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>
                            {trip.destinations.map((d, idx) => `${idx + 1}. ${d.name}`).join('  →  ')}
                          </span>
                        </div>
                      )}

                      {/* Participant snapshot (battery & last seen) */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                        {trip.participants.map((p) => (
                          <span key={p.id} className="inline-flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full inline-block"
                              style={{ backgroundColor: p.color }}
                            />
                            <span className="font-medium text-slate-700">{p.name}</span>
                            {p.batteryLevel !== null && (
                              <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                                <Battery className="w-3 h-3" />
                                {p.batteryLevel}%
                              </span>
                            )}
                            <span className="font-mono tabular-nums">
                              ({formatRelativeTime(p.lastSeenAt)})
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenTrip(trip.code)}
                        className="h-9 px-3.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {trip.status === 'active' ? 'Join / Open' : 'View Snapshot'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onCloneTrip(trip)}
                        title="Start a new active trip with these destinations"
                        className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
                        Reuse Stops
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTrip(trip.code)}
                        title="Delete from trip history"
                        className="h-9 w-9 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:border-red-200 inline-flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
