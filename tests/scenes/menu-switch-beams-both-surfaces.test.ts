import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

// Zac 2026-12-11: "the animation for the switch getting triggered I'm not seeing it on the main menu AI gameplay".
// Root cause: MenuScene passed `beams` to drawLegacyBleedGateLayer only when `this.mode === 'play'`, so the demo walker lit
// Switches (same pass-over) but the light beams to the two openings never drew on the menu. Pin: no mode gate on the beams.
describe('Switch beams draw on both surfaces (play and the main-menu AI demo)', () => {
  const source = readFileSync('src/scenes/MenuScene.ts', 'utf8');
  const start = source.indexOf('drawLegacyBleedGateLayer(this.boardDynamicGraphics, {');
  const end = source.indexOf('});', start);
  const call = source.slice(start, end);

  test('the bleed-gate layer call is found', () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
  });

  test('beams are passed unconditionally with the player colour', () => {
    expect(call).toMatch(/beams: \{ colour: resolvePlayerColour\(/);
    expect(call).not.toMatch(/this\.mode\s*===\s*'play'/);
    expect(call).not.toMatch(/beams:\s*this\./);
  });

  test('the layer docs no longer say the beams are play only', () => {
    const layer = readFileSync('src/render/bleedGateSceneLayer.ts', 'utf8');
    expect(layer).not.toMatch(/\(play only/);
  });
});
