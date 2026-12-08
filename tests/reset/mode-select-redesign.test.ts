import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLegacyGlyphWordRenderable, resolveLegacyGlyphWordLayout } from '../../src/legacy-runtime/legacyMenuTitle';
import {
  LEGACY_MODE_SELECT_BACK_LABEL,
  LEGACY_MODE_SELECT_TITLE,
  buildLegacyModeSelectItems
} from '../../src/legacy-runtime/legacyModeSelectPlan';
import { createModeSelectBackdrop } from '../../src/ui/modeSelect/modeSelectBackdrop';
import { MODE_SELECT_EMBLEM_IDS, createModeSelectEmblem, createModeSelectLock } from '../../src/ui/modeSelect/modeSelectEmblem';
import { startModeSelectFx } from '../../src/ui/modeSelect/modeSelectFx';
import { buildGlyphWord, paintGlyphWord } from '../../src/ui/modeSelect/modeSelectGlyphCanvas';
import { createModeSelectStarfield, type ModeSelectStarfield } from '../../src/ui/modeSelect/modeSelectStarfield';

// The starfield reuses backdropStarSprites.ts, which imports Phaser for its renderer patch; Phaser reads `window` on load,
// so (as in the other render tests) it is stubbed. Nothing here draws through Phaser.
vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

/*
 * The 2026-12-08 mode-selector redesign (owner pick: background B, Chip-tile pictures, small top-right Back, Play in the
 * TAP TO PLAY look, Level chip in the live chip-glyph look). The repo has no DOM library, so these tests drive the new
 * modules with a minimal fake DOM and a recording canvas, and pin the wiring of the edited rail / mount / css as source.
 */

// ---- a minimal fake DOM -----------------------------------------------------------------------------------------------

interface Rect { bottom: number; height: number; left: number; right: number; top: number; width: number }
const rect = (left: number, top: number, width: number, height: number): Rect => (
  { bottom: top + height, height, left, right: left + width, top, width }
);

/** A canvas 2D context that records every call and write; gradients are inert objects. */
const createFakeContext = () => {
  const calls: { args: unknown[]; name: string }[] = [];
  const writes: { name: string; value: unknown }[] = [];
  const props: Record<string, unknown> = {};
  let transformA = 1;
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_target, name: string) {
      if (name in props) return props[name];
      return (...args: unknown[]) => {
        calls.push({ args, name });
        // The star painter reads the device scale back from the current transform, as a real context reports it.
        if (name === 'setTransform') transformA = Number(args[0]);
        if (name === 'resetTransform') transformA = 1;
        if (name === 'getTransform') return { a: transformA };
        if (name === 'createLinearGradient' || name === 'createRadialGradient') return { addColorStop: () => undefined };
        return undefined;
      };
    },
    set(_target, name: string, value: unknown) {
      props[name] = value;
      writes.push({ name, value });
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
  const count = (name: string): number => calls.filter((call) => call.name === name).length;
  return { calls, count, ctx, writes };
};

type FakeContext = ReturnType<typeof createFakeContext>;

class FakeElement {
  attrs = new Map<string, string>();
  children: FakeElement[] = [];
  className = '';
  disabled = false;
  height = 0;
  observers: (() => void)[] = [];
  ownerDocument!: FakeDocument;
  parent: FakeElement | null = null;
  rectValue: Rect = rect(0, 0, 0, 0);
  scrollLeft = 0;
  scrollTop = 0;
  styleCalls: [string, string, string | undefined][] = [];
  styleMap: Record<string, string> = {};
  tagName: string;
  text = '';
  width = 0;
  context: FakeContext | null = null;
  contextAllowed = true;
  isRoot = false;

  constructor(tag: string, owner: FakeDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = owner;
  }

  readonly style = {
    setProperty: (name: string, value: string, priority?: string): void => {
      this.styleCalls.push([name, value, priority]);
      this.styleMap[name] = value;
    }
  } as unknown as CSSStyleDeclaration & { left?: string; top?: string };

