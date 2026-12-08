/**
 * One shared animation loop for the mode selector's live-game visuals: the real starfield, the TAP TO PLAY look on the
 * Play button, the chip-glyph "LEVEL N" with sparkles, and (selector polish, owner picks 2026-12-08) the title, the mode
 * names and Back drawn as rainbow chip-glyph words (Back as BACK inside a thin rainbow border; a locked mode's name flat
 * and dim). It paints on sibling canvases and never rewrites the rail's own DOM, so the rail's `apply()` text rewrites
 * keep working: the Play button, Back, the title and the names keep their text (made transparent) for accessibility,
 * click and disabled; chips keep their text too.
 *
 * Reduced motion follows the layer's `is-reduced-motion` class: static attention (no glow, sweep or breath), no
 * sparkles, no star drift or twinkle; the rainbow hue clock keeps running, as in the live menu.
 *
 * `stop()` ends the loop and removes every listener and observer; the mount calls it when the layer closes.
 */
import { boardMaterial } from '../../render/boardTileStyle';
import { mixLegacyIridescentColor } from '../../legacy-runtime/legacyIridescentMaterial';
import { isLegacyGlyphWordRenderable, resolveLegacyGlyphWordLayout } from '../../legacy-runtime/legacyMenuTitle';
import {
  MENU_PLAY_LABEL_STATIC_ATTENTION,
  resolveMenuPlayLabelAttention,
  resolveMenuPlayLabelGlowRect,
  resolveMenuPlayLabelSweepMix
} from '../../render/menuPlayLabelAttention';
import { resolveRainbowUiColor } from '../../render/rainbowUiPalette';
import {
  buildGlyphWord,
  getPlayGlowCanvas,
  packedToCss,
  paintAmbientSparkles,
  paintGlyphWord,
  roundedRect,
  type GlyphWordPaint
} from './modeSelectGlyphCanvas';
import type { ModeSelectStarfield } from './modeSelectStarfield';

const RING_SPIN_PERIOD_MS = 5200;
/** Room around the Play button for its glow; clamped per side to the layer so the layer never becomes scrollable. */
const PLAY_PAD = 30;
const BORDER_STOPS = 28;
const CHIP_CELL = 2;
const CHIP_PAD_X = 26;
const CHIP_PAD_Y = 20;
const WORD_CACHE_LIMIT = 48;
/** Glyph cell (CSS px) of a mode name and of BACK; the title picks 2..4 px to fit the layer. */
const NAME_CELL = 3;
const BACK_CELL = 2;
const TITLE_MAX_WIDTH = 340;
const LABEL_PAD = 16;
const BACK_BORDER_WIDTH = 1.5;
const BACK_BORDER_STOPS = 16;

interface ChipFx {
  readonly canvas: HTMLCanvasElement;
  readonly word: string;
  paint: GlyphWordPaint | null;
  key: string;
}

/** A DOM label (title, mode name or Back) whose visible word is drawn on a canvas inside it. */
interface LabelFx {
  readonly canvas: HTMLCanvasElement;
  readonly host: HTMLElement;
  readonly kind: 'title' | 'name' | 'back';
  readonly locked: boolean;
  readonly word: string;
  paint: GlyphWordPaint | null;
  key: string;
}

export interface ModeSelectFxHandle {
  readonly stop: () => void;
}

const setCanvasSize = (canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number): boolean => {
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  // base.css forces `canvas { width: 100% !important; height: 100% !important }`, so the size has to be an inline
  // !important too.
  canvas.style.setProperty('width', `${cssW}px`, 'important');
  canvas.style.setProperty('height', `${cssH}px`, 'important');
  return true;
};

