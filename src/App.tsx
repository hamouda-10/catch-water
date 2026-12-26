import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import {
  BASELINE_DATE,
  BASELINE_PLAYERS,
  formatNumberAr,
  type PlayersApiResponse,
  type PlayerStat,
} from './data/players';
import { StillwaterScene } from './scene/StillwaterScene';
import { RosterDrawer } from './components/RosterDrawer';

function getTimeName(val: number): string {
  if (val < 0.25) return 'صباح';
  if (val < 0.52) return 'ظهر';
  if (val < 0.78) return 'غسق';
  return 'ليل';
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<StillwaterScene | null>(null);
  const keepBtnRef = useRef<HTMLButtonElement | null>(null);

  const [players, setPlayers] = useState<PlayerStat[]>(BASELINE_PLAYERS);
  const [asOfDate, setAsOfDate] = useState(BASELINE_DATE);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [sources, setSources] = useState<Array<{ url: string; title?: string }>>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);

  const [loadPct, setLoadPct] = useState(0);
  const [ready, setReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const [isDown, setIsDown] = useState(false);
  const [isPond, setIsPond] = useState(false);
  const [rain, setRain] = useState(false);
  const [sound, setSound] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState(0.12);
  const [tip, setTip] = useState('اضغط على أي بطاقة عائمة لالتقاطها ومعرفة إحصائياتها.');
  const [stillSec, setStillSec] = useState(0);
  const [longestStill, setLongestStill] = useState(0);
  const [keptIds, setKeptIds] = useState<string[]>([]);
  const [portraits, setPortraits] = useState<Record<string, string>>({});

  const [focusPlayer, setFocusPlayer] = useState<PlayerStat | null>(null);
  const [focusShown, setFocusShown] = useState(false);
  const [focusIsKept, setFocusIsKept] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);

  const flagshipPlayers = useMemo(() => players.slice(0, 9), [players]);

  // Load latest daily-synced players from server on mount
  useEffect(() => {
    let active = true;
    const fetchPlayers = async () => {
      try {
        const res = await fetch('/api/players');
        if (!res.ok) return;
        const data = (await res.json()) as PlayersApiResponse;
        if (!active || !Array.isArray(data.players) || data.players.length === 0) return;
        setPlayers(data.players);
        setAsOfDate(data.asOfDate || BASELINE_DATE);
        setLastSyncedAt(data.lastSyncedAt || null);
        if (Array.isArray(data.sources)) setSources(data.sources);
        sceneRef.current?.updatePlayersData(data.players);
      } catch {
        // Keep baseline stats if offline
      }
    };
    void fetchPlayers();
    return () => {
      active = false;
    };
  }, []);

  // Initialize Three.js WebGL scene once inside isolated mount ref
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    try {
      const instance = new StillwaterScene(mount, BASELINE_PLAYERS, {
        onLoadProgress: (loaded, total) => {
          setLoadPct(Math.round((loaded / Math.max(1, total)) * 100));
        },
        onReady: () => setReady(true),
        onScrollState: (_p, down, pond) => {
          setIsDown(down);
          setIsPond(pond);
        },
        onTipChange: (msg) => setTip(msg),
        onFocusChange: (player, shown, kept) => {
          setFocusPlayer(player);
          setFocusShown(shown);
          setFocusIsKept(kept);
        },
        onStillnessChange: (sec, best) => {
          setStillSec(sec);
          setLongestStill(best);
        },
        onKeptChange: (ids) => setKeptIds(ids),
        onPortraitReady: (id, url) => {
          setPortraits((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }));
        },
        onForceTimeOfDay: (v) => setTimeOfDay(v),
      });
      sceneRef.current = instance;
      return () => {
        instance.dispose();
        sceneRef.current = null;
      };
    } catch (err) {
      console.error('WebGL init error:', err);
      setWebglFailed(true);
      setReady(true);
    }
  }, []);

  // Sync focus state classes onto <html>
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle('ready', ready);
    el.classList.toggle('down', isDown);
    el.classList.toggle('pond', isPond);
    el.classList.toggle('focus', Boolean(focusPlayer));
    el.classList.toggle('shown', focusShown);
  }, [ready, isDown, isPond, focusPlayer, focusShown]);

  // Focus "Keep it" button when spotlight panel arrives
  useEffect(() => {
    if (focusShown && focusPlayer) {
      keepBtnRef.current?.focus();
    }
  }, [focusShown, focusPlayer]);

  const handleToggleRain = useCallback(() => {
    setRain((prev) => {
      const next = !prev;
      sceneRef.current?.setRain(next);
      return next;
    });
  }, []);

  const handleToggleSound = useCallback(() => {
    setSound((prev) => {
      const next = !prev;
      sceneRef.current?.setSoundEnabled(next);
      return next;
    });
  }, []);

  const handleTimeChange = useCallback((val: number) => {
    setTimeOfDay(val);
    sceneRef.current?.setTimeOfDay(val);
  }, []);

  const handleRefreshStats = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshMessage(null);
    try {
      const res = await fetch('/api/players/refresh', { method: 'POST' });
      const data = (await res.json()) as PlayersApiResponse;
      if (Array.isArray(data.players) && data.players.length > 0) {
        setPlayers(data.players);
        sceneRef.current?.updatePlayersData(data.players);
      }
      if (data.asOfDate) setAsOfDate(data.asOfDate);
      if (data.lastSyncedAt) setLastSyncedAt(data.lastSyncedAt);
      if (Array.isArray(data.sources)) setSources(data.sources);
      setRefreshMessage(data.statusMessage || 'تم تحديث الإحصائيات بنجاح.');
    } catch {
      setRefreshMessage('تعذر الاتصال بالخادم لتحديث الإحصائيات الآن.');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  const handleOpenPlayerFromRoster = useCallback((p: PlayerStat) => {
    sceneRef.current?.openPlayerSpotlight(p);
  }, []);

  const formattedAsOf = asOfDate.split('-').reverse().join('/');
  const hideHud = Boolean(focusPlayer);

  return (
    <div dir="rtl" className="relative w-full bg-[#071C18] text-[#E9E6D4] selection:bg-[#E79DB5] selection:text-[#071C18]">
      {/* Fixed 3D WebGL Canvas Mount */}
      <div
        ref={canvasMountRef}
        className={`fixed inset-0 z-0 transition-opacity duration-[1200ms] ${
          ready ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Graceful WebGL Fallback */}
      {webglFailed && (
        <div className="fixed inset-0 z-0">
          <img
            src="/src/assets/images/webgl_fallback_stadium_1798297784957.jpg"
            alt="بئر أساطير كرة القدم"
            className="w-full h-full object-cover opacity-80"
          />
        </div>
      )}

      {/* Invisible Scroll Track (620vh gives the slow corkscrew descent) */}
      <div id="track" className="relative w-full pointer-events-none" style={{ height: '620vh' }} />

      {/* Initial Loading Screen */}
      {!ready && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#071C18] pointer-events-none">
          <div className="font-ruqaa text-2xl md:text-3xl text-[#E9E6D4] tracking-tight">
            نملأ البركة بالأساطير… {loadPct}%
          </div>
        </div>
      )}

      {/* Semantic HTML Overlay HUD (Zero dark panels or gradient scrims behind text over scene) */}
      <main className="fixed inset-0 z-10 pointer-events-none">
        {/* Wordmark (top right in RTL, fades in once scrolling down) */}
        <div
          className={`fixed transition-opacity duration-500 ui-text-shadow ${
            isDown && !hideHud ? 'opacity-100' : 'opacity-0'
          }`}
          style={{ top: 'var(--pad)', right: 'var(--pad)' }}
        >
          <span className="font-ruqaa font-bold text-xl md:text-2xl leading-none text-[#E9E6D4] whitespace-nowrap">
            أساطير المستطيل
          </span>
        </div>

        {/* Tools Bar (top left in RTL — Rain, Sound, Time Slider, All 40 Players) */}
        <div
          className={`fixed flex items-center gap-3 sm:gap-5 md:gap-6 pointer-events-auto transition-opacity duration-500 ${
            hideHud ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
          style={{ top: 'calc(var(--pad) - 4px)', left: 'var(--pad)' }}
        >
          <button
            type="button"
            onClick={handleToggleRain}
            aria-pressed={rain}
            className={`min-h-[44px] px-1 text-sm md:text-base font-ruqaa font-bold whitespace-nowrap ui-text-shadow transition-colors ${
              rain ? 'text-[#E79DB5]' : 'text-[#E9E6D4] hover:text-white'
            }`}
          >
            مطر
          </button>

          <button
            type="button"
            onClick={handleToggleSound}
            aria-pressed={sound}
            className={`min-h-[44px] px-1 text-sm md:text-base font-ruqaa font-bold whitespace-nowrap ui-text-shadow transition-colors ${
              sound ? 'text-[#E79DB5]' : 'text-[#E9E6D4] hover:text-white'
            }`}
          >
            صوت
          </button>

          <div className="flex items-center gap-2">
            <span className="hidden md:inline-block min-w-[44px] text-left font-ruqaa text-base text-[#E9E6D4] ui-text-shadow whitespace-nowrap">
              {getTimeName(timeOfDay)}
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={timeOfDay}
              onChange={(e) => handleTimeChange(Number(e.target.value))}
              aria-label="الوقت من الصباح إلى الليل"
              className="time-slider"
            />
          </div>

          <button
            type="button"
            onClick={() => setRosterOpen(true)}
            className="min-h-[44px] px-2.5 sm:px-3.5 rounded-lg bg-[#E9E6D4] text-[#071C18] text-xs sm:text-sm font-semibold flex items-center gap-1.5 hover:bg-white transition-colors whitespace-nowrap"
            aria-label="عرض جميع اللاعبين الأربعين وإحصائياتهم المحدثة"
          >
            <Users className="w-4 h-4 shrink-0" />
            <span className="font-ruqaa text-sm sm:text-base">اللاعبون ({players.length})</span>
          </button>
        </div>

        {/* Intro Giant Ruq'ah Title (bottom right in RTL, visible at top of well) */}
        <section
          className={`fixed transition-all duration-700 ease-out ${
            isDown || hideHud
              ? 'opacity-0 -translate-y-6 pointer-events-none'
              : 'opacity-100 translate-y-0'
          }`}
          style={{
            bottom: 'var(--pad)',
            right: 'var(--pad)',
            maxWidth: 'min(760px, calc(100vw - 2 * var(--pad)))',
          }}
        >
          <h1
            className="font-ruqaa font-bold text-[#E9E6D4] ui-text-shadow leading-[0.95] select-none"
            style={{ fontSize: 'clamp(52px, 8.8vw, 132px)' }}
          >
            أساطير المستطيل
          </h1>
          <p className="mt-3 text-xs sm:text-sm md:text-base text-[#E9E6D4]/85 ui-text-shadow">
            مرّر للأسفل لتنزل إلى البركة · ٤٠ لاعباً بلا تكرار · تحديث حتى {formattedAsOf}
          </p>
        </section>

        {/* Bottom Pond HUD (visible once scrolled down to the pond) */}
        <section
          className={`fixed inset-x-0 flex flex-col-reverse md:flex-row md:items-end justify-between gap-4 transition-opacity duration-500 ${
            isPond && !hideHud ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          style={{
            bottom: 'max(var(--pad), env(safe-area-inset-bottom))',
            paddingLeft: 'var(--pad)',
            paddingRight: 'var(--pad)',
          }}
        >
          {/* Right (RTL start): Tip + 9 Flagship Basket Slots */}
          <div className="flex flex-col gap-2.5 pointer-events-auto max-w-full">
            <p
              aria-live="polite"
              className="text-xs sm:text-sm md:text-[15px] text-[#E9E6D4] ui-text-shadow"
            >
              {tip}
            </p>
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1">
              {flagshipPlayers.map((p, idx) => {
                const kept = keptIds.includes(p.id);
                const thumb = portraits[p.id];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => sceneRef.current?.openPlayerSpotlight(p, idx)}
                    aria-label={kept ? `مراجعة: ${p.nameAr}` : `التقاط: ${p.nameAr}`}
                    title={p.nameAr}
                    className={`relative shrink-0 w-[44px] h-[30px] sm:w-[58px] sm:h-[36px] rounded-[3px] border-2 bg-[#071C18]/65 overflow-hidden transition-transform duration-150 hover:-translate-y-1 ${
                      kept ? 'border-[#E9E6D4]' : 'border-[#E9E6D4]/50'
                    }`}
                  >
                    {kept && thumb ? (
                      <img
                        src={thumb}
                        alt={p.nameAr}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover object-top"
                      />
                    ) : kept ? (
                      <span
                        className="block w-full h-full font-ruqaa text-[10px] leading-[32px] text-[#E9E6D4] truncate px-0.5"
                        style={{ backgroundColor: p.secondary }}
                      >
                        {p.jersey}
                      </span>
                    ) : (
                      <span className="block w-full h-full font-mono-stat text-[10px] leading-[26px] sm:leading-[32px] text-[#E9E6D4]/55">
                        {p.rank}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Left (RTL end): Stillness Clock */}
          <div className="hidden sm:flex flex-col items-end md:items-start text-left ui-text-shadow shrink-0">
            <span className="font-ruqaa text-base text-[#E9E6D4]/90">سكون</span>
            <span
              className="font-mono-stat font-medium text-[#E9E6D4] leading-[0.95]"
              style={{ fontSize: 'clamp(36px, 4.8vw, 68px)' }}
            >
              {formatClock(stillSec)}
            </span>
            {longestStill > 0 && (
              <span className="text-xs text-[#E9E6D4]/75 mt-1 font-mono-stat">
                الأطول {formatClock(longestStill)}
              </span>
            )}
          </div>
        </section>

        {/* Spotlight Moment Panel (appears when catching any floating card OR choosing from the 40-player roster) */}
        {focusPlayer && (
          <div
            className="fixed inset-0 z-20 pointer-events-auto"
            onClick={() => sceneRef.current?.closeSpotlight(true)}
          >
            <section
              aria-live="polite"
              onClick={(e) => e.stopPropagation()}
              className={`fixed transition-all duration-500 ease-out ui-text-shadow ${
                focusShown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
              } right-4 left-4 bottom-5 md:right-auto md:left-[var(--pad)] md:bottom-[var(--pad)] md:w-[min(32vw,440px)]`}
            >
              <div className="text-xs font-mono-stat text-[#E9E6D4]/80 mb-1">
                #{focusPlayer.rank} · {focusPlayer.positionAr} · تحديث {focusPlayer.lastUpdated.split('-').reverse().join('/')}
              </div>

              <h2
                className="font-ruqaa font-bold text-[#E9E6D4] leading-[0.95]"
                style={{ fontSize: 'clamp(36px, 4.8vw, 72px)' }}
              >
                {focusPlayer.nameAr}
              </h2>

              <p className="text-base md:text-lg font-ruqaa text-[#E79DB5] mt-2">
                {focusPlayer.clubAr} · {focusPlayer.countryAr}
              </p>

              {/* Clean unboxed stats strip */}
              <div className="grid grid-cols-4 gap-3 my-4 py-3 border-y border-[#E9E6D4]/25">
                <div>
                  <div className="font-mono-stat text-xl md:text-2xl font-semibold text-[#E9E6D4]">
                    {formatNumberAr(focusPlayer.goals)}
                  </div>
                  <div className="text-[11px] text-[#E9E6D4]/75">هدف</div>
                </div>
                <div>
                  <div className="font-mono-stat text-xl md:text-2xl font-semibold text-[#E9E6D4]">
                    {formatNumberAr(focusPlayer.assists)}
                  </div>
                  <div className="text-[11px] text-[#E9E6D4]/75">تمريرة</div>
                </div>
                <div>
                  <div className="font-mono-stat text-xl md:text-2xl font-semibold text-[#E9E6D4]">
                    {formatNumberAr(focusPlayer.matches)}
                  </div>
                  <div className="text-[11px] text-[#E9E6D4]/75">مباراة</div>
                </div>
                <div>
                  <div className="font-mono-stat text-xl md:text-2xl font-semibold text-[#E79DB5]">
                    {formatNumberAr(focusPlayer.trophies)}
                  </div>
                  <div className="text-[11px] text-[#E9E6D4]/75">بطولة</div>
                </div>
              </div>

              <p className="text-sm md:text-[17px] leading-relaxed text-[#E9E6D4]/95">
                {focusPlayer.quoteAr}
              </p>

              <div className="flex items-center gap-5 mt-5">
                <button
                  ref={keepBtnRef}
                  type="button"
                  onClick={() => sceneRef.current?.keepFocusedPlayer()}
                  className="min-h-[46px] px-6 rounded-[4px] bg-[#E9E6D4] text-[#071C18] font-ruqaa font-bold text-lg hover:bg-white transition-colors"
                  style={{ textShadow: 'none' }}
                >
                  {focusIsKept ? 'مُحتفَظ به' : 'احتفظ به'}
                </button>
                <button
                  type="button"
                  onClick={() => sceneRef.current?.closeSpotlight(true)}
                  className="min-h-[46px] font-ruqaa text-lg text-[#E9E6D4] underline underline-offset-4 hover:text-[#E79DB5] transition-colors"
                >
                  أعده للماء
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Full 40-Player Zero-Duplicate Roster & Live Daily Refresh Drawer */}
      <RosterDrawer
        open={rosterOpen}
        onClose={() => setRosterOpen(false)}
        players={players}
        asOfDate={asOfDate}
        lastSyncedAt={lastSyncedAt}
        sources={sources}
        isRefreshing={isRefreshing}
        refreshMessage={refreshMessage}
        portraits={portraits}
        onRefreshStats={() => void handleRefreshStats()}
        onSelectPlayer={handleOpenPlayerFromRoster}
      />
    </div>
  );
}