  readonly classList = {
    add: (...names: string[]): void => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const name of names) set.add(name);
      this.className = [...set].join(' ');
    },
    contains: (name: string): boolean => this.className.split(/\s+/).includes(name),
    remove: (...names: string[]): void => {
      this.className = this.className.split(/\s+/).filter((entry) => entry && !names.includes(entry)).join(' ');
    }
  };

  get isConnected(): boolean {
    let node: FakeElement | null = this;
    while (node) {
      if (node.isRoot) return true;
      node = node.parent;
    }
    return false;
  }

  get textContent(): string {
    return this.children.length ? this.children.map((child) => child.textContent).join('') : this.text;
  }

  set textContent(value: string) {
    this.children = [];
    this.text = value;
  }

  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  matches(): boolean { return false; }
  getBoundingClientRect(): Rect { return this.rectValue; }

  getContext(kind: string): CanvasRenderingContext2D | null {
    if (kind !== '2d' || !this.contextAllowed) return null;
    this.context ??= createFakeContext();
    return this.context.ctx;
  }

  private notify(): void { for (const observer of this.observers) observer(); }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
    this.notify();
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  private walk(visit: (node: FakeElement) => void): void {
    for (const child of this.children) {
      visit(child);
      child.walk(visit);
    }
  }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = [];
    const cls = selector.replace(/^\./, '');
    this.walk((node) => { if (node.classList.contains(cls)) found.push(node); });
    return found;
  }

  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }

  closest(selector: string): FakeElement | null {
    const cls = selector.replace(/^\./, '');
    let node: FakeElement | null = this;
    while (node) {
      if (node.classList.contains(cls)) return node;
      node = node.parent;
    }
    return null;
  }
}

class FakeView {
  addEventListener = vi.fn((name: string, handler: () => void) => { this.listeners.set(name, handler); });
  cancelAnimationFrame = vi.fn((id: number) => { this.queue.delete(id); });
  devicePixelRatio = 2;
  innerHeight = 844;
  innerWidth = 390;
  listeners = new Map<string, () => void>();
  nextId = 1;
  queue = new Map<number, (now: number) => void>();
  removeEventListener = vi.fn((name: string) => { this.listeners.delete(name); });
  requestAnimationFrame = vi.fn((callback: (now: number) => void) => {
    const id = this.nextId++;
    this.queue.set(id, callback);
    return id;
  });

  /** Runs the one pending frame callback, like the browser would. */
  runFrame(now: number): boolean {
    const [id, callback] = [...this.queue.entries()][0] ?? [];
    if (id === undefined || !callback) return false;
    this.queue.delete(id);
    callback(now);
    return true;
  }
}

class FakeDocument {
  defaultView = new FakeView();
  canvasContextAllowed = true;
  createElement(tag: string): HTMLElement & FakeElement {
    const element = new FakeElement(tag, this);
    element.contextAllowed = this.canvasContextAllowed;
    return element as unknown as HTMLElement & FakeElement;
  }
}

const asDocument = (doc: FakeDocument): Document => doc as unknown as Document;

const fakeStarfield = () => {
  const frame = vi.fn();
  const resize = vi.fn();
  const starfield = { canvas: {} as HTMLCanvasElement, frame, resize, setDark: vi.fn() } as ModeSelectStarfield;
  return { frame, resize, starfield };
};

const strokeWidths = (context: FakeContext): unknown[] => context.writes.filter((write) => write.name === 'lineWidth').map((write) => write.value);

// MutationObserver stand-in (the node test environment has none): every childList change of the observed element fires.
class FakeMutationObserver {
  static disconnected = 0;
  private target: FakeElement | null = null;
  constructor(private readonly callback: () => void) {}
  observe(target: unknown): void {
    this.target = target as FakeElement;
    this.target.observers.push(this.callback);
  }
  disconnect(): void {
    FakeMutationObserver.disconnected += 1;
    if (this.target) this.target.observers = this.target.observers.filter((entry) => entry !== this.callback);
  }
}

// ---- emblems and lock ---------------------------------------------------------------------------------------------------

