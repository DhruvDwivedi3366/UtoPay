import { useMemo, useState } from 'react';
import {
  Check,
  Crosshair,
  Globe,
  Loader2,
  MapPin,
  Search,
} from 'lucide-react';
import { INDIAN_CITIES, INDIAN_STATES } from '../data/indianCities';
import {
  createCustomManualLocation,
  createManualLocation,
  detectLocationViaGps,
  detectLocationViaIp,
} from '../lib/location';
import type { DetectedLocation } from '../types/wallet';
import { SheetContainer } from './SheetContainer';

interface LocationPickerSheetProps {
  isOpen: boolean;
  onClose: () => void;
  currentLocation: DetectedLocation | null;
  onSelectLocation: (loc: DetectedLocation) => void;
}

export function LocationPickerSheet({
  isOpen,
  onClose,
  currentLocation,
  onSelectLocation,
}: LocationPickerSheetProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [detecting, setDetecting] = useState<'gps' | 'ip' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customCity, setCustomCity] = useState('');
  const [customState, setCustomState] = useState('Maharashtra');

  const popularCities = useMemo(
    () => INDIAN_CITIES.filter((c) => c.popular),
    []
  );

  const filteredCities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return INDIAN_CITIES;
    return INDIAN_CITIES.filter(
      (c) =>
        c.city.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        c.regionLabel.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const handleClose = () => {
    setError(null);
    setDetecting(null);
    setSearchQuery('');
    onClose();
  };

  const handleGpsDetect = async () => {
    setDetecting('gps');
    setError(null);
    try {
      const loc = await detectLocationViaGps();
      onSelectLocation(loc);
      handleClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not determine location via GPS.'
      );
    } finally {
      setDetecting(null);
    }
  };

  const handleIpDetect = async () => {
    setDetecting('ip');
    setError(null);
    try {
      const loc = await detectLocationViaIp();
      onSelectLocation(loc);
      handleClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not detect location via network IP.'
      );
    } finally {
      setDetecting(null);
    }
  };

  const handleCustomSubmit = () => {
    if (customCity.trim().length < 2) {
      setError('Enter a city name (at least 2 characters).');
      return;
    }
    const loc = createCustomManualLocation(customCity, customState);
    onSelectLocation(loc);
    setCustomCity('');
    handleClose();
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={handleClose}
      title="Your Location"
      subtitle="Prioritizes local & regional utility billers automatically"
      fullHeight
    >
      <div className="space-y-4 pb-3">
        {/* Auto-Detect Controls */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={detecting !== null}
            onClick={() => void handleGpsDetect()}
            className="min-h-[52px] px-3 rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 active:scale-[0.98] transition-all"
          >
            {detecting === 'gps' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Crosshair className="w-4 h-4" />
            )}
            Use Live GPS
          </button>

          <button
            type="button"
            disabled={detecting !== null}
            onClick={() => void handleIpDetect()}
            className="min-h-[52px] px-3 rounded-2xl y2p-card y2p-card-interactive disabled:opacity-60 y2p-text text-xs font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            {detecting === 'ip' ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#4F46E5]" />
            ) : (
              <Globe className="w-4 h-4 text-[#10B981]" />
            )}
            Auto-Detect (IP)
          </button>
        </div>

        {error && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400 px-1">
            {error}
          </p>
        )}

        {/* Current Active Location Summary */}
        {currentLocation && (
          <div className="rounded-2xl bg-emerald-50/75 dark:bg-emerald-500/12 special:bg-white/60 border border-emerald-200/80 dark:border-emerald-400/25 special:border-white/80 px-4 py-3 flex items-start gap-3">
            <MapPin className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold y2p-text">
                {currentLocation.city}, {currentLocation.state}
              </p>
              <p className="text-[11px] y2p-muted mt-0.5 leading-snug">
                Source:{' '}
                {currentLocation.source === 'gps'
                  ? 'Live GPS'
                  : currentLocation.source === 'ip'
                    ? 'IP Fallback'
                    : 'Manual Selection'}
                {currentLocation.note ? ` · ${currentLocation.note}` : ''}
              </p>
            </div>
          </div>
        )}

        {/* Popular City Quick Chips */}
        <div>
          <p className="text-xs font-semibold y2p-muted mb-2 px-0.5">
            Popular Cities
          </p>
          <div className="flex flex-wrap gap-1.5">
            {popularCities.map((item) => {
              const active =
                currentLocation?.city.toLowerCase() === item.city.toLowerCase() &&
                currentLocation?.state.toLowerCase() === item.state.toLowerCase();
              return (
                <button
                  key={`${item.city}-${item.state}`}
                  type="button"
                  onClick={() => {
                    onSelectLocation(createManualLocation(item));
                    handleClose();
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                    active
                      ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white border-[#0B1120] dark:border-[#4F46E5]'
                      : 'y2p-soft y2p-text hover:opacity-85'
                  }`}
                >
                  {item.city}
                </button>
              );
            })}
          </div>
        </div>

        {/* Searchable City Directory */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5 px-3.5 min-h-[44px] rounded-2xl y2p-input">
            <Search className="w-4 h-4 y2p-muted shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Indian city or state…"
              aria-label="Search city or state"
              className="flex-1 bg-transparent outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="y2p-card rounded-3xl y2p-divide max-h-[220px] overflow-y-auto">
            {filteredCities.length === 0 ? (
              <p className="p-4 text-xs text-center y2p-muted">
                No preset city matches “{searchQuery.trim()}”. Enter it manually below.
              </p>
            ) : (
              filteredCities.map((item) => {
                const active =
                  currentLocation?.city.toLowerCase() === item.city.toLowerCase() &&
                  currentLocation?.state.toLowerCase() === item.state.toLowerCase();
                return (
                  <button
                    key={`${item.city}-${item.state}`}
                    type="button"
                    onClick={() => {
                      onSelectLocation(createManualLocation(item));
                      handleClose();
                    }}
                    className="w-full min-h-[54px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/5 special:hover:bg-white/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold y2p-text truncate">
                        {item.city}
                      </p>
                      <p className="text-[11px] y2p-muted truncate">
                        {item.state} · {item.regionLabel}
                      </p>
                    </div>
                    {active && (
                      <Check className="w-4 h-4 text-[#10B981] shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Custom City / State Override */}
        <div className="y2p-card rounded-3xl p-4 space-y-2.5">
          <p className="text-xs font-bold y2p-text">Custom City Override</p>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={customCity}
              onChange={(e) => {
                setCustomCity(e.target.value);
                setError(null);
              }}
              placeholder="City name"
              className="min-h-[42px] px-3 rounded-xl y2p-input outline-none text-xs font-medium y2p-text placeholder:text-slate-400"
            />
            <select
              value={customState}
              onChange={(e) => setCustomState(e.target.value)}
              className="min-h-[42px] px-2.5 rounded-xl y2p-input outline-none text-xs font-medium y2p-text dark:[color-scheme:dark]"
            >
              {INDIAN_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleCustomSubmit}
            className="w-full min-h-[42px] rounded-xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
          >
            Apply City & State
          </button>
        </div>
      </div>
    </SheetContainer>
  );
}
