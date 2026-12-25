import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Bus,
  Calendar,
  MapPin,
  Plane,
  Search,
  TrainFront,
} from 'lucide-react';
import { TRAVEL_CATALOG } from '../data/mockData';
import type { CurrencyConfig, TravelOption, TravelTab } from '../types/wallet';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface TravelHubProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  onBookTravel: (payload: {
    option: TravelOption;
    origin: string;
    destination: string;
    travelDate: string;
  }) => boolean;
}

const TABS: Array<{ id: TravelTab; label: string; icon: typeof Plane }> = [
  { id: 'flights', label: 'Flights', icon: Plane },
  { id: 'trains', label: 'Trains', icon: TrainFront },
  { id: 'buses', label: 'Buses', icon: Bus },
  { id: 'hotels', label: 'Hotels', icon: Building2 },
];

const DEFAULT_ROUTES: Record<TravelTab, { origin: string; destination: string }> = {
  flights: { origin: 'Mumbai', destination: 'Bengaluru' },
  trains: { origin: 'Mumbai', destination: 'Pune' },
  buses: { origin: 'Bengaluru', destination: 'Mysuru' },
  hotels: { origin: 'Goa', destination: 'Panaji' },
};

export function TravelHub({
  isOpen,
  onClose,
  balance,
  currency,
  onBookTravel,
}: TravelHubProps) {
  const defaultDate = useMemo(() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    return d.toISOString().split('T')[0];
  }, []);

  const [activeTab, setActiveTab] = useState<TravelTab>('flights');
  const [origin, setOrigin] = useState(DEFAULT_ROUTES.flights.origin);
  const [destination, setDestination] = useState(DEFAULT_ROUTES.flights.destination);
  const [travelDate, setTravelDate] = useState(defaultDate);
  const [hasSearched, setHasSearched] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const results = useMemo(
    () => TRAVEL_CATALOG.filter((item) => item.type === activeTab),
    [activeTab]
  );

  const handleTabChange = (tab: TravelTab) => {
    setActiveTab(tab);
    setOrigin(DEFAULT_ROUTES[tab].origin);
    setDestination(DEFAULT_ROUTES[tab].destination);
    setHasSearched(true);
    setError(null);
  };

  const handleSearch = () => {
    if (!origin.trim() || (!isHotel && !destination.trim())) {
      setError('Please enter origin and destination to search.');
      return;
    }
    setError(null);
    setHasSearched(true);
  };

  const handleBook = (option: TravelOption) => {
    if (option.price > balance) {
      setError(
        `Insufficient wallet balance for this booking. Available: ${formatMoney(balance, currency)}.`
      );
      return;
    }
    const ok = onBookTravel({
      option,
      origin: origin.trim() || option.origin,
      destination: destination.trim() || option.destination,
      travelDate,
    });
    if (ok) {
      onClose();
    }
  };

  const isHotel = activeTab === 'hotels';

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="Travel Bookings"
      subtitle="Book & pay directly from U2Pay Wallet"
      fullHeight
      footer={
        <div className="flex items-center justify-between text-xs y2p-muted">
          <span>Wallet Balance</span>
          <span className="font-bold y2p-text tabular-nums">
            {formatMoney(balance, currency)}
          </span>
        </div>
      }
    >
      {/* Tabbed Category Bar */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-slate-200/70 dark:bg-white/10 special:bg-white/45 rounded-2xl">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabChange(tab.id)}
              className={`min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-all whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 text-[#4F46E5] dark:text-indigo-300 shadow-sm'
                  : 'y2p-text-secondary hover:y2p-text'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Search Form Card */}
      <div className="mt-4 y2p-card rounded-3xl p-4 space-y-3">
        <div className={`grid gap-2.5 ${isHotel ? 'grid-cols-1' : 'grid-cols-2'}`}>
          <div>
            <label
              htmlFor="travel-origin"
              className="block text-[11px] font-semibold y2p-muted mb-1"
            >
              {isHotel ? 'City or Area' : 'Origin'}
            </label>
            <div className="flex items-center gap-2 px-3 min-h-[44px] rounded-xl y2p-input">
              <MapPin className="w-3.5 h-3.5 y2p-muted shrink-0" />
              <input
                id="travel-origin"
                type="text"
                value={origin}
                onChange={(e) => {
                  setOrigin(e.target.value);
                  setError(null);
                }}
                className="w-full bg-transparent outline-none text-sm font-semibold y2p-text"
              />
            </div>
          </div>

          {!isHotel && (
            <div>
              <label
                htmlFor="travel-dest"
                className="block text-[11px] font-semibold y2p-muted mb-1"
              >
                Destination
              </label>
              <div className="flex items-center gap-2 px-3 min-h-[44px] rounded-xl y2p-input">
                <MapPin className="w-3.5 h-3.5 text-[#4F46E5] dark:text-indigo-400 shrink-0" />
                <input
                  id="travel-dest"
                  type="text"
                  value={destination}
                  onChange={(e) => {
                    setDestination(e.target.value);
                    setError(null);
                  }}
                  className="w-full bg-transparent outline-none text-sm font-semibold y2p-text"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-end gap-2.5">
          <div className="flex-1">
            <label
              htmlFor="travel-date"
              className="block text-[11px] font-semibold y2p-muted mb-1"
            >
              {isHotel ? 'Check-in Date' : 'Travel Date'}
            </label>
            <div className="flex items-center gap-2 px-3 min-h-[44px] rounded-xl y2p-input">
              <Calendar className="w-3.5 h-3.5 y2p-muted shrink-0" />
              <input
                id="travel-date"
                type="date"
                value={travelDate}
                onChange={(e) => setTravelDate(e.target.value)}
                className="w-full bg-transparent outline-none text-sm font-semibold y2p-text tabular-nums dark:[color-scheme:dark]"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSearch}
            className="min-h-[44px] px-4 rounded-xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0"
          >
            <Search className="w-3.5 h-3.5" />
            Search
          </button>
        </div>

        {error && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
        )}
      </div>

      {/* Results List */}
      {hasSearched && (
        <div className="mt-4 space-y-2.5 pb-2">
          <p className="text-xs font-semibold y2p-muted px-1">
            Available {activeTab} · {results.length} options
          </p>

          {results.map((option) => (
            <div
              key={option.id}
              className="y2p-card rounded-3xl p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text truncate">
                    {option.provider}
                  </p>
                  <p className="text-xs y2p-muted mt-0.5 tabular-nums">
                    {option.code} · {option.detail}
                  </p>
                </div>
                <p className="text-lg font-extrabold y2p-text tabular-nums shrink-0">
                  {formatMoney(option.price, currency, { decimals: 0 })}
                </p>
              </div>

              <div className="mt-3 pt-3 border-t y2p-divider flex items-center justify-between gap-3">
                <div className="text-xs min-w-0">
                  {isHotel ? (
                    <span className="font-medium y2p-text-secondary truncate block">
                      {origin || option.origin} · Check-in {option.departTime}
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5 font-semibold y2p-text tabular-nums">
                      <span>{option.departTime}</span>
                      <ArrowRight className="w-3.5 h-3.5 y2p-muted" />
                      <span>{option.arriveTime}</span>
                      <span className="y2p-muted font-normal">
                        · {option.duration}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleBook(option)}
                  className="min-h-[38px] px-4 rounded-xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-95 text-white text-xs font-semibold transition-all whitespace-nowrap shrink-0"
                >
                  Book Now
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </SheetContainer>
  );
}