describe('mode-select emblems (round 1, option C "Chip tile icon")', () => {
  it('has an emblem for exactly the four modes, each built from decorative boxes only', () => {
    expect([...MODE_SELECT_EMBLEM_IDS]).toEqual(['endless', 'hazards', 'sprint', 'daily']);
    const doc = new FakeDocument();
    for (const id of MODE_SELECT_EMBLEM_IDS) {
      const emblem = createModeSelectEmblem(asDocument(doc), id) as unknown as FakeElement;
      expect(emblem.tagName).toBe('SPAN');
      expect(emblem.className).toBe(`mms-emblem mms-emblem--${id}`);
      expect(emblem.getAttribute('aria-hidden')).toBe('true');
      expect(emblem.children.length).toBeGreaterThanOrEqual(id === 'endless' ? 2 : 6);
      expect(emblem.children.every((child) => child.tagName === 'I')).toBe(true);
    }
  });

  it('Endless is the infinity sign alone: two loops, no goal star and no sparkles (owner 2026-12-08)', () => {
    const emblem = createModeSelectEmblem(asDocument(new FakeDocument()), 'endless') as unknown as FakeElement;
    expect(emblem.children.map((child) => child.className)).toEqual(['e-loop e-loop--a', 'e-loop e-loop--b']);
    const emblemCss = readFileSync('src/ui/modeSelect/modeSelectEmblem.css', 'utf8');
    expect(emblemCss).not.toContain('.e-star');
    expect(emblemCss).not.toContain('--mms-goal');
    // the sparkle stays for Hazards
    const hazards = createModeSelectEmblem(asDocument(new FakeDocument()), 'hazards') as unknown as FakeElement;
    expect(hazards.children.filter((child) => child.className.startsWith('e-spark'))).toHaveLength(2);
  });

  it('an unknown mode id still gets its (empty) tile so a new mode never renders frameless', () => {
    const emblem = createModeSelectEmblem(asDocument(new FakeDocument()), 'future') as unknown as FakeElement;
    expect(emblem.className).toBe('mms-emblem mms-emblem--future');
    expect(emblem.children).toHaveLength(0);
  });

  it('the padlock is decoration: aria-hidden, no text (the "Coming soon" name stays on the option)', () => {
    const lock = createModeSelectLock(asDocument(new FakeDocument())) as unknown as FakeElement;
    expect(lock.className).toBe('mms-lock');
    expect(lock.getAttribute('aria-hidden')).toBe('true');
    expect(lock.textContent).toBe('');
  });
});

// ---- chip-glyph words -----------------------------------------------------------------------------------------------------

describe('chip-glyph words the selector draws', () => {
  it('PLAY, SOON and LEVEL n are all renderable (V was added to the alphabet for LEVEL)', () => {
    for (const word of ['ENTER', 'SOON', 'LEVEL 1', 'LEVEL 250', 'LEVEL 7']) expect(isLegacyGlyphWordRenderable(word), word).toBe(true);
    // punctuation has no glyph, so such a chip falls back to its DOM text
    expect(isLegacyGlyphWordRenderable('LV. 3')).toBe(false);
  });

  it('the title, every mode name and BACK are renderable (B, C, D and H were added for them; drift-pinned to the plan)', () => {
    const words = [
      LEGACY_MODE_SELECT_TITLE,
      ...buildLegacyModeSelectItems({ level: 1 }).map((item) => item.label),
      'BACK'
    ];
    expect(words).toEqual(['Choose a maze', 'Endless', 'Hazards', 'Sprint', 'Daily', 'BACK']);
    for (const word of words) expect(isLegacyGlyphWordRenderable(word), word).toBe(true);
    expect(LEGACY_MODE_SELECT_BACK_LABEL).toBe('Back to menu');
  });

  it('B, C, D and H are seven-row glyphs with their own shapes', () => {
    const shapes = new Set<string>();
    for (const letter of ['B', 'C', 'D', 'H', 'E', 'O']) {
      const layout = resolveLegacyGlyphWordLayout(letter, 0, 0, 1);
      expect(layout.rows, letter).toBe(7);
      expect(layout.columns, letter).toBe(5);
      expect(layout.cells.length, letter).toBeGreaterThan(10);
      shapes.add(layout.cells.map((cell) => `${cell.column},${cell.row}`).join(' '));
    }
    expect(shapes.size).toBe(6);
  });

  it('V has a seven-row glyph that lights cells and does not collapse LEVEL into fewer columns than its letters', () => {
    const level = resolveLegacyGlyphWordLayout('LEVEL', 0, 0, 3);
    const lee = resolveLegacyGlyphWordLayout('LEEL', 0, 0, 3);
    expect(level.rows).toBe(7);
    expect(level.columns).toBeGreaterThan(lee.columns);
    expect(level.cells.length).toBeGreaterThan(lee.cells.length);
  });

  it('paints one rim and one fill per lit cell, and a flat colour replaces the rainbow for a locked label', () => {
    const word = buildGlyphWord('SOON', 50, 20, 3, 2);
    expect(word.layout.cells.length).toBeGreaterThan(0);
    const rainbow = createFakeContext();
    paintGlyphWord(rainbow.ctx, word, 1000, 1, null);
    const flat = createFakeContext();
    paintGlyphWord(flat.ctx, word, 1000, 0.7, null, 0x445566);
    expect(rainbow.count('fill')).toBeGreaterThanOrEqual(word.layout.cells.length);
    expect(flat.count('fill')).toBe(rainbow.count('fill'));
    const colors = (context: FakeContext) => new Set(context.writes.filter((write) => write.name === 'fillStyle').map((write) => write.value));
    expect(colors(rainbow).size).toBeGreaterThan(colors(flat).size);
  });
});

