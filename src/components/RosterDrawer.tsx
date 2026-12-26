import { useMemo, useState } from 'react';
import { RefreshCw, Search, X, ExternalLink } from 'lucide-react';
import { formatNumberAr, type PlayerStat } from '../data/players';

interface RosterDrawerProps {
  open: boolean;
  onClose: () => void;
  players: PlayerStat[];
  asOfDate: string;
  lastSyncedAt: string | null;
  sources: Array<{ url: string; title?: string }>;
  isRefreshing: boolean;
  refreshMessage: string | null;
  portraits: Record<string, string>;
  onRefreshStats: () => void;
  onSelectPlayer: (player: PlayerStat) => void;
}

type FilterKey = 'all' | 'active' | 'legends' | 'arab';

const ARAB_COUNTRIES = new Set(['مصر', 'المغرب', 'الجزائر']);

export function RosterDrawer({
  open,
  onClose,
  players,
  asOfDate,
  lastSyncedAt,
  sources,
  isRefreshing,
  refreshMessage,
  portraits,
  onRefreshStats,
  onSelectPlayer,
}: RosterDrawerProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return players.filter((p) => {
      if (filter === 'active' && p.era !== 'حالي') return false;
      if (filter === 'legends' && p.era !== 'أسطورة') return false;
      if (filter === 'arab' && !ARAB_COUNTRIES.has(p.countryAr)) return false;
      if (!q) return true;
      return (
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q) ||
        p.clubAr.toLowerCase().includes(q) ||
        p.countryAr.toLowerCase().includes(q)
      );
    });
  }, [players, filter, query]);

  if (!open) return null;

  const formattedDate = asOfDate.split('-').reverse().join('/');

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/65"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="قائمة أشهر 40 لاعب كرة قدم"
    >
      <div
        dir="rtl"
        className="relative w-full md:max-w-5xl h-[88vh] md:h-[82vh] bg-[#071C18] text-[#E9E6D4] border-t md:border border-[#E9E6D4]/20 rounded-t-3xl md:rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="md:hidden w-12 h-1.5 bg-[#E9E6D4]/30 rounded-full mx-auto mt-3 shrink-0" />

        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 md:px-8 pt-4 pb-4 border-b border-[#E9E6D4]/12 shrink-0">
          <div className="min-w-0">
            <h2 className="font-ruqaa text-3xl md:text-4xl leading-tight text-[#E9E6D4]">
              سجل الأساطير ({players.length} لاعباً)
            </h2>
            <p className="text-xs md:text-sm text-[#E9E6D4]/75 mt-1">
              مرتّبون من الأشهر عالمياً بلا أي تكرار
              <span className="mx-2" aria-hidden="true">·</span>
              <span>إحصائيات حتى {formattedDate}</span>
              {lastSyncedAt && (
                <>
                  <span className="mx-2 hidden sm:inline" aria-hidden="true">·</span>
                  <span className="hidden sm:inline text-[#E79DB5]">
                    تحديث تلقائي يومي مفعّل
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefreshStats}
              disabled={isRefreshing}
              className="min-h-[44px] px-3.5 md:px-4 rounded-lg bg-[#E9E6D4] text-[#071C18] text-xs md:text-sm font-semibold flex items-center gap-2 hover:bg-white transition-colors disabled:opacity-60 whitespace-nowrap"
              aria-label="تحديث الإحصائيات المباشرة الآن"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isRefreshing ? 'جارٍ التحديث...' : 'تحديث الآن'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] rounded-lg border border-[#E9E6D4]/25 flex items-center justify-center text-[#E9E6D4] hover:bg-[#E9E6D4]/10 transition-colors"
              aria-label="إغلاق القائمة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Status feedback line */}
        {refreshMessage && (
          <div className="px-5 md:px-8 py-2.5 text-xs md:text-sm bg-[#14503F]/45 text-[#E9E6D4] border-b border-[#E9E6D4]/10 shrink-0">
            {refreshMessage}
          </div>
        )}

        {/* Search & interactive filter tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-5 md:px-8 py-3.5 border-b border-[#E9E6D4]/12 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#E9E6D4]/55 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث باسم اللاعب أو النادي أو البلد..."
              className="w-full min-h-[44px] pr-10 pl-4 rounded-lg bg-[#04120F] border border-[#E9E6D4]/20 text-sm text-[#E9E6D4] placeholder:text-[#E9E6D4]/45 focus:outline-none focus:border-[#E79DB5]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#04120F] rounded-lg overflow-x-auto shrink-0">
            {(
              [
                ['all', 'الكل'],
                ['active', 'حاليون'],
                ['legends', 'أساطير'],
                ['arab', 'نجوم العرب'],
              ] as Array<[FilterKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-[38px] px-3.5 rounded-md text-xs md:text-sm font-semibold whitespace-nowrap transition-colors ${
                  filter === key
                    ? 'bg-[#E9E6D4] text-[#071C18]'
                    : 'text-[#E9E6D4]/75 hover:text-[#E9E6D4]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Player Grid */}
        <div className="flex-1 overflow-y-auto roster-scroll px-5 md:px-8 py-5">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-[#E9E6D4]/65">
              لا يوجد لاعب مطابق لبحثك حالياً.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((p) => {
                const imgUrl = portraits[p.id];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectPlayer(p);
                      onClose();
                    }}
                    className="group text-right w-full rounded-xl overflow-hidden bg-[#0B2620] border border-[#E9E6D4]/15 hover:border-[#E79DB5] transition-all flex flex-col focus-visible:outline-[#E79DB5]"
                  >
                    {/* Card top visual */}
                    <div
                      className="relative w-full aspect-[16/9] overflow-hidden"
                      style={{
                        background: `linear-gradient(135deg, #071C18 0%, ${p.secondary} 60%, #04120F 100%)`,
                      }}
                    >
                      {imgUrl ? (
                        <img
                          src={imgUrl}
                          alt={p.nameAr}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <span
                            className="font-mono-stat text-6xl font-bold opacity-35"
                            style={{ color: p.accent }}
                          >
                            {p.jersey}
                          </span>
                        </div>
                      )}
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(to top, rgba(7,28,24,0.92) 0%, rgba(7,28,24,0.22) 55%, rgba(7,28,24,0.12) 100%)',
                        }}
                      />
                      <span
                        className="absolute top-2.5 left-3 font-mono-stat text-xs font-semibold"
                        style={{ color: p.accent }}
                      >
                        #{p.rank}
                      </span>
                      <span className="absolute top-2.5 right-3 text-xs text-[#E9E6D4]/90">
                        {p.clubAr}
                      </span>
                      <h3 className="absolute bottom-2.5 right-3 left-3 font-ruqaa text-2xl leading-tight text-[#E9E6D4] truncate">
                        {p.nameAr}
                      </h3>
                    </div>

                    {/* Card stats strip (zero pills — clean typographic columns) */}
                    <div className="grid grid-cols-4 gap-2 px-3 py-3 border-t border-[#E9E6D4]/10 text-center">
                      <div>
                        <div className="font-mono-stat text-base font-semibold text-[#E9E6D4]">
                          {formatNumberAr(p.goals)}
                        </div>
                        <div className="text-[11px] text-[#E9E6D4]/60">هدف</div>
                      </div>
                      <div>
                        <div className="font-mono-stat text-base font-semibold text-[#E9E6D4]">
                          {formatNumberAr(p.assists)}
                        </div>
                        <div className="text-[11px] text-[#E9E6D4]/60">تمريرة</div>
                      </div>
                      <div>
                        <div className="font-mono-stat text-base font-semibold text-[#E9E6D4]">
                          {formatNumberAr(p.matches)}
                        </div>
                        <div className="text-[11px] text-[#E9E6D4]/60">مباراة</div>
                      </div>
                      <div>
                        <div className="font-mono-stat text-base font-semibold text-[#E79DB5]">
                          {formatNumberAr(p.trophies)}
                        </div>
                        <div className="text-[11px] text-[#E9E6D4]/60">بطولة</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Grounded Live Search Sources */}
          {sources.length > 0 && (
            <div className="mt-8 pt-5 border-t border-[#E9E6D4]/12">
              <div className="text-xs text-[#E9E6D4]/60 mb-2">مصادر التحديث المباشر:</div>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {sources.map((s) => (
                  <a
                    key={s.url}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-[#E79DB5] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[220px]">{s.title || s.url}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
