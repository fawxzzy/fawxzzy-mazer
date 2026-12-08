/**
 * The mode selector's picture for one game mode: an emblem drawn from CSS boxes only (no SVG, canvas or image), shown
 * on one big Chip tile (the game's own tile) with the mode name under it. The look lives in modeSelectEmblem.css; this
 * module only builds the boxes. Parts are positioned in glyph units (`--x`, `--y`, `--w`, `--h` in modeSelectEmblem.css).
 */

const EMBLEM_PARTS: Readonly<Record<string, readonly string[]>> = {
  // Endless is the infinity sign alone (owner 2026-12-08: the red goal star in the middle and the white sparkles removed).
  endless: ['e-loop e-loop--a', 'e-loop e-loop--b'],
  hazards: ['e-diamond', 'e-diamond e-diamond--core', 'e-gate e-gate--l', 'e-gate e-gate--r', 'e-spark e-spark--1', 'e-spark e-spark--2'],
  sprint: ['e-chev e-chev--1', 'e-chev e-chev--2', 'e-chev e-chev--3', 'e-streak e-streak--1', 'e-streak e-streak--2', 'e-streak e-streak--3'],
  daily: ['e-cal', 'e-cal-bar', 'e-cal-dot e-cal-dot--1', 'e-cal-dot e-cal-dot--2', 'e-cal-dot e-cal-dot--3', 'e-cal-dot e-cal-dot--4', 'e-cal-dot e-cal-dot--5', 'e-cal-dot e-cal-dot--today']
};

const make = (doc: Document, tag: string, className: string): HTMLElement => {
  const node = doc.createElement(tag);
  node.className = className;
  return node;
};

/** The ids that have an emblem (the modes in legacyModeSelectPlan.ts). */
export const MODE_SELECT_EMBLEM_IDS: readonly string[] = Object.freeze(Object.keys(EMBLEM_PARTS));

/** An unknown mode id still gets an empty tile, so a new mode never renders without its frame. */
export const createModeSelectEmblem = (doc: Document, modeId: string): HTMLElement => {
  const emblem = make(doc, 'span', `mms-emblem mms-emblem--${modeId}`);
  emblem.setAttribute('aria-hidden', 'true');
  for (const className of EMBLEM_PARTS[modeId] ?? []) emblem.append(make(doc, 'i', className));
  return emblem;
};

/** A padlock mark for a locked mode (CSS boxes; the lock is decoration, the card says so in text). */
export const createModeSelectLock = (doc: Document): HTMLElement => {
  const lock = make(doc, 'span', 'mms-lock');
  lock.setAttribute('aria-hidden', 'true');
  return lock;
};