// ---- starfield and backdrop -------------------------------------------------------------------------------------------------

describe('mode-select starfield and backdrop (background B)', () => {
  it('paints nothing before the first resize, then clears and paints at the device size', () => {
    const doc = new FakeDocument();
    const starfield = createModeSelectStarfield(asDocument(doc), true);
    expect(starfield).not.toBeNull();
    const canvas = starfield!.canvas as unknown as FakeElement;
    starfield!.frame(0, true);
    expect(canvas.context?.count('clearRect') ?? 0).toBe(0);
    starfield!.resize(390, 844, 2);
    expect(canvas.width).toBe(780);
    expect(canvas.height).toBe(1688);
    starfield!.frame(16, true);
    starfield!.frame(32, true);
    expect(canvas.context!.count('clearRect')).toBe(2);
    expect(canvas.context!.count('drawImage')).toBeGreaterThan(0);
  });

  it('clamps a zero size and a bad pixel ratio, and a theme switch or frozen motion never throws', () => {
    const starfield = createModeSelectStarfield(asDocument(new FakeDocument()), false)!;
    starfield.resize(0, 0, 0);
    const canvas = starfield.canvas as unknown as FakeElement;
    expect([canvas.width, canvas.height]).toEqual([1, 1]);
    starfield.setDark(true);
    starfield.frame(10, false);
    starfield.setDark(false);
    starfield.frame(20, false);
  });

  it('returns null without a 2D context, and the backdrop then keeps its base and glow', () => {
    const doc = new FakeDocument();
    doc.canvasContextAllowed = false;
    expect(createModeSelectStarfield(asDocument(doc))).toBeNull();
    const backdrop = createModeSelectBackdrop(asDocument(doc), true);
    expect(backdrop.starfield).toBeNull();
    const element = backdrop.element as unknown as FakeElement;
    expect(element.className).toBe('mms-bgfx');
    expect(element.children.map((child) => child.className)).toEqual(['mms-glow']);
  });

  it('with a context the backdrop is aria-hidden: glow first, the starfield canvas on top', () => {
    const backdrop = createModeSelectBackdrop(asDocument(new FakeDocument()), true);
    const element = backdrop.element as unknown as FakeElement;
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.children.map((child) => child.className)).toEqual(['mms-glow', 'mms-starfield']);
    expect(backdrop.starfield?.canvas).toBe(element.children[1] as unknown);
  });
});

// ---- the animation loop -------------------------------------------------------------------------------------------------------

