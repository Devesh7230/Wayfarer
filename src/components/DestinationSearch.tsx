import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Link2, Loader2, MapPin, Plus, Search } from 'lucide-react';
import type { GeocodeResult, QuotaSnapshot } from '../types';

interface DestinationSearchProps {
  onSelect: (result: GeocodeResult) => void;
  onQuotaUpdate?: (quota: QuotaSnapshot) => void;
  placeholder?: string;
}

const GOOGLE_MAPS_LINK_REGEX =
  /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[^\s/]+\/maps|(?:www\.|maps\.)?google\.[^\s/]+\/\?)/i;

export function DestinationSearch({
  onSelect,
  onQuotaUpdate,
  placeholder = 'Search place or paste a Google Maps link...',
}: DestinationSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [cacheNotice, setCacheNotice] = useState<boolean>(false);
  const [linkResolvedNotice, setLinkResolvedNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  const onQuotaRef = useRef(onQuotaUpdate);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    onQuotaRef.current = onQuotaUpdate;
  }, [onQuotaUpdate]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldownSec]);

  useEffect(() => {
    if (!linkResolvedNotice) return;
    const t = setTimeout(() => setLinkResolvedNotice(null), 4000);
    return () => clearTimeout(t);
  }, [linkResolvedNotice]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      setOpen(false);
      return;
    }

    // 1. Detect pasted Google Maps link (short share link or full URL)
    if (GOOGLE_MAPS_LINK_REGEX.test(trimmed)) {
      const controller = new AbortController();
      const timer = setTimeout(async () => {
        setLoading(true);
        setError(null);
        setOpen(true);
        try {
          const res = await fetch('/api/parse-map-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: trimmed }),
            signal: controller.signal,
          });
          const data = await res.json();
          if (data.quota && onQuotaRef.current) {
            onQuotaRef.current(data.quota);
          }
          if (!res.ok || !data.result) {
            setError(data.error || 'Could not extract destination from Google Maps link');
            setResults([]);
            return;
          }
          const resolved = data.result as GeocodeResult;
          onSelectRef.current(resolved);
          setQuery('');
          setResults([]);
          setOpen(false);
          setLinkResolvedNotice(`Imported "${resolved.name}" from Google Maps link`);
        } catch (err) {
          if ((err as Error).name !== 'AbortError') {
            setError('Failed to resolve Google Maps link');
          }
        } finally {
          setLoading(false);
        }
      }, 200);

      return () => {
        clearTimeout(timer);
        controller.abort();
      };
    }

    // 2. Standard Nominatim text search
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (data.quota && onQuotaRef.current) {
          onQuotaRef.current(data.quota);
        }
        if (!res.ok) {
          if (res.status === 429 && data.retryAfterMs) {
            setCooldownSec(Math.ceil(data.retryAfterMs / 1000));
          }
          setError(data.error || 'Search temporarily rate-limited');
          setResults([]);
          setOpen(true);
          return;
        }
        setResults(data.results || []);
        setCacheNotice(Boolean(data.cached));
        setOpen(true);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError('Unable to reach Nominatim geocoding');
        }
      } finally {
        setLoading(false);
      }
    }, 650);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handlePick = (item: GeocodeResult) => {
    onSelect(item);
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  const isLinkInput = GOOGLE_MAPS_LINK_REGEX.test(query.trim());

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        {isLinkInput ? (
          <Link2 className="w-4 h-4 text-blue-600 absolute left-3 pointer-events-none" />
        ) : (
          <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        )}
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (results.length > 0 || error) setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full h-11 pl-9 pr-10 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
        />
        {loading && (
          <Loader2 className="w-4 h-4 text-blue-600 animate-spin absolute right-3" />
        )}
      </div>

      {linkResolvedNotice && (
        <div className="mt-1.5 text-xs text-emerald-700 font-medium inline-flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{linkResolvedNotice}</span>
        </div>
      )}

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          {isLinkInput && loading && (
            <div className="px-3.5 py-3 text-xs text-blue-700 bg-blue-50 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Reading Google Maps link & extracting coordinates...</span>
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2.5 text-xs text-amber-800 bg-amber-50 flex items-center justify-between gap-2">
              <span>{error}</span>
              {cooldownSec > 0 && (
                <span className="font-mono tabular-nums inline-flex items-center gap-1 text-amber-900 font-medium shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                  {cooldownSec}s
                </span>
              )}
            </div>
          )}

          {!error && !isLinkInput && results.length === 0 && !loading && (
            <div className="px-3.5 py-3 text-xs text-slate-500">
              No matching places found on OpenStreetMap.
            </div>
          )}

          {results.length > 0 && (
            <div>
              <div className="px-3.5 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                <span>OpenStreetMap Nominatim results</span>
                <span>{cacheNotice ? 'Served from cache (0 quota)' : 'Live API query'}</span>
              </div>
              <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {results.map((item) => (
                  <li key={item.placeId}>
                    <button
                      type="button"
                      onClick={() => handlePick(item)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-start justify-between gap-3 min-h-[44px]"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <MapPin className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-500 line-clamp-1">
                            {item.displayName}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 shrink-0 mt-0.5">
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
