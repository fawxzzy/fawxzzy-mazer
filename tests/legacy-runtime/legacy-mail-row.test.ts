import { describe, expect, it } from 'vitest';
import { buildLegacyMenuRows, resolveLegacyMenuRowIds } from '../../src/legacy-runtime/legacyMenuRows';
import { resolveMailSymbolPlan } from '../../src/render/mailArt';

/** Mail row placement (MAZER-MSG-003 walkthrough): absent by default, so the Menus are unchanged. */
describe('mail menu row', () => {
  it('is absent unless asked for', () => {
    expect(resolveLegacyMenuRowIds('main')).not.toContain('mail');
  });

  it('lands at top, after Leaderboard, or above Settings', () => {
    const at = (position: 'top' | 'mid' | 'low') => resolveLegacyMenuRowIds('main', { mailRow: { look: 'tint', position, unread: true } });
    expect(at('top')[0]).toBe('mail');
    const mid = at('mid');
    expect(mid[mid.indexOf('leaderboard') + 1]).toBe('mail');
    const low = at('low');
    expect(low[low.indexOf('settings') - 1]).toBe('mail');
  });

  it('never appears on the pause dropdown', () => {
    expect(resolveLegacyMenuRowIds('play', { mailRow: { look: 'tint', position: 'top', unread: true } })).not.toContain('mail');
  });

  it('carries the look and unread flag on the row item', () => {
    const rows = buildLegacyMenuRows('main', { mailRow: { look: 'dots', position: 'low', unread: false } } as never);
    const item = rows.find((row) => row.id === 'mail');
    expect(item?.mail).toEqual({ look: 'dots', unread: false });
  });

  it('keeps the symbol clear of the Update ready ring', () => {
    const base = { centerX: 100, centerY: 50, size: 40, timeMs: 0, reducedMotion: true, panelOpen: false, openProgress: 0 };
    const right = resolveMailSymbolPlan({ ...base, side: 'right' });
    const left = resolveMailSymbolPlan({ ...base, side: 'left' });
    expect(right.x).toBeGreaterThan(base.centerX);
    expect(left.x).toBeLessThan(base.centerX);
  });
});