describe('mode-select fx loop (Play in the TAP TO PLAY look, chip glyphs, starfield)', () => {
  const buildLayer = (options: { chipText?: string; playLocked?: boolean } = {}) => {
    const doc = new FakeDocument();
    const layer = doc.createElement('div');
    layer.isRoot = true;
    layer.rectValue = rect(0, 0, 390, 844);
    const play = doc.createElement('button');
    play.className = 'mms-play';
    play.rectValue = rect(45, 760, 300, 56);
    play.disabled = options.playLocked ?? false;
    const chips = doc.createElement('div');
    chips.className = 'mms-chips';
    const chip = doc.createElement('span');
    chip.className = 'mms-chip';
    chip.text = options.chipText ?? 'Level 1';
    chips.append(chip);
    layer.append(play, chips);
    return { chip, chips, doc, layer, play, view: doc.defaultView };
  };

  beforeEach(() => {
    FakeMutationObserver.disconnected = 0;
    (globalThis as { MutationObserver?: unknown }).MutationObserver = FakeMutationObserver;
  });
  afterEach(() => { delete (globalThis as { MutationObserver?: unknown }).MutationObserver; });

  it('adds the Play canvas beside the button, keeps the button, and paints one frame per animation frame', () => {
    const { layer, play, view } = buildLayer();
    const stars = fakeStarfield();
    startModeSelectFx(layer as unknown as HTMLElement, stars.starfield);
    const canvas = layer.querySelector('.mms-play-fx')!;
    expect(canvas).not.toBeNull();
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    expect(play.classList.contains('mms-play--fx')).toBe(true);
    expect(stars.resize).toHaveBeenCalledWith(390, 844, 2);
    expect(view.runFrame(100)).toBe(true);
    expect(stars.frame).toHaveBeenCalledWith(100, true);
    expect(canvas.context!.count('stroke')).toBe(1);
    expect(strokeWidths(canvas.context!)).toContain(3);
    // the loop re-arms itself
    expect(view.queue.size).toBe(1);
  });

  it('forces the canvas size with !important, because base.css gives every canvas 100% !important', () => {
    const { layer, view } = buildLayer();
    startModeSelectFx(layer as unknown as HTMLElement, null);
    view.runFrame(0);
    const canvas = layer.querySelector('.mms-play-fx')!;
    const widthCall = canvas.styleCalls.find(([name]) => name === 'width');
    const heightCall = canvas.styleCalls.find(([name]) => name === 'height');
    expect(widthCall?.[2]).toBe('important');
    expect(heightCall?.[2]).toBe('important');
  });

  it('never lets the padded Play canvas stick out of the layer (that made the layer scroll)', () => {
    const { layer, play, view } = buildLayer();
    play.rectValue = rect(0, 788, 390, 56);
    startModeSelectFx(layer as unknown as HTMLElement, null);
    view.runFrame(0);
    const canvas = layer.querySelector('.mms-play-fx')!;
    const width = parseFloat(canvas.styleMap.width ?? '0');
    const height = parseFloat(canvas.styleMap.height ?? '0');
    expect(width).toBeLessThanOrEqual(390);
    expect(parseFloat(canvas.styleMap.left ?? '0') + width).toBeLessThanOrEqual(390);
    expect(parseFloat(canvas.styleMap.top ?? '0') + height).toBeLessThanOrEqual(844);
  });

  it('a locked mode draws the flat, thinner SOON border (no rainbow width) and still paints', () => {
    const { layer, view } = buildLayer({ playLocked: true });
    startModeSelectFx(layer as unknown as HTMLElement, null);
    view.runFrame(0);
    const canvas = layer.querySelector('.mms-play-fx')!;
    expect(strokeWidths(canvas.context!)).toContain(2);
    expect(strokeWidths(canvas.context!)).not.toContain(3);
  });

  it('reduced motion is read per frame from the layer class: stars freeze and the sparkle slots stop drawing', () => {
    const { layer, view } = buildLayer();
    const stars = fakeStarfield();
    startModeSelectFx(layer as unknown as HTMLElement, stars.starfield);
    const canvas = layer.querySelector('.mms-play-fx')!;
    view.runFrame(0);
    const moving = canvas.context!.count('arc');
    layer.classList.add('is-reduced-motion');
    view.runFrame(5000);
    expect(stars.frame).toHaveBeenLastCalledWith(5000, false);
    // the white sparkle cores are arcs; a still frame draws none of them
    expect(canvas.context!.count('arc') - moving).toBe(0);
    layer.classList.remove('is-reduced-motion');
    view.runFrame(6000);
    expect(stars.frame).toHaveBeenLastCalledWith(6000, true);
  });

  it('gives a renderable chip a glyph canvas, leaves an unrenderable chip as plain text, and follows chip rewrites', () => {
    const { chip, chips, doc, layer, view } = buildLayer();
    startModeSelectFx(layer as unknown as HTMLElement, null);
    expect(chip.classList.contains('mms-chip--fx')).toBe(true);
    expect(chip.querySelector('.mms-chip-fx')).not.toBeNull();
    view.runFrame(0);
    expect(chip.querySelector('.mms-chip-fx')!.context!.count('fill')).toBeGreaterThan(0);

    // the rail's apply() rewrites the chips with replaceChildren on every centred-mode change
    const fresh = doc.createElement('span');
    fresh.className = 'mms-chip';
    fresh.text = 'Level 12';
    const odd = doc.createElement('span');
    odd.className = 'mms-chip';
    odd.text = 'Lv. 3';
    chips.replaceChildren(fresh, odd);
    expect(fresh.querySelector('.mms-chip-fx')).not.toBeNull();
    expect(odd.querySelector('.mms-chip-fx')).toBeNull();
    expect(odd.classList.contains('mms-chip--fx')).toBe(false);
    view.runFrame(16);
    expect(fresh.querySelector('.mms-chip-fx')!.context!.count('fill')).toBeGreaterThan(0);
  });

  it('keeps the button and chips as plain DOM when the browser gives no 2D context', () => {
    const { chip, doc, layer, play, view } = buildLayer();
    doc.canvasContextAllowed = false;
    const originalCreate = doc.createElement.bind(doc);
    doc.createElement = (tag: string) => {
      const element = originalCreate(tag);
      (element as unknown as FakeElement).contextAllowed = false;
      return element;
    };
    startModeSelectFx(layer as unknown as HTMLElement, null);
    expect(layer.querySelector('.mms-play-fx')).toBeNull();
    expect(play.classList.contains('mms-play--fx')).toBe(false);
    expect(chip.querySelector('.mms-chip-fx')).toBeNull();
    expect(() => view.runFrame(0)).not.toThrow();
  });

  it('stop() cancels the pending frame, removes the resize listener, disconnects the observer and ends the loop', () => {
    const { layer, view } = buildLayer();
    const stars = fakeStarfield();
    const fx = startModeSelectFx(layer as unknown as HTMLElement, stars.starfield);
    view.runFrame(0);
    const before = stars.frame.mock.calls.length;
    expect(view.listeners.has('resize')).toBe(true);
    fx.stop();
    expect(view.cancelAnimationFrame).toHaveBeenCalled();
    expect(view.listeners.has('resize')).toBe(false);
    expect(FakeMutationObserver.disconnected).toBe(1);
    expect(view.queue.size).toBe(0);
    expect(view.runFrame(50)).toBe(false);
    expect(stars.frame.mock.calls.length).toBe(before);
    // stop is idempotent
    fx.stop();
    expect(FakeMutationObserver.disconnected).toBe(1);
  });

  it('a window resize re-sizes the starfield to the new window and device ratio', () => {
    const { layer, view } = buildLayer();
    const stars = fakeStarfield();
    startModeSelectFx(layer as unknown as HTMLElement, stars.starfield);
    view.innerWidth = 844;
    view.innerHeight = 390;
    view.devicePixelRatio = 3;
    view.listeners.get('resize')?.();
    expect(stars.resize).toHaveBeenLastCalledWith(844, 390, 3);
  });
});

