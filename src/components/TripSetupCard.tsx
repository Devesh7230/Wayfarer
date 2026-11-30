import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Link2,
  MapPin,
  Navigation,
  Trash2,
  Users,
} from 'lucide-react';
import type { GeocodeResult, QuotaSnapshot, RouteProfile } from '../types';
import { DestinationSearch } from './DestinationSearch';

interface TripSetupCardProps {
  initialMode?: 'create' | 'join';
  initialJoinCode?: string;
  initialName: string;
  initialDestinations?: GeocodeResult[];
  onCreateTrip: (params: {
    title: string;
    hostName: string;
    routeProfile: RouteProfile;
    destinations: GeocodeResult[];
  }) => Promise<void>;
  onJoinTrip: (params: { code: string; name: string }) => Promise<void>;
  onQuotaUpdate: (quota: QuotaSnapshot) => void;
  busy: boolean;
  error: string | null;
}

export function TripSetupCard({
  initialMode = 'create',
  initialJoinCode = '',
  initialName,
  initialDestinations = [],
  onCreateTrip,
  onJoinTrip,
  onQuotaUpdate,
  busy,
  error,
}: TripSetupCardProps) {
  const [mode, setMode] = useState<'create' | 'join'>(initialMode);
  const [name, setName] = useState(initialName);
  const [title, setTitle] = useState('Weekend Meetup');
  const [routeProfile, setRouteProfile] = useState<RouteProfile>('driving');
  const [destinations, setDestinations] = useState<GeocodeResult[]>(initialDestinations);
  const [joinInput, setJoinInput] = useState(initialJoinCode);

  useEffect(() => {
    if (initialDestinations.length > 0) {
      setDestinations(initialDestinations);
      setTitle((prev) =>
        prev === 'Weekend Meetup' || !prev.trim()
          ? `Trip to ${initialDestinations[0].name}`
          : prev
      );
    }
  }, [initialDestinations]);

  const extractCode = (raw: string): string => {
    const trimmed = raw.trim();
    try {
      if (trimmed.includes('trip=')) {
        const u = new URL(trimmed.startsWith('http') ? trimmed : `https://x.local/?${trimmed}`);
        const code = u.searchParams.get('trip');
        if (code) return code.trim().toUpperCase();
      }
    } catch {
      // fall through
    }
    return trimmed.toUpperCase();
  };

  const handleAddDest = (item: GeocodeResult) => {
    if (destinations.some((d) => d.placeId === item.placeId)) return;
    setDestinations((prev) => [...prev, item].slice(0, 8));
    setTitle((prev) =>
      prev === 'Weekend Meetup' || !prev.trim() ? `Trip to ${item.name}` : prev
    );
  };

  const handleRemoveDest = (placeId: string) => {
    setDestinations((prev) => prev.filter((d) => d.placeId !== placeId));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCreateTrip({
      title: title.trim() || 'Group Trip',
      hostName: name.trim() || 'Trip Host',
      routeProfile,
      destinations,
    });
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractCode(joinInput);
    if (!code) return;
    await onJoinTrip({
      code,
      name: name.trim() || 'Friend',
    });
  };

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
      {/* Left Narrative / Value Anchor */}
      <div className="lg:col-span-5 flex flex-col justify-between bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
        <div className="space-y-5">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              Coordinate trips and find friends on one live map
            </h1>
            <p className="text-sm text-slate-600 mt-3 leading-relaxed">
              Search destinations, share an invite link, track distances and driving ETAs, monitor friend battery levels, and lock onto each other in busy crowds with a live compass sensor.
            </p>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-100 text-sm">
            <div className="flex items-start gap-3">
              <Navigation className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900">Live OpenStreetMap & OSRM Routes</div>
                <div className="text-xs text-slate-500">
                  Real-time WebSocket tracking with multi-stop driving or walking ETAs.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Compass className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900">Crowd Compass & Battery Safety</div>
                <div className="text-xs text-slate-500">
                  Directional phone finder arrow plus live battery % and last-known location fallback.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Users className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900">100% Free APIs with Live Quota Monitor</div>
                <div className="text-xs text-slate-500">
                  Built on free Nominatim, OSRM, and OSM tiles with transparent usage & reset timers.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
          Tip: Open the generated invite link in a second browser tab or on your phone to test real-time two-way sync immediately.
        </div>
      </div>

      {/* Right Interactive Trip Launcher */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
        <div>
          {/* Mode Switcher */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit mb-6">
            <button
              type="button"
              onClick={() => setMode('create')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
                mode === 'create'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create New Trip
            </button>
            <button
              type="button"
              onClick={() => setMode('join')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
                mode === 'join'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Join with Invite
            </button>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          {mode === 'create' ? (
            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Alex"
                    maxLength={40}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Trip Name
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Pier 39 Coffee Run"
                    maxLength={80}
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Destination Search or Google Maps Link (multiple stops supported)
                </label>
                <DestinationSearch
                  onSelect={handleAddDest}
                  onQuotaUpdate={onQuotaUpdate}
                  placeholder="Search place or paste a shared Google Maps link..."
                />

                {destinations.length > 0 && (
                  <ul className="mt-2.5 divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {destinations.map((d, idx) => (
                      <li
                        key={d.placeId}
                        className="px-3.5 py-2.5 bg-slate-50/70 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-slate-900 text-white font-mono text-[11px] font-semibold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{d.name}</div>
                            <div className="text-slate-500 truncate">{d.displayName}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveDest(d.placeId)}
                          className="p-1.5 text-slate-400 hover:text-red-600 transition-colors shrink-0"
                          aria-label={`Remove ${d.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Travel mode:</span>
                  <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setRouteProfile('driving')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        routeProfile === 'driving'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Driving
                    </button>
                    <button
                      type="button"
                      onClick={() => setRouteProfile('foot')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        routeProfile === 'foot'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Walking
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors inline-flex items-center gap-2"
                >
                  {busy ? 'Creating...' : 'Start Trip & Get Invite'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sam"
                  maxLength={40}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Trip Invite Code or Link
                </label>
                <div className="relative flex items-center">
                  <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Paste ?trip=XXXXXX link or enter 6-character code"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-sm font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || !joinInput.trim()}
                  className="h-11 px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 transition-colors inline-flex items-center gap-2"
                >
                  <MapPin className="w-4 h-4" />
                  {busy ? 'Joining...' : 'Join Live Trip'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
