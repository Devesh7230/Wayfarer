import { useEffect, useState } from 'react';
import { Activity, Clock, Database, RefreshCw, ShieldCheck } from 'lucide-react';
import type { QuotaSnapshot } from '../types';
import { formatCountdown, formatRelativeTime } from '../utils/geo';

interface ApiQuotaViewProps {
  quota: QuotaSnapshot | null;
  onRefresh: () => void;
  refreshing: boolean;
}

export function ApiQuotaView({ quota, onRefresh, refreshing }: ApiQuotaViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const getBarColor = (used: number, limit: number) => {
    const ratio = limit > 0 ? used / limit : 0;
    if (ratio >= 0.9) return 'bg-red-600';
    if (ratio >= 0.7) return 'bg-amber-500';
    return 'bg-blue-600';
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Free API Usage & Refresh Schedule
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Wayfarer runs on 100% free OpenStreetMap, Nominatim, and OSRM APIs. Live quotas and reset timers are tracked below.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center gap-2 shrink-0 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Quotas
          </button>
        </div>

        {!quota ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Loading live API quota metrics...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-6">
            {quota.providers.map((p) => {
              const minutePct = Math.min(100, Math.round((p.minuteUsed / p.minuteLimit) * 100));
              const dailyPct = Math.min(100, Math.round((p.dailyUsed / p.dailyLimit) * 100));
              const minuteRemaining = Math.max(0, p.minuteLimit - p.minuteUsed);
              const dailyRemaining = Math.max(0, p.dailyLimit - p.dailyUsed);

              return (
                <div
                  key={p.id}
                  className="border border-slate-200 rounded-2xl p-4 bg-slate-50/40 flex flex-col justify-between space-y-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                        <div className="text-xs text-slate-500 mt-0.5">{p.provider}</div>
                      </div>
                      <span
                        className={`text-[11px] font-medium ${
                          p.lastStatus === 'rate_limited'
                            ? 'text-red-600'
                            : p.lastStatus === 'error'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {p.lastStatus === 'rate_limited'
                          ? 'Rate limited'
                          : p.lastStatus === 'error'
                          ? 'Error'
                          : 'Healthy'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                      {p.policySummary}
                    </p>
                  </div>

                  <div className="space-y-3 pt-2 border-t border-slate-200/70">
                    {/* Per-Minute Window */}
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-slate-600 font-medium">1-Minute Window</span>
                        <span className="font-mono tabular-nums text-slate-900 font-semibold">
                          {p.minuteUsed} / {p.minuteLimit}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${getBarColor(p.minuteUsed, p.minuteLimit)}`}
                          style={{ width: `${minutePct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                        <span>{minuteRemaining} left</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Resets in {formatCountdown(p.minuteResetsAt, nowMs)}
                        </span>
                      </div>
                    </div>

                    {/* Daily Fair-Use Window */}
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-slate-600 font-medium">Daily Free Budget</span>
                        <span className="font-mono tabular-nums text-slate-900 font-semibold">
                          {p.dailyUsed} / {p.dailyLimit}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${getBarColor(p.dailyUsed, p.dailyLimit)}`}
                          style={{ width: `${dailyPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                        <span>{dailyRemaining} left</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          UTC reset {formatCountdown(p.dailyResetsAt, nowMs)}
                        </span>
                      </div>
                    </div>

                    {/* Cache Savings & Burst */}
                    <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Database className="w-3.5 h-3.5 text-emerald-600" />
                        Cache hits saved: <strong className="font-mono tabular-nums">{p.cacheHits}</strong>
                      </span>
                      {p.burstLimitMs > 0 && (
                        <span className="font-mono tabular-nums text-slate-500">
                          Burst: 1/{p.burstLimitMs}ms
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live WebSocket + Request Log */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Free API Requests
            </h3>
          </div>
          <div className="text-xs text-slate-500 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Real-time WebSocket location sync runs directly on your server (0 external quota)
          </div>
        </div>

        {!quota || quota.recentLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No external API requests logged yet. Search a destination or calculate a route to see live requests and cache hits here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Provider</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Latency</th>
                  <th className="py-2.5 px-4 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quota.recentLogs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-4 font-medium text-slate-900 capitalize">
                      {entry.provider}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 max-w-xs truncate">
                      {entry.endpoint}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={
                          entry.cached
                            ? 'text-emerald-700 font-medium'
                            : 'text-slate-700'
                        }
                      >
                        {entry.cached ? 'Server Cache (0 quota)' : 'Live Free API'}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                        entry.status >= 400 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {entry.status}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {entry.durationMs} ms
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {formatRelativeTime(entry.timestamp, nowMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