// ---- selector polish: chip-glyph title, mode names and Back (owner picks 2026-12-08) -------------------------------------

describe('mode-select chip-glyph labels (title B, names B, Back D)', () => {
  const fillColors = (context: FakeContext): Set<unknown> => new Set(context.writes.filter((write) => write.name === 'fillStyle').map((write) => write.value));

  const buildLabelLayer = (options: { titleText?: string; backDisabled?: boolean } = {}) => {
    const doc = new FakeDocument();
    const layer = doc.createElement('div');
    layer.isRoot = true;
    layer.rectValue = rect(0, 0, 390, 844);
    const title = doc.createElement('p');
    title.className = 'mms-kicker mazer-sheet-title';
    title.text = options.titleText ?? LEGACY_MODE_SELECT_TITLE;
    const items = ['Endless', 'Hazards'].map((label, index) => {
      const item = doc.createElement('button');
      item.className = index === 0 ? 'mms-item' : 'mms-item is-locked';
      const name = doc.createElement('span');
      name.className = 'mms-name';
      name.text = label;
      item.append(name);
      return { item, name };
    });
    const back = doc.createElement('button');
    back.className = 'mazer-button mms-back';
    back.text = LEGACY_MODE_SELECT_BACK_LABEL;
    back.disabled = options.backDisabled ?? false;
    back.setAttribute('type', 'button');
    back.rectValue = rect(294, 16, 84, 34);
    layer.append(title, ...items.map((entry) => entry.item), back);
    return { back, doc, items, layer, title, view: doc.defaultView };
  };

  beforeEach(() => {
    (globalThis as { MutationObserver?: unknown }).MutationObserver = FakeMutationObserver;
  });
  afterEach(() => { delete (globalThis as { MutationObserver?: unknown }).MutationObserver; });

  it('gives the title, each name and Back an aria-hidden glyph canvas and keeps their own text as the accessible name', () => {
    const { back, items, layer, title } = buildLabelLayer();
    startModeSelectFx(layer as unknown as HTMLElement, null);
    for (const host of [title, items[0]!.name, items[1]!.name, back]) {
      const canvas = host.querySelector('.mms-label-fx');
      expect(canvas, host.className).not.toBeNull();
      expect(canvas!.getAttribute('aria-hidden')).toBe('true');
      expect(host.classList.contains('mms-fxlabel')).toBe(true);
    }
    // the DOM text is untouched (the canvas is appended beside it), so the words stay the accessible names
    expect(title.text).toBe('Choose a maze');
    expect(items.map((entry) => entry.name.text)).toEqual(['Endless', 'Hazards']);
    expect(back.text).toBe('Back to menu');
  });

  it('never touches Back as a control: type, disabled and attributes stay the button\'s own', () => {
    for (const disabled of [false, true]) {
      const { back, layer, view } = buildLabelLayer({ backDisabled: disabled });
      startModeSelectFx(layer as unknown as HTMLElement, null);
      view.runFrame(0);
      expect(back.disabled).toBe(disabled);
      expect([...back.attrs.keys()]).toEqual(['type']);
      expect(back.getAttribute('type')).toBe('button');
    }
  });

  it('draws BACK inside a thin rainbow border filling the pill; the title and names draw no border', () => {
    const { back, items, layer, title, view } = buildLabelLayer();
    startModeSelectFx(layer as unknown as HTMLElement, null);
    view.runFrame(100);
    const backCtx = back.querySelector('.mms-label-fx')!.context!;
    expect(backCtx.count('stroke')).toBe(1);
    expect(strokeWidths(backCtx)).toEqual([1.5]);
    expect(backCtx.count('fill')).toBeGreaterThan(0);
    const backCanvas = back.querySelector('.mms-label-fx')!;
    expect(backCanvas.styleMap.width).toBe('82px');
    expect(backCanvas.styleMap.height).toBe('32px');
    for (const host of [title, items[0]!.name]) {
      const ctx = host.querySelector('.mms-label-fx')!.context!;
      expect(ctx.count('stroke'), host.className).toBe(0);
      expect(ctx.count('fill'), host.className).toBeGreaterThan(0);
    }
  });

  it('a playable name is the rainbow; a locked name stays flat and dim', () => {
    const { items, layer, view } = buildLabelLayer();
    startModeSelectFx(layer as unknown as HTMLElement, null);
    view.runFrame(100);
    const live = items[0]!.name.querySelector('.mms-label-fx')!.context!;
    const locked = items[1]!.name.querySelector('.mms-label-fx')!.context!;
    expect(fillColors(live).size).toBeGreaterThan(fillColors(locked).size);
    expect([...fillColors(locked)].every((color) => String(color).endsWith(', 0.7)'))).toBe(true);
    expect([...fillColors(live)].every((color) => String(color).endsWith(', 1)'))).toBe(true);
  });

  it('sizes the title glyph to fit the layer: 4 px cells at 390 wide, smaller on a 320 px phone', () => {
    const wide = buildLabelLayer();
    startModeSelectFx(wide.layer as unknown as HTMLElement, null);
    wide.view.runFrame(0);
    const narrow = buildLabelLayer();
    narrow.view.innerWidth = 320;
    startModeSelectFx(narrow.layer as unknown as HTMLElement, null);
    narrow.view.runFrame(0);
    const width = (layer: FakeElement): number => parseFloat(layer.querySelector('.mms-kicker')!.querySelector('.mms-label-fx')!.styleMap.width ?? '0');
    const unit = resolveLegacyGlyphWordLayout('CHOOSE A MAZE', 0, 0, 1).width;
    expect(width(wide.layer)).toBe((unit * 4) + 16);
    expect(width(narrow.layer)).toBe((unit * 3) + 16);
    expect(width(narrow.layer)).toBeLessThanOrEqual(320 - 48 + 16);
  });

  it('text with no glyph keeps its plain DOM look, and stop() ends the label painting too', () => {
    const { layer, title, view } = buildLabelLayer({ titleText: 'Pick one!' });
    const fx = startModeSelectFx(layer as unknown as HTMLElement, null);
    expect(title.querySelector('.mms-label-fx')).toBeNull();
    expect(title.classList.contains('mms-fxlabel')).toBe(false);
    fx.stop();
    expect(view.runFrame(0)).toBe(false);
  });
});

