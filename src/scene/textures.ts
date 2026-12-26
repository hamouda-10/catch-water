import * as THREE from 'three';
import type { PlayerStat } from '../data/players';

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 5;
export const ATLAS_CELL_W = 480;
export const ATLAS_CELL_H = 270;

export function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

// Cover-crop an image into a target rectangle, biased slightly toward the top (faces!)
function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  biasY = 0.2,
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const ir = iw / ih;
  const dr = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;
  if (ir > dr) {
    sw = ih * dr;
    sx = (iw - sw) * 0.5;
  } else {
    sh = iw / dr;
    sy = Math.max(0, (ih - sh) * biasY);
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

// Draw a museum-grade Arabic Ruq'ah football legend card (with optional real portrait image)
export function renderPlayerCardToContext(
  ctx: CanvasRenderingContext2D,
  player: PlayerStat,
  x: number,
  y: number,
  w: number,
  h: number,
  img: HTMLImageElement | null,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Deep club-inspired gradient background
  const bg = ctx.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, '#071C18');
  bg.addColorStop(0.55, player.secondary);
  bg.addColorStop(1, '#04120F');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Subtle diagonal sheen
  const glow = ctx.createRadialGradient(x + w * 0.72, y + h * 0.3, w * 0.04, x + w * 0.72, y + h * 0.3, w * 0.55);
  glow.addColorStop(0, player.accent + '55');
  glow.addColorStop(1, 'rgba(7,28,24,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // Subtle architectural pitch arcs
  ctx.strokeStyle = 'rgba(233,230,212,0.09)';
  ctx.lineWidth = Math.max(1, w * 0.0025);
  ctx.beginPath();
  ctx.arc(x + w * 0.12, y + h * 0.5, h * 0.42, 0, Math.PI * 2);
  ctx.stroke();

  if (img) {
    // Draw portrait across the full card with a rich right-side reading fade for Arabic RTL text
    drawCoverImage(ctx, img, x, y, w, h, 0.16);
    const fade = ctx.createLinearGradient(x, y + h * 0.9, x, y);
    fade.addColorStop(0, 'rgba(4, 15, 13, 0.94)');
    fade.addColorStop(0.45, 'rgba(4, 15, 13, 0.45)');
    fade.addColorStop(1, 'rgba(4, 15, 13, 0.16)');
    ctx.fillStyle = fade;
    ctx.fillRect(x, y, w, h);

    // Subtle right-side vignette for crisp Arabic typography
    const rfade = ctx.createLinearGradient(x + w, y, x + w * 0.45, y);
    rfade.addColorStop(0, 'rgba(4, 15, 13, 0.62)');
    rfade.addColorStop(1, 'rgba(4, 15, 13, 0)');
    ctx.fillStyle = rfade;
    ctx.fillRect(x, y, w, h);
  } else {
    // Stylized jersey number emblem while real portrait streams in
    ctx.save();
    ctx.fillStyle = player.accent + '28';
    ctx.font = `700 ${Math.round(h * 0.72)}px "Cairo", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(player.jersey), x + w * 0.05, y + h * 0.52);
    ctx.restore();

    // Subtle golden silhouette crest on the left
    const cx = x + w * 0.24;
    const cy = y + h * 0.46;
    ctx.strokeStyle = player.accent + '66';
    ctx.lineWidth = Math.max(1.5, w * 0.004);
    ctx.beginPath();
    ctx.arc(cx, cy - h * 0.12, h * 0.11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + h * 0.22, h * 0.24, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  }

  // Hairline museum gold border
  const inset = Math.round(w * 0.025);
  ctx.strokeStyle = 'rgba(233, 230, 212, 0.34)';
  ctx.lineWidth = Math.max(1, w * 0.0028);
  ctx.strokeRect(x + inset, y + inset, w - inset * 2, h - inset * 2);

  // Rank numeral top-left
  ctx.fillStyle = player.accent;
  ctx.font = `600 ${Math.round(h * 0.085)}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`#${player.rank}`, x + inset * 1.8, y + inset * 1.5);

  // Era / club marker top-right
  ctx.direction = 'rtl';
  ctx.fillStyle = 'rgba(233, 230, 212, 0.9)';
  ctx.font = `600 ${Math.round(h * 0.068)}px "Cairo", sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`${player.clubAr}`, x + w - inset * 1.8, y + inset * 1.5);

  // Bottom Arabic Ruq'ah Player Name
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = Math.max(4, h * 0.04);
  ctx.fillStyle = '#E9E6D4';
  ctx.font = `700 ${Math.round(h * 0.155)}px "Aref Ruqaa", serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(player.nameAr, x + w - inset * 1.8, y + h - inset * 3.15);

  // Bottom stats line (Goals · Matches)
  ctx.shadowBlur = Math.max(2, h * 0.02);
  ctx.fillStyle = '#E79DB5';
  ctx.font = `600 ${Math.round(h * 0.072)}px "Cairo", sans-serif`;
  ctx.fillText(`${player.goals} هدف  ·  ${player.assists} تمريرة`, x + w - inset * 1.8, y + h - inset * 1.35);

  ctx.restore();
}

export function buildKoiTextures(maxAniso: number): THREE.CanvasTexture[] {
  const palettes = [
    { body: '#F4F1EA', spots: ['#E85322', '#D13A16'], fin: 'rgba(255,250,242,0.55)' }, // Kohaku
    { body: '#E8A838', spots: ['#F7CA54', '#C67E15'], fin: 'rgba(255,232,165,0.55)' }, // Yamabuki Gold
    { body: '#F2EEE6', spots: ['#D93B1E', '#1F2124', '#C92F14'], fin: 'rgba(248,242,232,0.52)' }, // Sanke
    { body: '#ECEEF2', spots: ['#D6DCE5'], fin: 'rgba(255,255,255,0.5)' }, // Platinum White
    { body: '#24262B', spots: ['#E8602C', '#D94A1E'], fin: 'rgba(232,96,44,0.42)' }, // Black & Orange
    { body: '#E85A24', spots: ['#F7883E', '#C23D12'], fin: 'rgba(255,190,145,0.52)' }, // Solid Orange
  ];

  return palettes.map((pal, idx) => {
    const [c, ctx] = createCanvas(512, 256);
    const cy = 128;

    // Pectoral fins (soft translucent fans)
    const drawFin = (fx: number, fy: number, rx: number, ry: number, rot: number) => {
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(rot);
      const fg = ctx.createRadialGradient(0, 0, 4, 0, 0, rx);
      fg.addColorStop(0, pal.fin);
      fg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawFin(315, cy - 48, 52, 28, -0.7);
    drawFin(315, cy + 48, 52, 28, 0.7);
    drawFin(205, cy - 30, 32, 16, -0.8);
    drawFin(205, cy + 30, 32, 16, 0.8);

    // Flowing forked tail fin (left end = tail, right end = head)
    ctx.save();
    const tg = ctx.createLinearGradient(125, cy, 20, cy);
    tg.addColorStop(0, pal.body);
    tg.addColorStop(0.5, pal.fin);
    tg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(132, cy - 10);
    ctx.quadraticCurveTo(75, cy - 58, 22, cy - 48);
    ctx.quadraticCurveTo(60, cy, 22, cy + 48);
    ctx.quadraticCurveTo(75, cy + 58, 132, cy + 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Streamlined koi body facing right
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(465, cy);
    ctx.bezierCurveTo(458, cy - 38, 390, cy - 54, 310, cy - 44);
    ctx.bezierCurveTo(225, cy - 34, 155, cy - 14, 118, cy - 8);
    ctx.lineTo(118, cy + 8);
    ctx.bezierCurveTo(155, cy + 14, 225, cy + 34, 310, cy + 44);
    ctx.bezierCurveTo(390, cy + 54, 458, cy + 38, 465, cy);
    ctx.closePath();
    ctx.fillStyle = pal.body;
    ctx.fill();

    // Clip markings inside body
    ctx.clip();
    const spots = [
      { x: 405, y: cy - 6 + ((idx * 17) % 14) - 7, rx: 40, ry: 30 },
      { x: 315, y: cy + 8 - ((idx * 13) % 18), rx: 48, ry: 28 },
      { x: 225, y: cy - 4 + ((idx * 23) % 16) - 8, rx: 34, ry: 22 },
      { x: 158, y: cy + 2, rx: 24, ry: 14 },
    ];
    spots.forEach((s, si) => {
      const col = pal.spots[si % pal.spots.length];
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, s.rx, s.ry, (si - 1.5) * 0.25, 0, Math.PI * 2);
      ctx.fill();
    });

    // Subtle dorsal spine shadow & highlight
    const dg = ctx.createLinearGradient(0, cy - 48, 0, cy + 48);
    dg.addColorStop(0, 'rgba(0,0,0,0.22)');
    dg.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    dg.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = dg;
    ctx.fillRect(100, cy - 60, 380, 120);
    ctx.restore();

    // Eyes and tiny barbels
    ctx.fillStyle = '#0B0E11';
    ctx.beginPath();
    ctx.arc(432, cy - 22, 5, 0, Math.PI * 2);
    ctx.arc(432, cy + 22, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = pal.body;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(458, cy - 12);
    ctx.quadraticCurveTo(476, cy - 24, 486, cy - 30);
    ctx.moveTo(458, cy + 12);
    ctx.quadraticCurveTo(476, cy + 24, 486, cy + 30);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    return tex;
  });
}

export function buildLilyTextures(maxAniso: number): THREE.CanvasTexture[] {
  const results: THREE.CanvasTexture[] = [];

  // 3 notched jade lily pads
  const padColors = [
    ['#366A46', '#1A3E27'],
    ['#42774A', '#1E462C'],
    ['#2D5E44', '#163524'],
  ];
  padColors.forEach(([c1, c2], idx) => {
    const [c, ctx] = createCanvas(384, 384);
    const cx = 192;
    const cy = 192;
    const r = 160;
    const notchAngle = idx * 0.9 + 0.35;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, notchAngle + 0.22, notchAngle + Math.PI * 2 - 0.22);
    ctx.closePath();
    const g = ctx.createRadialGradient(cx - 24, cy - 24, 10, cx, cy, r);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle veins
    ctx.strokeStyle = 'rgba(210, 235, 195, 0.16)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const a = notchAngle + 0.35 + (i / 16) * (Math.PI * 2 - 0.7);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(15, 38, 22, 0.42)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    results.push(tex);
  });

  // 3 blooming lotus flowers
  const flowerPalettes = [
    ['#F4B8CC', '#DC7A9E', '#F0C24B'],
    ['#F7F3EA', '#E3DAD0', '#E8B338'],
    ['#F2A8B8', '#C86485', '#F4C95D'],
  ];
  flowerPalettes.forEach(([outer, inner, center]) => {
    const [c, ctx] = createCanvas(384, 384);
    const cx = 192;
    const cy = 192;

    const drawRing = (count: number, len: number, wid: number, color: string, offset: number) => {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + offset;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        const pg = ctx.createLinearGradient(0, 0, len, 0);
        pg.addColorStop(0, inner);
        pg.addColorStop(0.65, color);
        pg.addColorStop(1, '#FFFDF9');
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(len * 0.55, -wid, len, 0);
        ctx.quadraticCurveTo(len * 0.55, wid, 0, 0);
        ctx.fill();
        ctx.restore();
      }
    };

    drawRing(12, 130, 36, outer, 0);
    drawRing(10, 98, 28, inner, 0.31);
    drawRing(8, 66, 20, '#FBE6EE', 0.12);

    ctx.fillStyle = center;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    results.push(tex);
  });

  return results;
}

export function buildJettyTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(1024, 384);
  const py = 104;
  const ph = 176;

  // Main wooden support beams
  ctx.fillStyle = '#2B1F16';
  ctx.fillRect(0, py + 12, 875, 16);
  ctx.fillRect(0, py + ph - 28, 875, 16);

  // Horizontal weathered planks
  const plankCount = 24;
  const pw = 880 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const shade = 62 + ((i * 19) % 24);
    ctx.fillStyle = `rgb(${shade + 22}, ${shade + 2}, ${shade - 18})`;
    ctx.fillRect(i * pw + 1.5, py, pw - 3, ph);
    // Subtle wood grain line
    ctx.fillStyle = 'rgba(20,12,6,0.28)';
    ctx.fillRect(i * pw + pw * 0.48, py, 1.5, ph);
    // Nails
    ctx.fillStyle = '#1B140E';
    ctx.beginPath();
    ctx.arc(i * pw + pw * 0.5, py + 20, 2.2, 0, Math.PI * 2);
    ctx.arc(i * pw + pw * 0.5, py + ph - 20, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wicker tackle basket beside the figure
  ctx.save();
  ctx.fillStyle = '#9D7B4A';
  ctx.strokeStyle = '#523C1E';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(760, 128, 28, 24, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Folded cloth
  ctx.save();
  ctx.fillStyle = '#CBD1CE';
  ctx.strokeStyle = '#5E6864';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(722, 224, 52, 34, 6);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Seated figure in conical straw hat at right end
  ctx.save();
  const hx = 842;
  const hy = 192;
  // Soft shadow on planks
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(hx - 6, hy + 8, 66, 62, 0, 0, Math.PI * 2);
  ctx.fill();

  // Shoulders / kimono coat
  ctx.fillStyle = '#1D3338';
  ctx.beginPath();
  ctx.ellipse(hx - 14, hy, 44, 56, 0, 0, Math.PI * 2);
  ctx.fill();

  // Conical woven straw hat
  const hg = ctx.createRadialGradient(hx - 6, hy - 8, 4, hx, hy, 58);
  hg.addColorStop(0, '#E3C98D');
  hg.addColorStop(0.65, '#B79355');
  hg.addColorStop(1, '#785B2C');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(hx, hy, 58, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(70, 50, 20, 0.35)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + Math.cos(a) * 57, hy + Math.sin(a) * 57);
    ctx.stroke();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export function buildDotShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export interface PlayerTextureManager {
  atlasCanvas: HTMLCanvasElement;
  atlasCtx: CanvasRenderingContext2D;
  atlasTexture: THREE.CanvasTexture;
  getPlayerTexture: (player: PlayerStat) => THREE.CanvasTexture;
  updatePlayers: (players: PlayerStat[]) => void;
  startLoadingPortraits: (
    players: PlayerStat[],
    onProgress: (loaded: number, total: number) => void,
    onPortraitReady?: (id: string, dataUrl: string) => void,
  ) => void;
  dispose: () => void;
}

export function createPlayerTextureManager(
  initialPlayers: PlayerStat[],
  maxAniso: number,
): PlayerTextureManager {
  const [atlasCanvas, atlasCtx] = createCanvas(ATLAS_COLS * ATLAS_CELL_W, ATLAS_ROWS * ATLAS_CELL_H);
  atlasCtx.fillStyle = '#071C18';
  atlasCtx.fillRect(0, 0, atlasCanvas.width, atlasCanvas.height);

  const loadedImages = new Map<string, HTMLImageElement>();
  const cardCanvases = new Map<string, { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture }>();
  let currentPlayers = initialPlayers;

  const paintAtlasCell = (index: number, player: PlayerStat) => {
    const col = index % ATLAS_COLS;
    const row = Math.floor(index / ATLAS_COLS);
    renderPlayerCardToContext(
      atlasCtx,
      player,
      col * ATLAS_CELL_W,
      row * ATLAS_CELL_H,
      ATLAS_CELL_W,
      ATLAS_CELL_H,
      loadedImages.get(player.id) || null,
    );
  };

  // Paint all 40 unique players immediately with styled Arabic Ruq'ah cards!
  currentPlayers.slice(0, ATLAS_COLS * ATLAS_ROWS).forEach((p, idx) => {
    paintAtlasCell(idx, p);
  });

  const atlasTexture = new THREE.CanvasTexture(atlasCanvas);
  atlasTexture.colorSpace = THREE.SRGBColorSpace;
  atlasTexture.anisotropy = Math.min(8, maxAniso);
  atlasTexture.needsUpdate = true;

  const getPlayerTexture = (player: PlayerStat): THREE.CanvasTexture => {
    const existing = cardCanvases.get(player.id);
    if (existing) return existing.texture;
    const [c, ctx] = createCanvas(960, 540);
    renderPlayerCardToContext(ctx, player, 0, 0, 960, 540, loadedImages.get(player.id) || null);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    cardCanvases.set(player.id, { canvas: c, ctx, texture: tex });
    return tex;
  };

  const updatePlayers = (players: PlayerStat[]) => {
    currentPlayers = players;
    players.slice(0, ATLAS_COLS * ATLAS_ROWS).forEach((p, idx) => {
      paintAtlasCell(idx, p);
      const individual = cardCanvases.get(p.id);
      if (individual) {
        renderPlayerCardToContext(individual.ctx, p, 0, 0, 960, 540, loadedImages.get(p.id) || null);
        individual.texture.needsUpdate = true;
      }
    });
    atlasTexture.needsUpdate = true;
  };

  let aborted = false;

  const startLoadingPortraits = (
    players: PlayerStat[],
    onProgress: (loaded: number, total: number) => void,
    onPortraitReady?: (id: string, dataUrl: string) => void,
  ) => {
    const total = players.length;
    let done = 0;
    const batchSize = 5;

    const loadOne = (player: PlayerStat, idx: number): Promise<void> =>
      new Promise((resolve) => {
        if (aborted) return resolve();
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (aborted) return resolve();
          loadedImages.set(player.id, img);
          const fresh = currentPlayers.find((p) => p.id === player.id) || player;
          if (idx < ATLAS_COLS * ATLAS_ROWS) {
            paintAtlasCell(idx, fresh);
            atlasTexture.needsUpdate = true;
          }
          const ind = cardCanvases.get(player.id);
          if (ind) {
            renderPlayerCardToContext(ind.ctx, fresh, 0, 0, 960, 540, img);
            ind.texture.needsUpdate = true;
          }
          if (onPortraitReady) {
            onPortraitReady(player.id, `/api/img/${player.id}`);
          }
          done += 1;
          onProgress(done, total);
          resolve();
        };
        img.onerror = () => {
          done += 1;
          onProgress(done, total);
          resolve();
        };
        img.src = `/api/img/${player.id}`;
      });

    // Wait briefly for Aref Ruqaa font to be ready so canvas text uses authentic Ruq'ah calligraphy
    const run = async () => {
      try {
        await document.fonts.ready;
        // Re-render all cards once Aref Ruqaa webfont is loaded!
        updatePlayers(currentPlayers);
      } catch {
        // Continue with fallback font
      }

      for (let i = 0; i < players.length; i += batchSize) {
        if (aborted) break;
        const slice = players.slice(i, i + batchSize);
        await Promise.all(slice.map((p, offset) => loadOne(p, i + offset)));
      }
    };

    void run();
  };

  const dispose = () => {
    aborted = true;
    atlasTexture.dispose();
    cardCanvases.forEach((entry) => entry.texture.dispose());
    cardCanvases.clear();
  };

  return {
    atlasCanvas,
    atlasCtx,
    atlasTexture,
    getPlayerTexture,
    updatePlayers,
    startLoadingPortraits,
    dispose,
  };
}
