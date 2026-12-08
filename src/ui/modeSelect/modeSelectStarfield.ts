/**
 * The game's real menu starfield on a DOM canvas (the mode selector's background). Same seeded stars, radial warp,
 * star5/sparkle4 shapes, baked sprite atlas, rainbow hue wave and twinkle the Phaser menu uses (pure modules), painted
 * with the same atlas painter. Motion off (reduced motion): no drift or twinkle, the hue wave still shifts.
 */
import { createBackdropStarRandom } from '../../render/backdropStars';
import {
  BackdropStarShapeList,
  fillBackdropStarShapeList
} from '../../render/backdropStarShapes';
import {
  bakeBackdropStarAtlas,
  paintBackdropStarShapeList,
  type BackdropStarAtlas,
  type BackdropStarAtlasCanvas
} from '../../render/backdropStarSprites';
import {
  LEGACY_MENU_STAR_COUNT,
  advanceLegacyMenuBackdropStars,
  createLegacyMenuBackdropStars,
  resolveLegacyMenuBackdropPalette
} from '../../legacy-runtime/legacyMenuBackdrop';

export interface ModeSelectStarfield {
  readonly canvas: HTMLCanvasElement;
  /** The dark and light themes scale the star alpha differently (the live menu's own palette). */
  setDark(dark: boolean): void;
  /** Advance and paint one frame. `timeMs` is the page clock; `motion` false freezes drift and twinkle. */
  frame(timeMs: number, motion: boolean): void;
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
}

let atlas: BackdropStarAtlas | null | undefined;

export const createModeSelectStarfield = (doc: Document, dark = true): ModeSelectStarfield | null => {
  if (atlas === undefined) {
    atlas = bakeBackdropStarAtlas(() => doc.createElement('canvas') as unknown as BackdropStarAtlasCanvas);
  }
  const baked = atlas;
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!baked || !ctx) return null;

  const random = createBackdropStarRandom();
  const stars = createLegacyMenuBackdropStars(random).slice(0, LEGACY_MENU_STAR_COUNT);
  const list = new BackdropStarShapeList();
  let alphaScale = resolveLegacyMenuBackdropPalette(dark).starAlphaScale;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let last = -1;

  return {
    canvas,
    setDark(next) {
      alphaScale = resolveLegacyMenuBackdropPalette(next).starAlphaScale;
    },
    resize(cssWidth, cssHeight, ratio) {
      width = Math.max(1, Math.round(cssWidth));
      height = Math.max(1, Math.round(cssHeight));
      dpr = ratio > 0 ? ratio : 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    },
    frame(timeMs, motion) {
      if (width <= 0) return;
      if (motion && last >= 0) {
        advanceLegacyMenuBackdropStars(stars, timeMs - last, true, random);
      }
      last = timeMs;
      fillBackdropStarShapeList(list, stars, width, height, timeMs, motion, alphaScale);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      paintBackdropStarShapeList(ctx, list, baked);
    }
  };
};
