import { useEffect, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  Compass,
  Navigation2,
  Radio,
  Send,
  Smartphone,
} from 'lucide-react';
import type { Participant } from '../types';
import {
  bearingToCardinal,
  calculateBearingDegrees,
  describeRelativeTurn,
  formatDistance,
  formatRelativeTime,
  haversineDistanceMeters,
  normalizeSignedAngle,
} from '../utils/geo';

interface CrowdCompassProps {
  me: Participant | undefined;
  friends: Participant[];
  selectedFriendId: string | null;
  onSelectFriend: (id: string) => void;
  onSendQuickPing: (friendName: string, distanceText: string) => void;
}

interface DeviceOrientationWithWebkit extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

export function CrowdCompass({
  me,
  friends,
  selectedFriendId,
  onSelectFriend,
  onSendQuickPing,
}: CrowdCompassProps) {
  const [sensorActive, setSensorActive] = useState(false);
  const [sensorStatus, setSensorStatus] = useState<string>('Manual dial mode (activate phone sensor on mobile)');
  const [phoneHeading, setPhoneHeading] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const targetFriend =
    friends.find((f) => f.id === selectedFriendId) || friends[0] || null;

  useEffect(() => {
    if (!sensorActive) return;

    const handleOrientation = (event: Event) => {
      const e = event as DeviceOrientationWithWebkit;
      let heading: number | null = null;
      if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
        heading = e.webkitCompassHeading;
      } else if (typeof e.alpha === 'number' && !Number.isNaN(e.alpha)) {
        heading = (360 - e.alpha) % 360;
      }
      if (heading !== null) {
        setPhoneHeading(Math.round((heading + 360) % 360));
        setSensorStatus('Live magnetometer compass active');
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation, true);
    window.addEventListener('deviceorientation', handleOrientation, true);

    return () => {
      window.removeEventListener('deviceorientationabsolute', handleOrientation, true);
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [sensorActive]);

  const enablePhoneSensor = async () => {
    try {
      const DevOrientation = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DevOrientation?.requestPermission === 'function') {
        const result = await DevOrientation.requestPermission();
        if (result !== 'granted') {
          setSensorStatus('Compass sensor permission denied — using manual dial');
          return;
        }
      }
      setSensorActive(true);
      setSensorStatus('Listening for device compass sensor...');
    } catch {
      setSensorStatus('Compass sensor unavailable on this device — using manual dial');
    }
  };

  const myLoc = me?.location || me?.lastLocation;
  const friendLoc = targetFriend?.location || targetFriend?.lastLocation;

  const hasCoords = Boolean(myLoc && friendLoc);
  const distanceMeters =
    myLoc && friendLoc
      ? haversineDistanceMeters(myLoc.lat, myLoc.lng, friendLoc.lat, friendLoc.lng)
      : null;
  const targetBearing =
    myLoc && friendLoc
      ? calculateBearingDegrees(myLoc.lat, myLoc.lng, friendLoc.lat, friendLoc.lng)
      : 0;
  const relativeAngle = normalizeSignedAngle(targetBearing - phoneHeading);
  const isAligned = Math.abs(relativeAngle) <= 15;
  const isCloseInCrowd = distanceMeters !== null && distanceMeters <= 25;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Crowd Compass Finder
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Point your phone to lock onto a friend&apos;s signal in concerts, festivals, stations, or busy streets.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => (sensorActive ? setSensorActive(false) : enablePhoneSensor())}
            className={`h-10 px-4 rounded-xl text-xs font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
              sensorActive
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Compass className="w-4 h-4" />
            {sensorActive ? 'Sensor Listening' : 'Use Phone Compass'}
          </button>
        </div>
      </div>

      {friends.length === 0 ? (
        <div className="py-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-3">
            <Radio className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-900">
            Waiting for a friend to join this trip
          </h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Copy and send the trip invite link above. Once a friend joins and shares their location, you can lock the Crowd Compass directly onto their phone.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-6 items-center">
          {/* Left: Precision SVG Compass Dial */}
          <div className="lg:col-span-6 flex flex-col items-center">
            <div className="relative w-72 h-72 sm:w-80 sm:h-80 flex items-center justify-center">
              <svg
                viewBox="0 0 320 320"
                className="w-full h-full select-none"
                aria-label="Friend finder compass dial"
              >
                {/* Outer static bezel */}
                <circle
                  cx="160"
                  cy="160"
                  r="148"
                  fill="#F8FAFC"
                  stroke="#E2E8F0"
                  strokeWidth="2"
                />
                <circle
                  cx="160"
                  cy="160"
                  r="116"
                  fill="#FFFFFF"
                  stroke="#E2E8F0"
                  strokeWidth="1"
                />

                {/* Top Phone Forward Reference Notch */}
                <polygon points="160,8 153,20 167,20" fill="#0F172A" />

                {/* Rotating Compass Cardinal Ring (oriented to -phoneHeading) */}
                <g
                  style={{
                    transform: `rotate(${-phoneHeading}deg)`,
                    transformOrigin: '160px 160px',
                    transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                >
                  {Array.from({ length: 36 }).map((_, i) => {
                    const deg = i * 10;
                    const isMajor = deg % 90 === 0;
                    const isMid = deg % 30 === 0;
                    const rOuter = 142;
                    const rInner = isMajor ? 128 : isMid ? 133 : 137;
                    const rad = ((deg - 90) * Math.PI) / 180;
                    return (
                      <line
                        key={deg}
                        x1={160 + rInner * Math.cos(rad)}
                        y1={160 + rInner * Math.sin(rad)}
                        x2={160 + rOuter * Math.cos(rad)}
                        y2={160 + rOuter * Math.sin(rad)}
                        stroke={isMajor ? '#0F172A' : '#CBD5E1'}
                        strokeWidth={isMajor ? 2 : 1}
                      />
                    );
                  })}

                  <text
                    x="160"
                    y="44"
                    textAnchor="middle"
                    className="fill-red-600 text-[13px] font-bold font-mono"
                  >
                    N
                  </text>
                  <text
                    x="278"
                    y="165"
                    textAnchor="middle"
                    className="fill-slate-600 text-[12px] font-semibold font-mono"
                  >
                    E
                  </text>
                  <text
                    x="160"
                    y="286"
                    textAnchor="middle"
                    className="fill-slate-600 text-[12px] font-semibold font-mono"
                  >
                    S
                  </text>
                  <text
                    x="42"
                    y="165"
                    textAnchor="middle"
                    className="fill-slate-600 text-[12px] font-semibold font-mono"
                  >
                    W
                  </text>
                </g>

                {/* Target Friend Directional Arrow (rotates to relativeAngle) */}
                {hasCoords && (
                  <g
                    style={{
                      transform: `rotate(${relativeAngle}deg)`,
                      transformOrigin: '160px 160px',
                      transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                  >
                    {/* Cone beam */}
                    <path
                      d="M160 160 L126 56 A110 110 0 0 1 194 56 Z"
                      fill={isAligned ? 'rgba(5, 150, 105, 0.14)' : 'rgba(37, 99, 235, 0.12)'}
                    />
                    {/* Pointer Needle */}
                    <polygon
                      points="160,36 146,162 160,148 174,162"
                      fill={isAligned ? '#059669' : '#2563EB'}
                    />
                    <circle
                      cx="160"
                      cy="160"
                      r="10"
                      fill={isAligned ? '#059669' : '#2563EB'}
                      stroke="#FFFFFF"
                      strokeWidth="3"
                    />
                  </g>
                )}
              </svg>

              {/* Center distance readout */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <div className="mt-20 bg-white/95 border border-slate-200 rounded-xl px-3 py-1 shadow-xs text-center">
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 leading-tight">
                    {distanceMeters !== null ? formatDistance(distanceMeters) : 'No GPS'}
                  </div>
                  <div className="text-[11px] font-medium text-slate-500">
                    {hasCoords
                      ? isCloseInCrowd
                        ? 'Very close nearby'
                        : describeRelativeTurn(relativeAngle)
                      : 'Need both locations'}
                  </div>
                </div>
              </div>
            </div>

            {/* Manual Heading Calibration Slider (always works on laptops/desktops or indoors) */}
            <div className="w-full max-w-xs mt-4 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <Smartphone className="w-3.5 h-3.5 text-slate-500" />
                  Your Phone Heading
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {phoneHeading}° {bearingToCardinal(phoneHeading)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={359}
                value={phoneHeading}
                onChange={(e) => {
                  setSensorActive(false);
                  setPhoneHeading(Number(e.target.value));
                  setSensorStatus('Manual heading calibration');
                }}
                className="w-full accent-blue-600 cursor-pointer"
                aria-label="Adjust phone compass heading"
              />
              <div className="text-[11px] text-slate-500 mt-1">{sensorStatus}</div>
            </div>
          </div>

          {/* Right: Target Friend Selection & Telemetry */}
          <div className="lg:col-span-6 space-y-5">
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-2">
                Select friend to locate
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {friends.map((friend) => {
                  const selected = targetFriend?.id === friend.id;
                  const fLoc = friend.location || friend.lastLocation;
                  const dist =
                    myLoc && fLoc
                      ? formatDistance(
                          haversineDistanceMeters(myLoc.lat, myLoc.lng, fLoc.lat, fLoc.lng)
                        )
                      : 'No fix';
                  return (
                    <button
                      key={friend.id}
                      type="button"
                      onClick={() => onSelectFriend(friend.id)}
                      className={`p-3 rounded-xl border text-left transition-colors min-h-[52px] flex items-center justify-between gap-2 ${
                        selected
                          ? 'border-blue-600 bg-blue-50/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: friend.color }}
                        >
                          {(friend.name[0] || '?').toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {friend.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {dist}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {targetFriend && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Locked on: {targetFriend.name}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {targetFriend.online && targetFriend.sharingEnabled
                        ? `Live signal · ${targetFriend.statusText}`
                        : `Showing last known spot · ${formatRelativeTime(targetFriend.lastSeenAt, nowMs)}`}
                    </div>
                  </div>
                  <div
                    className={`text-xs font-medium px-2.5 py-1 rounded-lg ${
                      isAligned
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {hasCoords ? describeRelativeTurn(relativeAngle) : 'Waiting for GPS'}
                  </div>
                </div>

                {/* Clean 2x2 Telemetry Grid */}
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 text-xs">
                  <div>
                    <div className="text-slate-500">True Bearing</div>
                    <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Navigation2 className="w-3.5 h-3.5 text-blue-600" />
                      {hasCoords
                        ? `${Math.round(targetBearing)}° ${bearingToCardinal(targetBearing)}`
                        : '—'}
                    </div>
                  </div>

                  <div>
                    <div className="text-slate-500">Distance & Accuracy</div>
                    <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {distanceMeters !== null ? formatDistance(distanceMeters) : '—'}
                      {friendLoc?.accuracy ? ` (±${Math.round(friendLoc.accuracy)} m)` : ''}
                    </div>
                  </div>

                  <div>
                    <div className="text-slate-500">Friend Battery</div>
                    <div
                      className={`text-sm font-semibold font-mono tabular-nums mt-0.5 flex items-center gap-1.5 ${
                        targetFriend.batteryLevel !== null && targetFriend.batteryLevel <= 20
                          ? 'text-red-600'
                          : 'text-slate-900'
                      }`}
                    >
                      {targetFriend.batteryCharging ? (
                        <BatteryCharging className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Battery className="w-4 h-4 text-slate-500" />
                      )}
                      {targetFriend.batteryLevel !== null
                        ? `${targetFriend.batteryLevel}%${targetFriend.batteryCharging ? ' Charging' : ''}`
                        : 'Not reported'}
                    </div>
                  </div>

                  <div>
                    <div className="text-slate-500">Last Location Ping</div>
                    <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatRelativeTime(targetFriend.lastSeenAt, nowMs)}
                    </div>
                  </div>
                </div>

                {friendLoc && (
                  <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="truncate font-mono tabular-nums">
                      {friendLoc.placeLabel || `${friendLoc.lat.toFixed(5)}, ${friendLoc.lng.toFixed(5)}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendQuickPing(
                          targetFriend.name,
                          distanceMeters !== null ? formatDistance(distanceMeters) : 'nearby'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-800 hover:bg-slate-100 font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <Send className="w-3.5 h-3.5 text-blue-600" />
                      Ping Friend
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
