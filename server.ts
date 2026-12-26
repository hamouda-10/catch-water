import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { BASELINE_DATE, BASELINE_PLAYERS, type PlayerStat } from './src/data/players.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'live-stats-cache.json');
const IMG_CACHE_DIR = '/tmp/asateer-player-imgs';

try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
} catch {
  // Ignore if filesystem is read-only
}

interface CachePayload {
  players: PlayerStat[];
  asOfDate: string;
  lastSyncedAt: string | null;
  sources: Array<{ url: string; title?: string }>;
}

const playerById = new Map<string, PlayerStat>(BASELINE_PLAYERS.map((p) => [p.id, p]));

// In-memory state initialized from disk cache or baseline
let state: CachePayload = {
  players: BASELINE_PLAYERS.map((p) => ({ ...p })),
  asOfDate: BASELINE_DATE,
  lastSyncedAt: null,
  sources: [],
};

try {
  if (fs.existsSync(CACHE_FILE)) {
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8')) as Partial<CachePayload>;
    if (Array.isArray(raw.players) && raw.players.length > 0) {
      const overrides = new Map<string, Partial<PlayerStat>>();
      for (const item of raw.players) {
        if (item && typeof item.id === 'string') {
          overrides.set(item.id, item);
        }
      }
      state = {
        players: BASELINE_PLAYERS.map((base) => {
          const ov = overrides.get(base.id);
          if (!ov) return { ...base };
          return {
            ...base,
            goals: typeof ov.goals === 'number' && ov.goals >= base.goals ? Math.round(ov.goals) : base.goals,
            assists: typeof ov.assists === 'number' && ov.assists >= base.assists ? Math.round(ov.assists) : base.assists,
            matches: typeof ov.matches === 'number' && ov.matches >= base.matches ? Math.round(ov.matches) : base.matches,
            trophies: typeof ov.trophies === 'number' && ov.trophies >= base.trophies ? Math.round(ov.trophies) : base.trophies,
            clubAr: typeof ov.clubAr === 'string' && ov.clubAr.trim() ? ov.clubAr.trim() : base.clubAr,
            lastUpdated: typeof ov.lastUpdated === 'string' ? ov.lastUpdated : base.lastUpdated,
          };
        }),
        asOfDate: typeof raw.asOfDate === 'string' ? raw.asOfDate : BASELINE_DATE,
        lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
        sources: Array.isArray(raw.sources) ? raw.sources : [],
      };
    }
  }
} catch {
  // Fallback to baseline
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function saveCache() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {
    // Non-fatal
  }
}

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

let activeRefreshPromise: Promise<{ updated: boolean; message: string }> | null = null;

