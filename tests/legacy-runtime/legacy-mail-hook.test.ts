import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMenuMailHook } from '../../src/legacy-runtime/legacyMailHook';
import { buildLegacyMenuRows, resolveLegacyMenuRowIds } from '../../src/legacy-runtime/legacyMenuRows';
import { resetMailClearedMemory, addMailCleared } from '../../src/ui/mail/mailClearedStorage';
import { readMailSeen, resetMailSeenMemory, writeMailSeen } from '../../src/ui/mail/mailSeenStorage';
import type { MailUpdateEntry } from '../../src/ui/mail/mailTypes';

const upd = (id: string, notable = false): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: 'h', lines: ['l'], ...(notable ? { notable: true } : {}) });
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

beforeEach(() => { resetMailClearedMemory(); resetMailSeenMemory(); });

describe('menu mail hook', () => {
  it('is calm until the lazily loaded catalog says something is unread, then raises onChanged', async () => {
    const onChanged = vi.fn();
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: async () => [upd('2026-12-08-a')], onChanged });
    expect(hook.row()).toEqual({ unread: false });
    expect(hook.symbol()).toBe(false);
    hook.activate();
    await flush();
    expect(hook.row()).toEqual({ unread: true });
    expect(hook.symbol()).toBe(true);
    expect(onChanged).toHaveBeenCalled();
  });

  it('a catalog that fails to load is caught: no symbol, no throw', async () => {
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: () => Promise.reject(new Error('offline')), onChanged: vi.fn() });
    expect(() => hook.activate()).not.toThrow();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });
  });

  it('a cleared update never counts as unread', async () => {
    addMailCleared('acct', ['2026-12-08-a']);
    const hook = createMenuMailHook({ getScope: () => 'acct', loadCatalog: async () => [upd('2026-12-08-a')], onChanged: vi.fn() });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(false);
  });

  it('pulses once for a notable update, and never under reduced motion', async () => {
    const make = (reduced: boolean) => createMenuMailHook({ getScope: () => null, loadCatalog: async () => [upd('2026-12-08-a', true)], onChanged: vi.fn(), prefersReducedMotion: () => reduced });
    const calm = make(true);
    calm.activate();
    await flush();
    expect(calm.pulseStart(1000)).toBeNull();
    expect(readMailSeen(null).updatePulsedThrough ?? null).toBeNull();

    const hook = make(false);
    hook.activate();
    await flush();
    expect(hook.pulseStart(1000)).toBe(1000);
    expect(hook.pulseStart(1500)).toBe(1000);
    expect(readMailSeen(null).updatePulsedThrough).toBe('2026-12-08-a');
    const later = make(false);
    later.activate();
    await flush();
    expect(later.pulseStart(9000)).toBeNull();
  });

  it('opens the sheet through the lazy mount and recomputes when it closes', async () => {
    const close = vi.fn();
    let onClose: () => void = () => undefined;
    const loadMount = vi.fn(async () => ({ mountMailSheet: (o: { onClose: () => void }) => { onClose = o.onClose; return { close, isClosed: () => false, scrim: {} as HTMLElement, sheet: {} as never }; } }));
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: async () => [], loadMount, onChanged: vi.fn() });
    expect(hook.open()).toBe(true);
    expect(hook.open()).toBe(false);
    await flush();
    expect(hook.isOpen()).toBe(true);
    onClose();
    expect(hook.isOpen()).toBe(false);
    hook.destroy();
  });
});

describe('Mail row in the main dropdown', () => {
  const base = { soundEnabled: true };
  it('sits on the bare main dropdown only, under Update ready', () => {
    expect(resolveLegacyMenuRowIds('main', base)).not.toContain('mail');
    expect(resolveLegacyMenuRowIds('main', { ...base, mailRow: { unread: false } })).toContain('mail');
    expect(resolveLegacyMenuRowIds('play', { ...base, mailRow: { unread: true } })).not.toContain('mail');
    const ids = resolveLegacyMenuRowIds('main', { ...base, mailRow: { unread: true }, updateReady: true });
    expect(ids[0]).toBe('update');
    expect(ids[1]).toBe('mail');
  });

  it('carries the unread flag on the built row', () => {
    const rows = buildLegacyMenuRows('main', { ...base, mailRow: { unread: true } });
    expect(rows.find((r) => r.id === 'mail')).toMatchObject({ label: 'Mail', mail: { unread: true } });
  });
});

describe('menu mail hook: a sign-in or sign-out after create', () => {
  it('recomputes the envelope and Mail row when getScope changes, with no scene create and no sheet close, and back', async () => {
    // Guest has read it; the signed-in account has not.
    writeMailSeen(null, { updatesSeenThrough: '2026-12-08-a' });
    let scope: string | null = null;
    const onChanged = vi.fn();
    const hook = createMenuMailHook({ getScope: () => scope, loadCatalog: async () => [upd('2026-12-08-a')], onChanged });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });

    scope = 'acct-1';
    hook.row(); // the Menu asks again on its next frame; this is what notices the new account
    await flush();
    expect(hook.symbol()).toBe(true);
    expect(hook.row()).toEqual({ unread: true });
    expect(onChanged).toHaveBeenCalled();
    expect(hook.isOpen()).toBe(false);

    scope = null;
    hook.symbol();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });
  });
});
