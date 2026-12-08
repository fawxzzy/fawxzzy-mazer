import { describe, expect, it } from 'vitest';
import { MAIL_PULSE_MS, resolveMailSymbolPlan } from '../../src/render/mailArt';

const base = { centerX: 100, centerY: 50, openProgress: 0, panelOpen: false, size: 40 };

describe('mail symbol plan', () => {
  it('sits top right, and moves to the top left when the Update-ready ring holds the right', () => {
    const right = resolveMailSymbolPlan(base);
    const left = resolveMailSymbolPlan({ ...base, side: 'left' });
    expect(right.visible).toBe(true);
    expect(right.x).toBeGreaterThan(100);
    expect(left.x).toBeLessThan(100);
    expect(left.y).toBe(right.y);
    expect(right.y).toBeLessThan(50);
  });

  it('hides while the panel is open and fades with the open progress', () => {
    expect(resolveMailSymbolPlan({ ...base, panelOpen: true }).visible).toBe(false);
    expect(resolveMailSymbolPlan({ ...base, openProgress: 0.5 }).alpha).toBeCloseTo(0.5);
    expect(resolveMailSymbolPlan({ ...base, openProgress: 1 }).visible).toBe(false);
  });

  it('pulses once: a 0..1 progress inside the window, none outside or when not asked', () => {
    expect(resolveMailSymbolPlan(base).pulse).toBeNull();
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: null }).pulse).toBeNull();
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: MAIL_PULSE_MS / 2 }).pulse).toBeCloseTo(0.5);
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: MAIL_PULSE_MS + 1 }).pulse).toBeNull();
  });
});