async function refreshLiveStats(force = false): Promise<{ updated: boolean; message: string }> {
  const today = getTodayIsoDate();

  if (!force && state.lastSyncedAt && state.lastSyncedAt.slice(0, 10) === today) {
    return { updated: false, message: 'الإحصائيات محدّثة بالفعل لليوم.' };
  }

  if (!ai) {
    return {
      updated: false,
      message: 'مفتاح التحديث المباشر غير متوفر حالياً؛ تُعرض إحصائيات 23/12/2026 المعتمدة.',
    };
  }

  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const activePlayers = state.players.filter((p) => p.era === 'حالي');
      const compactList = activePlayers
        .map((p) => `${p.id} | ${p.nameEn} | goals:${p.goals} | assists:${p.assists} | matches:${p.matches}`)
        .join('\n');

      const prompt = `Search the web for the very latest official senior career totals (club + country combined) as of ${today} for these active football players. Only return players whose official verified total goals, assists, or matches changed/increased above the baseline shown below. Return strictly valid JSON with shape:
{"updates":[{"id":"player-id","goals":993,"assists":294,"matches":1353,"trophies":36,"clubAr":"النصر السعودي"}]}

Players:
${compactList}`;

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a careful football statistics verifier. Use Google Search to check latest official senior career goals, assists, and appearances. Output only a raw JSON object inside your final answer with no markdown fences and no hallucinated increases—only include verified updates.',
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const sources: Array<{ url: string; title?: string }> = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  if (!sources.some((s) => s.url === ann.url)) {
                    sources.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }

      const rawText = (interaction.output_text ?? '').trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      let appliedCount = 0;

      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          updates?: Array<{
            id?: string;
            goals?: number;
            assists?: number;
            matches?: number;
            trophies?: number;
            clubAr?: string;
          }>;
        };

        if (Array.isArray(parsed.updates)) {
          const updateMap = new Map(
            parsed.updates.filter((u) => u && typeof u.id === 'string').map((u) => [u.id!, u]),
          );

          state.players = state.players.map((p) => {
            const u = updateMap.get(p.id);
            if (!u || p.era !== 'حالي') return p;
            let changed = false;
            let goals = p.goals;
            let assists = p.assists;
            let matches = p.matches;
            let trophies = p.trophies;
            let clubAr = p.clubAr;

            if (typeof u.goals === 'number' && Number.isFinite(u.goals) && u.goals >= p.goals && u.goals <= p.goals + 60) {
              if (Math.round(u.goals) !== goals) {
                goals = Math.round(u.goals);
                changed = true;
              }
            }
            if (typeof u.assists === 'number' && Number.isFinite(u.assists) && u.assists >= p.assists && u.assists <= p.assists + 40) {
              if (Math.round(u.assists) !== assists) {
                assists = Math.round(u.assists);
                changed = true;
              }
            }
            if (typeof u.matches === 'number' && Number.isFinite(u.matches) && u.matches >= p.matches && u.matches <= p.matches + 40) {
              if (Math.round(u.matches) !== matches) {
                matches = Math.round(u.matches);
                changed = true;
              }
            }
            if (typeof u.trophies === 'number' && Number.isFinite(u.trophies) && u.trophies >= p.trophies && u.trophies <= p.trophies + 6) {
              if (Math.round(u.trophies) !== trophies) {
                trophies = Math.round(u.trophies);
                changed = true;
              }
            }
            if (typeof u.clubAr === 'string' && u.clubAr.trim().length >= 2 && u.clubAr.trim().length <= 40) {
              if (u.clubAr.trim() !== clubAr) {
                clubAr = u.clubAr.trim();
                changed = true;
              }
            }

            if (changed) {
              appliedCount += 1;
              return { ...p, goals, assists, matches, trophies, clubAr, lastUpdated: today };
            }
            return p;
          });
        }
      }

      state.asOfDate = today;
      state.lastSyncedAt = new Date().toISOString();
      if (sources.length > 0) {
        state.sources = sources.slice(0, 8);
      }
      saveCache();

      return {
        updated: true,
        message:
          appliedCount > 0
            ? `تم تحديث إحصائيات ${appliedCount} لاعبين بنجاح ليوم ${today}.`
            : `تم التحقق من أحدث الأرقام اليومية (${today}) وجميع الإحصائيات محدّثة.`,
      };
    } catch (err) {
      console.error('[stats-refresh] error:', err);
      const errMsg = err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التحديث';
      return { updated: false, message: `تعذر التحديث التلقائي الآن: ${errMsg}` };
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

// Schedule automatic daily check every 6 hours (runs actual refresh once per calendar day)
setInterval(() => {
  void refreshLiveStats(false);
}, 6 * 60 * 60 * 1000);

// Same-origin Wikipedia Portrait Image Proxy (strictly allowlisted by player ID)
interface CachedImage {
  data: Buffer;
  contentType: string;
}
const imageMemoryCache = new Map<string, CachedImage>();
const inFlightImages = new Map<string, Promise<CachedImage | null>>();
const MAX_MEM_CACHE = 48;

async function fetchPlayerPortrait(id: string): Promise<CachedImage | null> {
  const player = playerById.get(id);
  if (!player) return null;

  const mem = imageMemoryCache.get(id);
  if (mem) return mem;

  const safeFile = path.join(IMG_CACHE_DIR, `${id.replace(/[^a-z0-9-]/g, '')}.bin`);
  const metaFile = path.join(IMG_CACHE_DIR, `${id.replace(/[^a-z0-9-]/g, '')}.type`);
  try {
    if (fs.existsSync(safeFile) && fs.existsSync(metaFile)) {
      const data = fs.readFileSync(safeFile);
      const contentType = fs.readFileSync(metaFile, 'utf-8').trim() || 'image/jpeg';
      if (data.length > 500) {
        const entry = { data, contentType };
        imageMemoryCache.set(id, entry);
        return entry;
      }
    }
  } catch {
    // Ignore disk cache miss
  }

  const existing = inFlightImages.get(id);
  if (existing) return existing;

  const promise = (async (): Promise<CachedImage | null> => {
    try {
      const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(player.wikiTitle)}`;
      const metaResp = await fetch(summaryUrl, {
        headers: {
          'User-Agent': 'AsateerFootballWell/1.0 (interactive educational sports gallery)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!metaResp.ok) return null;
      const summary = (await metaResp.json()) as {
        thumbnail?: { source?: string };
        originalimage?: { source?: string };
      };
      const imageUrl = summary.thumbnail?.source || summary.originalimage?.source;
      if (!imageUrl) return null;

      const parsedUrl = new URL(imageUrl);
      const allowedHosts = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
      if (!allowedHosts.has(parsedUrl.hostname) || parsedUrl.protocol !== 'https:') {
        return null;
      }

      const imgResp = await fetch(parsedUrl.toString(), {
        headers: {
          'User-Agent': 'AsateerFootballWell/1.0 (interactive educational sports gallery)',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!imgResp.ok) return null;

      const contentType = imgResp.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) return null;

      const arrayBuf = await imgResp.arrayBuffer();
      const data = Buffer.from(arrayBuf);
      if (data.length < 500 || data.length > 4 * 1024 * 1024) return null;

      if (imageMemoryCache.size >= MAX_MEM_CACHE) {
        const firstKey = imageMemoryCache.keys().next().value;
        if (firstKey) imageMemoryCache.delete(firstKey);
      }
      const entry = { data, contentType };
      imageMemoryCache.set(id, entry);

      try {
        fs.writeFileSync(safeFile, data);
        fs.writeFileSync(metaFile, contentType, 'utf-8');
      } catch {
        // Ignore disk cache write error
      }

      return entry;
    } catch {
      return null;
    } finally {
      inFlightImages.delete(id);
    }
  })();

  inFlightImages.set(id, promise);
  return promise;
}

const app = express();
app.use(express.json({ limit: '100kb' }));

// API: Get all 40 unique players + metadata
app.get('/api/players', async (_req, res) => {
  // Trigger background daily check non-blockingly so first page load stays instant
  const today = getTodayIsoDate();
  if (ai && (!state.lastSyncedAt || state.lastSyncedAt.slice(0, 10) !== today)) {
    void refreshLiveStats(false);
  }
  res.json({
    players: state.players,
    asOfDate: state.asOfDate,
    lastSyncedAt: state.lastSyncedAt,
    autoRefreshEnabled: Boolean(ai),
    sources: state.sources,
  });
});

// API: Manual live refresh triggered by user button
app.post('/api/players/refresh', async (_req, res) => {
  const result = await refreshLiveStats(true);
  res.status(result.updated ? 200 : ai ? 502 : 200).json({
    players: state.players,
    asOfDate: state.asOfDate,
    lastSyncedAt: state.lastSyncedAt,
    autoRefreshEnabled: Boolean(ai),
    sources: state.sources,
    statusMessage: result.message,
  });
});

// Same-origin proxied portrait image endpoint (zero CORS errors in WebGL!)
app.get('/api/img/:id', async (req, res) => {
  const id = String(req.params.id || '').toLowerCase().trim();
  if (!playerById.has(id)) {
    res.status(404).end();
    return;
  }
  const img = await fetchPlayerPortrait(id);
  if (!img) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', img.contentType);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.send(img.data);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Asateer server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
