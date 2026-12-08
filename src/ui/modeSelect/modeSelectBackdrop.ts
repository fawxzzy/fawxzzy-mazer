import { createModeSelectStarfield, type ModeSelectStarfield } from './modeSelectStarfield';

/**
 * The mode selector's background (owner pick B, 2026-12-08): the game's real starfield, plus a glow behind the centred
 * card in that mode's colour. Replaces the old tiled-dot `.mms-far` layer. The glow's colour is the layer custom
 * property `--mms-hue`, which modeSelect.css moves to the centred mode and crossfades; the starfield canvas is driven
 * by the animation loop in modeSelectFx.ts.
 *
 * Without 2D canvas support the backdrop still has the dark base and the glow, only no stars.
 */
export interface ModeSelectBackdrop {
  readonly element: HTMLElement;
  /** Null when the browser gave no 2D context. */
  readonly starfield: ModeSelectStarfield | null;
}

export const createModeSelectBackdrop = (doc: Document, dark: boolean): ModeSelectBackdrop => {
  const element = doc.createElement('div');
  element.className = 'mms-bgfx';
  element.setAttribute('aria-hidden', 'true');
  const glow = doc.createElement('div');
  glow.className = 'mms-glow';
  element.append(glow);
  const starfield = createModeSelectStarfield(doc, dark);
  if (starfield) {
    starfield.canvas.className = 'mms-starfield';
    element.append(starfield.canvas);
  }
  return { element, starfield };
};
