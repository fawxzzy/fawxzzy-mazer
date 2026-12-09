import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMailSource } from '../../../src/ui/mail/mailSource';
import { readMailCleared, resetMailClearedMemory } from '../../../src/ui/mail/mailClearedStorage';
import { readMailSeen, resetMailSeenMemory } from '../../../src/ui/mail/mailSeenStorage';
import { MAIL_COPY } from '../../../src/ui/mail/mailCopy';
import type { MailUpdateEntry } from '../../../src/ui/mail/mailTypes';
import { mountMailSheet, type MailMountHandle } from '../../../src/ui/mail/mailMount';
import { FEEDBACK_SCRIM_CLASS } from '../../../src/ui/feedback/feedbackKeyIsolation';

/**
 * MAZER-MSG-003 review-fix: the DOM layer of Mail (sheet + mount), which had no tests. There is no jsdom in this repo
 * (package.json is frozen), so a small fake document stands in. It models the one browser rule these bugs hang on: when
 * the focused element is removed from the page, focus drops to <body>.
 */
type Listener = (event: FakeEvent) => void;
interface FakeEvent { type: string; key?: string; shiftKey?: boolean; target?: unknown; preventDefault: () => void; stopPropagation: () => void }

class FakeDoc {
  body!: FakeElement;
  activeElement: FakeElement | null = null;
  createElement(tag: string): FakeElement { const node = new FakeElement(tag.toUpperCase()); node.doc = this; return node; }
}
class FakeElement {
  doc!: FakeDoc;
  readonly attributes = new Map<string, string>();
  children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  readonly style = { setProperty: (_name: string, _value: string): void => {} };
  className = '';
  disabled = false;
  hidden = false;
  id = '';
  type = '';
  textContent = '';
  tabIndex = 0;
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  parentElement: FakeElement | null = null;
  constructor(readonly tagName: string) {}
  get isConnected(): boolean { for (let n: FakeElement | null = this; n; n = n.parentElement) { if (n === this.doc.body) return true; } return false; }
  get classNames(): string[] { return this.className.split(/\s+/).filter(Boolean); }
  contains(other: FakeElement | null): boolean { for (let n = other; n; n = n.parentElement) { if (n === this) return true; } return false; }
  private detach(node: FakeElement): void {
    if (this.doc.activeElement !== null && node.contains(this.doc.activeElement)) this.doc.activeElement = this.doc.body;
    node.parentElement = null;
  }
  append(...nodes: FakeElement[]): void { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  replaceChildren(...nodes: FakeElement[]): void { const old = this.children; this.children = []; old.forEach((node) => this.detach(node)); this.append(...nodes); }
  remove(): void { const parent = this.parentElement; if (parent === null) return; parent.children = parent.children.filter((c) => c !== this); this.detach(this); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  toggleAttribute(name: string, on: boolean): void { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  addEventListener(name: string, listener: Listener): void { this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]); }
  focus(): void { if (this.isConnected) this.doc.activeElement = this; }
  all(): FakeElement[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  querySelectorAll(_selector: string): FakeElement[] { return this.all().filter((n) => n.tagName === 'BUTTON' && !n.disabled); }
  dispatch(type: string, extra: Partial<FakeEvent> = {}): FakeEvent {
    const event: FakeEvent = { type, target: this, preventDefault: () => {}, stopPropagation: () => {}, ...extra };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
  click(): void { this.dispatch('click'); }
  byClass(name: string): FakeElement[] { return this.all().filter((n) => n.classNames.includes(name)); }
  one(name: string): FakeElement { const hit = this.byClass(name); if (hit.length !== 1) throw new Error(`.${name} x${hit.length}`); return hit[0]!; }
}

const upd = (id: string): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: `Head ${id}`, lines: [`Line ${id}`] });
const CATALOG = [upd('2026-12-08-b'), upd('2026-12-08-a')];
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

let doc: FakeDoc;
let handle: MailMountHandle | null;
let closes: number;
let seenChanges: number;
let scope: string | null;
const el = (h: MailMountHandle): FakeElement => h.sheet.root as unknown as FakeElement;
const scrimOf = (h: MailMountHandle): FakeElement => h.scrim as unknown as FakeElement;
const active = (): FakeElement | null => doc.activeElement;

const open = async (showHelpList = false): Promise<MailMountHandle> => {
  const source = createMailSource({ getScope: () => scope, loadCatalog: async () => CATALOG });
  handle = mountMailSheet({ doc: doc as unknown as Document, host: doc.body as unknown as HTMLElement, onClose: () => { closes += 1; }, onSeenChanged: () => { seenChanges += 1; }, showHelpList, source });
  await handle.sheet.ready();
  return handle;
};
const key = (h: MailMountHandle, k: string, extra: Partial<FakeEvent> = {}): FakeEvent => scrimOf(h).dispatch('keydown', { key: k, ...extra });
const insideSheet = (h: MailMountHandle): boolean => el(h).contains(active());

beforeEach(() => {
  resetMailClearedMemory();
  resetMailSeenMemory();
  doc = new FakeDoc();
  doc.body = doc.createElement('body');
  doc.activeElement = doc.body;
  vi.stubGlobal('HTMLElement', FakeElement);
  handle = null;
  closes = 0;
  seenChanges = 0;
  scope = null;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('mail sheet DOM: focus and Escape', () => {
  it('focus is inside the sheet after open, and after every view change; Escape still closes', async () => {
    const h = await open();
    expect(insideSheet(h)).toBe(true);
    el(h).byClass('mazer-mail__item')[0]!.focus();
    el(h).byClass('mazer-mail__item')[0]!.dispatch('click');
    expect(h.sheet.getView()).toBe('update');
    expect(insideSheet(h)).toBe(true);
    key(h, 'Escape');
    expect(closes).toBe(1);
    expect(h.isClosed()).toBe(true);
    expect(scrimOf(h).isConnected).toBe(false);
  });

  it('focus stays inside after Back, Clear (one), the Clear all confirm, Keep them and Clear all', async () => {
    const h = await open();
    const root = el(h);
    root.byClass('mazer-mail__item')[0]!.focus();
    root.byClass('mazer-mail__item')[0]!.click();
    root.one('mazer-mail__back').focus();
    root.one('mazer-mail__back').click();
    expect(h.sheet.getView()).toBe('inbox');
    expect(insideSheet(h)).toBe(true);

    root.byClass('mazer-mail__item')[0]!.click();
    root.one('mazer-mail__clear').focus();
    root.one('mazer-mail__clear').click();
    expect(h.sheet.getView()).toBe('inbox');
    expect(insideSheet(h)).toBe(true);

    root.one('mazer-mail__clear-all').focus();
    root.one('mazer-mail__clear-all').click();
    expect(root.byClass('mazer-mail__confirm')).toHaveLength(1);
    expect(insideSheet(h)).toBe(true);
    root.one('mazer-mail__confirm-no').focus();
    root.one('mazer-mail__confirm-no').click();
    expect(root.byClass('mazer-mail__confirm')).toHaveLength(0);
    expect(insideSheet(h)).toBe(true);

    root.one('mazer-mail__clear-all').click();
    root.one('mazer-mail__confirm-yes').focus();
    root.one('mazer-mail__confirm-yes').click();
    expect(insideSheet(h)).toBe(true);
    // And Escape still works at the very end of that chain.
    key(h, 'Escape');
    expect(closes).toBe(1);
  });

  it('a key typed in the sheet never leaves the scrim, and the scrim carries the shared popup class the game skips', async () => {
    const h = await open();
    expect(scrimOf(h).classNames).toContain(FEEDBACK_SCRIM_CLASS);
    const stop = vi.fn();
    key(h, 'a', { stopPropagation: stop });
    expect(stop).toHaveBeenCalled();
  });

  it('Tab cannot leak: from the last control it wraps to the first; with focus outside the sheet it is pulled back in', async () => {
    const h = await open();
    const buttons = el(h).querySelectorAll('button');
    buttons[buttons.length - 1]!.focus();
    const wrap = key(h, 'Tab');
    expect(active()).toBe(buttons[0]);
    expect(wrap.type).toBe('keydown');
    doc.activeElement = doc.body;
    const pulled = vi.fn();
    key(h, 'Tab', { preventDefault: pulled });
    expect(pulled).toHaveBeenCalled();
    expect(insideSheet(h)).toBe(true);
  });

  it('Close closes; a tap on the dim backdrop closes; a tap inside the sheet does not', async () => {
    const h = await open();
    scrimOf(h).dispatch('click', { target: el(h) });
    expect(closes).toBe(0);
    scrimOf(h).dispatch('click', { target: scrimOf(h) });
    expect(closes).toBe(1);
    const second = await open();
    el(second).one('mazer-mail__close').click();
    expect(closes).toBe(2);
  });

  it('closing gives focus back to what had it before', async () => {
    const before = doc.createElement('button');
    doc.body.append(before);
    before.focus();
    const h = await open();
    expect(insideSheet(h)).toBe(true);
    h.close();
    expect(active()).toBe(before);
  });
});

describe('mail sheet DOM: the inbox and its actions', () => {
  it('lists the updates, newest first, and only the unread one shows New', async () => {
    const h = await open();
    const items = el(h).byClass('mazer-mail__item');
    expect(items.map((i) => i.dataset.id)).toEqual(['2026-12-08-b', '2026-12-08-a']);
    expect(items.map((i) => i.dataset.unread)).toEqual(['true', 'false']);
    expect(el(h).byClass('mazer-mail__new')).toHaveLength(1);
  });

  it('opening an entry marks it seen (and tells the Menu); opening the inbox alone marks nothing', async () => {
    const h = await open();
    expect(readMailSeen(null).updatesSeenThrough ?? null).toBeNull();
    expect(seenChanges).toBe(0);
    el(h).byClass('mazer-mail__item')[0]!.dispatch('click');
    expect(el(h).one('mazer-mail__news-title').textContent).toBe('Head 2026-12-08-b');
    expect(readMailSeen(null).updatesSeenThrough).toBe('2026-12-08-b');
    expect(seenChanges).toBe(1);
  });

  it('Back returns to the inbox', async () => {
    const h = await open();
    el(h).byClass('mazer-mail__item')[0]!.click();
    el(h).one('mazer-mail__back').click();
    expect(h.sheet.getView()).toBe('inbox');
    expect(el(h).byClass('mazer-mail__item')).toHaveLength(2);
  });

  it('Clear (one) hides that entry on this device only, counts it seen, and says so calmly', async () => {
    const h = await open();
    el(h).byClass('mazer-mail__item')[0]!.click();
    el(h).one('mazer-mail__clear').click();
    expect([...readMailCleared(null)]).toEqual(['2026-12-08-b']);
    expect(el(h).byClass('mazer-mail__item').map((i) => i.dataset.id)).toEqual(['2026-12-08-a']);
    expect(el(h).one('mazer-status-banner__message').textContent).toBe(MAIL_COPY.clearedOne);
    expect(readMailSeen(null).updatesSeenThrough).toBe('2026-12-08-b');
  });

  it('Clear all asks first; Keep them clears nothing; the confirm clears everything and shows the empty state', async () => {
    const h = await open();
    el(h).one('mazer-mail__clear-all').click();
    expect(el(h).one('mazer-mail__confirm-text').textContent).toBe(MAIL_COPY.confirmUpdates);
    expect(readMailCleared(null).size).toBe(0);
    el(h).one('mazer-mail__confirm-no').click();
    expect(readMailCleared(null).size).toBe(0);
    expect(el(h).byClass('mazer-mail__item')).toHaveLength(2);

    el(h).one('mazer-mail__clear-all').click();
    el(h).one('mazer-mail__confirm-yes').click();
    expect([...readMailCleared(null)].sort()).toEqual(['2026-12-08-a', '2026-12-08-b']);
    expect(el(h).byClass('mazer-mail__item')).toHaveLength(0);
    expect(el(h).one('mazer-mail__empty').textContent).toBe(MAIL_COPY.emptyUpdates);
    expect(el(h).one('mazer-status-banner__message').textContent).toBe(MAIL_COPY.clearedAll);
    expect(seenChanges).toBe(1);
  });

  it('never draws red or an error: no error/warning/danger tone, class or banner anywhere in any view', async () => {
    const h = await open();
    const scan = (): void => {
      for (const node of scrimOf(h).all()) {
        expect(node.className).not.toMatch(/error|warning|danger|red/i);
        expect(node.dataset.tone ?? 'info').toMatch(/^(info|success)$/);
      }
    };
    scan();
    el(h).byClass('mazer-mail__item')[0]!.click();
    scan();
    el(h).one('mazer-mail__clear').click();
    scan();
    el(h).one('mazer-mail__clear-all').click();
    scan();
    el(h).one('mazer-mail__confirm-yes').click();
    scan();
  });

  it('a catalog that fails to load is a calm in-flow line, not an error tone', async () => {
    const source = createMailSource({ getScope: () => null, loadCatalog: () => Promise.reject(new Error('offline')) });
    const h = mountMailSheet({ doc: doc as unknown as Document, host: doc.body as unknown as HTMLElement, onClose: () => {}, source });
    await h.sheet.ready();
    await flush();
    expect(el(h).one('mazer-mail__empty').textContent).toBe(MAIL_COPY.loadFailed);
  });
});

describe('mail sheet DOM: first run on a fresh device', () => {
  it('opening an OLDER card first does not relight the entries between it and the newest', async () => {
    const three = [upd('2026-12-08-c'), upd('2026-12-08-b'), upd('2026-12-08-a')];
    const source = createMailSource({ getScope: () => null, loadCatalog: async () => three });
    const h = mountMailSheet({ doc: doc as unknown as Document, host: doc.body as unknown as HTMLElement, onClose: () => {}, source });
    await h.sheet.ready();
    expect(el(h).byClass('mazer-mail__item').map((i) => i.dataset.unread)).toEqual(['true', 'false', 'false']);
    el(h).byClass('mazer-mail__item')[2]!.click();
    el(h).one('mazer-mail__back').click();
    expect(el(h).byClass('mazer-mail__item').map((i) => i.dataset.unread)).toEqual(['true', 'false', 'false']);
    expect(readMailSeen(null).updatesSeenThrough).toBe('2026-12-08-b');
  });
});

describe('mail sheet DOM: Updates / Help tabs (flag on)', () => {
  const radios = (h: MailMountHandle): (FakeElement & { checked: boolean; value: string })[] => (
    el(h).all().filter((n) => n.tagName === 'INPUT') as (FakeElement & { checked: boolean; value: string })[]
  );

  it('tapping Help shows Help AND leaves the Help radio checked (no snap back to Updates)', async () => {
    const h = await open(true);
    const [updates, help] = radios(h);
    expect(updates!.checked).toBe(true);
    help!.dispatch('change');
    expect(el(h).dataset.list).toBe('help');
    expect(help!.checked).toBe(true);
    expect(updates!.checked).toBe(false);
    updates!.dispatch('change');
    expect(el(h).dataset.list).toBe('updates');
    expect(updates!.checked).toBe(true);
    expect(help!.checked).toBe(false);
  });
});

describe('mail sheet CSS: stable head with tabs', () => {
  it('pins one sheet height whenever the Updates / Help tabs are drawn', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/ui/mail/mail.css', 'utf8');
    expect(css).toMatch(/\.mazer-mail:has\(\.mazer-mail__tabs\)\s*\{[^}]*height:\s*min\(100%,\s*520px\)/);
  });
});