// ---- wiring pinned as source (rail, mount, css) -----------------------------------------------------------------------------------

describe('mode-select redesign wiring', () => {
  const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  const mount = read('src/ui/modeSelect/modeSelectMount.ts');
  const rail = read('src/ui/modeSelect/modeSelectRail.ts');
  const css = read('src/ui/modeSelect/modeSelect.css');
  const emblemCss = read('src/ui/modeSelect/modeSelectEmblem.css');

  it('the mount builds the backdrop, starts the fx loop after the rail is focused and stops it before the rail is destroyed', () => {
    expect(mount).toContain("import './modeSelectEmblem.css';");
    expect(mount).toContain('const backdrop = createModeSelectBackdrop(doc, options.theme === \'dark\');');
    expect(mount).toContain('layer.append(backdrop.element, rail.root);');
    expect(mount).toContain('backdrop.starfield?.setDark(theme === \'dark\');');
    expect(mount.indexOf('rail.rail.focus(')).toBeLessThan(mount.indexOf('startModeSelectFx(layer, backdrop.starfield)'));
    expect(mount).toContain('fx.stop();\n      rail.destroy();\n      layer.remove();');
  });

  it('a drawn label hides its text on every card, locked ones included (no double image under the glyph word)', () => {
    // `.mms-item.is-locked .mms-name` (3 classes) sets the muted colour; the transparent rule must outrank it.
    expect(css).toContain('.mms-item.is-locked .mms-name { color: var(--mazer-token-color-text-muted); }');
    expect(css).toMatch(/\.mazer-mode-select \.mms-fxlabel,\n\.mazer-mode-select \.mms-item\.is-locked \.mms-name\.mms-fxlabel \{ color: transparent; text-shadow: none; \}/);
  });

  it('the old tiled-dot far layer and its parallax hook are gone from the mount and the css', () => {
    expect(mount).not.toContain('mms-far');
    expect(mount).not.toContain('--mms-scroll');
    expect(css).not.toContain('.mms-far');
    expect(css).not.toContain('--mms-scroll');
  });

  it('the rail draws a Chip-tile emblem per mode, a padlock on locked modes, and keeps "Coming soon" in the accessible name', () => {
    expect(rail).toContain("import { createModeSelectEmblem, createModeSelectLock } from './modeSelectEmblem';");
    expect(rail).toContain('if (!mode.playable) emblem.append(createModeSelectLock(doc));');
    expect(rail).toContain("item.append(emblem, make(doc, 'span', 'mms-name', mode.label));");
    expect(rail).toContain("if (!mode.playable) item.append(make(doc, 'span', 'mms-sub', options.comingSoonLabel));");
    expect(rail).not.toContain('createModeSelectArt');
    expect(rail).not.toContain('TILE_KIND');
    expect(css).not.toMatch(/\.mms-(art|tile|card)\b/);
    expect(css).toMatch(/\.mms-sub\s*\{[^}]*clip-path/);
  });

  it('Back is small and fixed top right; Play is fixed at the bottom centre (the TAP TO PLAY area) and transparent for the canvas', () => {
    const back = css.match(/\.mazer-mode-select \.mms-back \{([^}]*)\}/)?.[1] ?? '';
    expect(back).toContain('position: fixed;');
    expect(back).toMatch(/right: max\(12px/);
    expect(back).toMatch(/top: max\(12px/);
    expect(back).toMatch(/height: 34px;/);
    const play = css.match(/\.mazer-mode-select \.mms-play \{([^}]*)\}/)?.[1] ?? '';
    expect(play).toContain('position: fixed;');
    expect(play).toMatch(/bottom: max\(28px/);
    expect(play).toContain('background: none;');
    expect(css).toMatch(/\.mms-play--fx,[\s\S]*?color: transparent;/);
  });

  it('the glow follows the centred mode through one registered colour property that crossfades', () => {
    expect(css).toMatch(/@property --mms-hue \{[^}]*syntax: "<color>";/);
    expect(css).toContain('transition: --mms-hue .6s ease;');
    for (const id of MODE_SELECT_EMBLEM_IDS) {
      expect(css).toContain(`.mazer-mode-select:has(.mms-item.is-active[data-mode-id="${id}"]) { --mms-hue: var(--mms-c-${id}); }`);
      expect(css).toContain(`.mms-item[data-mode-id="${id}"] { --mc: var(--mms-c-${id}); }`);
    }
  });

  it('holds no colour literal and no off-scale font size in either stylesheet', () => {
    for (const [name, text] of [['modeSelect.css', css], ['modeSelectEmblem.css', emblemCss]] as const) {
      const noComments = text.replace(/\/\*[\s\S]*?\*\//g, '');
      expect(noComments, `${name} hex colour`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(noComments, `${name} rgb/hsl`).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(/);
      for (const size of noComments.matchAll(/font-size:\s*([^;]+);/g)) expect(['.875rem', '1rem', '1.25rem'], `${name} ${size[1]}`).toContain(size[1]!.trim());
    }
  });

  it('the new modules stay out of the hot scene file', () => {
    const menuScene = read('src/scenes/MenuScene.ts');
    for (const name of ['modeSelectFx', 'modeSelectBackdrop', 'modeSelectEmblem', 'modeSelectStarfield', 'modeSelectGlyphCanvas']) {
      expect(menuScene).not.toContain(name);
    }
  });
});