export const startModeSelectFx = (layer: HTMLElement, starfield: ModeSelectStarfield | null): ModeSelectFxHandle => {
  const doc = layer.ownerDocument;
  const view = doc.defaultView ?? window;
  const play = layer.querySelector<HTMLButtonElement>('.mms-play');
  const chipsHost = layer.querySelector<HTMLElement>('.mms-chips');
  let stopped = false;

  let playCanvas: HTMLCanvasElement | null = null;
  let playCtx: CanvasRenderingContext2D | null = null;
  if (play) {
    playCanvas = doc.createElement('canvas');
    playCanvas.className = 'mms-play-fx';
    playCanvas.setAttribute('aria-hidden', 'true');
    playCtx = playCanvas.getContext('2d');
    if (playCtx) {
      layer.append(playCanvas);
      play.classList.add('mms-play--fx');
    } else {
      playCanvas = null;
    }
  }

  const chips = new Map<HTMLElement, ChipFx>();
  const syncChips = (): void => {
    if (!chipsHost) return;
    for (const chip of [...chips.keys()]) {
      if (!chip.isConnected) chips.delete(chip);
    }
    for (const chip of chipsHost.querySelectorAll<HTMLElement>('.mms-chip')) {
      if (chips.has(chip)) continue;
      const word = (chip.textContent ?? '').trim().toUpperCase();
      if (!word || !isLegacyGlyphWordRenderable(word)) continue;
      const canvas = doc.createElement('canvas');
      canvas.className = 'mms-chip-fx';
      canvas.setAttribute('aria-hidden', 'true');
      if (!canvas.getContext('2d')) continue;
      chip.append(canvas);
      chip.classList.add('mms-chip--fx');
      chips.set(chip, { canvas, key: '', paint: null, word });
    }
  };
  syncChips();
  // The rail rewrites the chips with replaceChildren on every centred-mode change; each new chip gets its canvas.
  const chipObserver = chipsHost && typeof MutationObserver !== 'undefined' ? new MutationObserver(syncChips) : null;
  if (chipsHost) chipObserver?.observe(chipsHost, { childList: true });

  // The title, the mode names and Back: a chip-glyph word on a canvas inside the element; the element's own text stays
  // (transparent) as the accessible name. Text with no glyph keeps its plain DOM look.
  const labels: LabelFx[] = [];
  const addLabel = (host: HTMLElement | null, kind: LabelFx['kind']): void => {
    if (!host) return;
    // Back says BACK in glyphs (the button's own text, "Back to menu", stays its accessible name).
    const word = kind === 'back' ? 'BACK' : (host.textContent ?? '').trim().toUpperCase();
    if (!word || !isLegacyGlyphWordRenderable(word)) return;
    const canvas = doc.createElement('canvas');
    canvas.className = 'mms-label-fx';
    canvas.setAttribute('aria-hidden', 'true');
    if (!canvas.getContext('2d')) return;
    host.append(canvas);
    host.classList.add('mms-fxlabel');
    const item = kind === 'name' ? host.closest<HTMLElement>('.mms-item') : null;
    labels.push({ canvas, host, key: '', kind, locked: item?.classList.contains('is-locked') === true, paint: null, word });
  };
  addLabel(layer.querySelector<HTMLElement>('.mms-kicker'), 'title');
  for (const name of layer.querySelectorAll<HTMLElement>('.mms-name')) addLabel(name, 'name');
  addLabel(layer.querySelector<HTMLElement>('.mms-back'), 'back');

  const wordCache = new Map<string, GlyphWordPaint>();
  const cachedWord = (word: string, cx: number, cy: number, cell: number, dpr: number): GlyphWordPaint => {
    const key = `${word}|${cx}|${cy}|${cell}|${dpr}`;
    let built = wordCache.get(key);
    if (!built) {
      if (wordCache.size > WORD_CACHE_LIMIT) wordCache.clear();
      built = buildGlyphWord(word, cx, cy, cell, dpr);
      wordCache.set(key, built);
    }
    return built;
  };

  const drawPlay = (now: number, reduced: boolean, dpr: number): void => {
    if (!play || !playCanvas || !playCtx) return;
    const rect = play.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    const host = layer.getBoundingClientRect();
    // Pad for the glow on every side, but never past the layer's own edges (an absolute canvas that sticks out makes
    // the layer scrollable: 2 px on a phone, 18 px on a short landscape screen).
    const padL = Math.max(0, Math.min(PLAY_PAD, Math.floor(rect.left - host.left)));
    const padR = Math.max(0, Math.min(PLAY_PAD, Math.floor(host.right - rect.right)));
    const padT = Math.max(0, Math.min(PLAY_PAD, Math.floor(rect.top - host.top)));
    const padB = Math.max(0, Math.min(PLAY_PAD, Math.floor(host.bottom - rect.bottom)));
    const cssW = Math.round(rect.width + padL + padR);
    const cssH = Math.round(rect.height + padT + padB);
    setCanvasSize(playCanvas, cssW, cssH, dpr);
    playCanvas.style.left = `${Math.round(rect.left - host.left + layer.scrollLeft - padL)}px`;
    playCanvas.style.top = `${Math.round(rect.top - host.top + layer.scrollTop - padT)}px`;

    const ctx = playCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const locked = play.disabled;
    const attention = (locked || reduced) ? MENU_PLAY_LABEL_STATIC_ATTENTION : resolveMenuPlayLabelAttention(now, false);
    let scale = attention.scale;
    if (!locked && play.matches(':active')) scale *= 0.97;
    const cx = padL + (rect.width / 2);
    const cy = padT + (rect.height / 2);
    const boxW = rect.width;
    const boxH = rect.height;
    const radius = Math.min(18, boxH / 2.4);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);

    // Dark glass inside the border so stars never cross the label.
    ctx.fillStyle = packedToCss(boardMaterial.void, locked ? 0.55 : 0.74);
    roundedRect(ctx, cx - (boxW / 2), cy - (boxH / 2), boxW, boxH, { bl: radius, br: radius, tl: radius, tr: radius });
    ctx.fill();

    // The live cyan glow ellipse, breathing with the label.
    if (attention.glowAlpha > 0) {
      const glow = getPlayGlowCanvas(doc);
      if (glow) {
        const g = resolveMenuPlayLabelGlowRect(cx, cy, boxW);
        ctx.globalAlpha = attention.glowAlpha;
        ctx.drawImage(glow, g.centerX - (g.width / 2), g.centerY - (g.height / 2), g.width, g.height);
        ctx.globalAlpha = 1;
      }
    }

    // Rainbow border: same hue wave as the glyph chips (one lap per 5.2 s across the width), white sweep on top.
    const gradient = ctx.createLinearGradient(cx - (boxW / 2), 0, cx + (boxW / 2), 0);
    for (let i = 0; i <= BORDER_STOPS; i += 1) {
      const t = i / BORDER_STOPS;
      let color: number;
      if (locked) {
        color = mixLegacyIridescentColor(boardMaterial.void, boardMaterial.white, 0.3);
      } else {
        color = mixLegacyIridescentColor(resolveRainbowUiColor((now / RING_SPIN_PERIOD_MS) + t), boardMaterial.white, 0.25);
        const sweep = resolveMenuPlayLabelSweepMix(i, BORDER_STOPS + 1, attention.sweepCenter);
        if (sweep > 0) color = mixLegacyIridescentColor(color, boardMaterial.white, sweep);
      }
      gradient.addColorStop(t, packedToCss(color, 1));
    }
    ctx.lineWidth = locked ? 2 : 3;
    ctx.strokeStyle = gradient;
    const inset = ctx.lineWidth / 2;
    roundedRect(ctx, cx - (boxW / 2) + inset, cy - (boxH / 2) + inset, boxW - (inset * 2), boxH - (inset * 2), {
      bl: radius - inset, br: radius - inset, tl: radius - inset, tr: radius - inset
    });
    ctx.stroke();

    // The label: the same chip-glyph word as TAP TO PLAY.
    const cell = Math.max(3, Math.min(6, Math.floor((boxH - 20) / 7)));
    const word = cachedWord(locked ? 'SOON' : 'ENTER', cx, cy, cell, dpr);
    paintGlyphWord(ctx, word, now, locked ? 0.7 : 1, attention.sweepCenter, locked ? mixLegacyIridescentColor(boardMaterial.void, boardMaterial.white, 0.5) : null);

    if (!locked && !reduced) {
      paintAmbientSparkles(ctx, cx, cy, boxW / 2, boxH / 2, now, 1, 9, 0);
    }
    ctx.restore();
  };

  const drawChips = (now: number, reduced: boolean, dpr: number): void => {
    for (const [chip, fx] of chips) {
      if (!chip.isConnected) continue;
      const probe = resolveLegacyGlyphWordLayout(fx.word, 0, 0, CHIP_CELL);
      const cssW = Math.round(probe.width + (CHIP_PAD_X * 2));
      const cssH = Math.round(probe.height + (CHIP_PAD_Y * 2));
      setCanvasSize(fx.canvas, cssW, cssH, dpr);
      const key = `${cssW}|${cssH}|${dpr}`;
      if (fx.key !== key || !fx.paint) {
        fx.paint = buildGlyphWord(fx.word, cssW / 2, cssH / 2, CHIP_CELL, dpr);
        fx.key = key;
      }
      const ctx = fx.canvas.getContext('2d');
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      paintGlyphWord(ctx, fx.paint, now, 1, null);
      if (!reduced) {
        paintAmbientSparkles(ctx, cssW / 2, cssH / 2, fx.paint.layout.width / 2, fx.paint.layout.height / 2, now, 1, 9, 1, 2.2);
      }
    }
  };

  // Labels hold no motion of their own (no breath, sweep or sparkles); the rainbow hue clock keeps running under reduced
  // motion, as it does on the live menu words.
  const drawLabels = (now: number, dpr: number): void => {
    for (const fx of labels) {
      if (!fx.host.isConnected) continue;
      let cell: number;
      if (fx.kind === 'title') {
        const avail = Math.max(120, Math.min((layer.clientWidth || view.innerWidth) - 48, TITLE_MAX_WIDTH));
        const unit = resolveLegacyGlyphWordLayout(fx.word, 0, 0, 1).width;
        cell = Math.max(2, Math.min(4, Math.floor(avail / Math.max(1, unit))));
      } else {
        cell = fx.kind === 'name' ? NAME_CELL : BACK_CELL;
      }
      const probe = resolveLegacyGlyphWordLayout(fx.word, 0, 0, cell);
      // Back fills its pill (the thin rainbow border is drawn at the canvas edge); the others hug their word.
      const withBorder = fx.kind === 'back';
      const hostRect = withBorder ? fx.host.getBoundingClientRect() : null;
      const cssW = hostRect ? Math.max(24, Math.round(hostRect.width - 2)) : Math.round(probe.width + LABEL_PAD);
      const cssH = hostRect ? Math.max(20, Math.round(hostRect.height - 2)) : Math.round(probe.height + LABEL_PAD);
      setCanvasSize(fx.canvas, cssW, cssH, dpr);
      const key = `${cssW}|${cssH}|${cell}|${dpr}`;
      if (fx.key !== key || !fx.paint) {
        fx.paint = buildGlyphWord(fx.word, cssW / 2, cssH / 2, cell, dpr);
        fx.key = key;
      }
      const ctx = fx.canvas.getContext('2d');
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      if (withBorder) {
        // Thin rainbow border: the Play border's hue wave (one lap per 5.2 s), no sweep.
        const gradient = ctx.createLinearGradient(0, 0, cssW, 0);
        for (let i = 0; i <= BACK_BORDER_STOPS; i += 1) {
          const t = i / BACK_BORDER_STOPS;
          gradient.addColorStop(t, packedToCss(mixLegacyIridescentColor(resolveRainbowUiColor((now / RING_SPIN_PERIOD_MS) + t), boardMaterial.white, 0.25), 1));
        }
        ctx.lineWidth = BACK_BORDER_WIDTH;
        ctx.strokeStyle = gradient;
        const half = BACK_BORDER_WIDTH / 2;
        const r = (cssH - BACK_BORDER_WIDTH) / 2;
        roundedRect(ctx, half, half, cssW - BACK_BORDER_WIDTH, cssH - BACK_BORDER_WIDTH, { bl: r, br: r, tl: r, tr: r });
        ctx.stroke();
      }
      // A locked mode's name stays dimmed: the flat grey of the SOON label.
      if (fx.locked) {
        paintGlyphWord(ctx, fx.paint, now, 0.7, null, mixLegacyIridescentColor(boardMaterial.void, boardMaterial.white, 0.5));
      } else {
        paintGlyphWord(ctx, fx.paint, now, 1, null);
      }
    }
  };

  const resizeStars = (): void => {
    starfield?.resize(view.innerWidth, view.innerHeight, view.devicePixelRatio || 1);
  };
  resizeStars();
  view.addEventListener('resize', resizeStars);

  let raf = 0;
  const frame = (now: number): void => {
    raf = 0;
    if (stopped) return;
    const reduced = layer.classList.contains('is-reduced-motion');
    const dpr = view.devicePixelRatio || 1;
    starfield?.frame(now, !reduced);
    drawPlay(now, reduced, dpr);
    drawChips(now, reduced, dpr);
    drawLabels(now, dpr);
    raf = view.requestAnimationFrame(frame);
  };
  raf = view.requestAnimationFrame(frame);

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (raf !== 0) view.cancelAnimationFrame(raf);
      raf = 0;
      view.removeEventListener('resize', resizeStars);
      chipObserver?.disconnect();
      chips.clear();
      labels.length = 0;
      wordCache.clear();
    }
  };
};
