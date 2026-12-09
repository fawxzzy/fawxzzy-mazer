// Board size rule probe (MAZER-UI-098 rule 3): the play board a level really gets on five reference devices (grid, scale,
// tile px) and the node build time of the full play-start generation job (the worker job MenuScene posts).
// Node timing on a desktop CPU, not a phone: use it to compare rules, never as a phone figure.
// Run: npx vite-node scripts/analysis/measure-board-size-rule.ts [--table] [--timing] [--sweep=10] [--seeds=10] [--rule=2]
// --rule pins a size rule (default: the shipped one), so `--table --rule=2` prints the before table from this tree.
import { applyLegacyGridGrowth } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { resolveLegacyBoardDimensions, type LegacyBoardSizeRule } from '../../src/legacy-runtime/legacyBoardScale';
import { runLegacyMazeGenerationJobResponse } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyMenuLayout } from '../../src/legacy-runtime/legacyMenuLayout';
import { createShippedPlayJobInput } from './lib/shardPlacementSweep';

const DEVICES = [
  { name: 'iPhone 390', width: 390, height: 844 },
  { name: 'Android 412', width: 412, height: 915 },
  { name: 'iPad 768', width: 768, height: 1024 },
  { name: 'laptop 1280', width: 1280, height: 720 },
  { name: 'desktop 1920', width: 1920, height: 1080 }
] as const;
const TABLE_LEVELS = [1, 10, 24, 60, 100, 200, 300, 450, 600];
const arg = (name: string, fallback: number): number => {
  const hit = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return hit ? Number(hit.slice(name.length + 3)) : fallback;
};

const ruleArg = process.argv.find((entry) => entry.startsWith('--rule='));
const RULE = ruleArg ? Number(ruleArg.slice(7)) as LegacyBoardSizeRule : undefined;

const board = (level: number, device: typeof DEVICES[number]) => {
  const input = createShippedPlayJobInput(level, device, 11, RULE);
  const base = resolveLegacyBoardDimensions(input.scale, input.aspectRatio);
  const grid = applyLegacyGridGrowth(base, input.profile.gridGrowth ?? { rows: 0, cols: 0 }, input.profile.minGridAxis);
  const tile = resolveLegacyMenuLayout(device.width, device.height, 50, grid.width, grid.height, 'play', {
    browserMobileParity: false, knownCellScale: input.scale, menuActionMode: 'guest', useFloatingTouchControls: true
  }).tileSize;
  return { scale: input.scale, grid: `${grid.width}x${grid.height}`, cells: grid.width * grid.height, tile: Math.round(tile * 10) / 10 };
};

const timeBuild = (level: number, device: typeof DEVICES[number], seed: number): number => {
  const input = createShippedPlayJobInput(level, device, seed, RULE);
  const t0 = performance.now();
  const response = runLegacyMazeGenerationJobResponse(1, input);
  const ms = performance.now() - t0;
  if (!('maze' in response)) {
    throw new Error(`build failed at level ${level} on ${device.name}: ${String((response as { error?: unknown }).error)}`);
  }
  return ms;
};
const quantile = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!);
};

if (process.argv.includes('--table')) {
  for (const device of DEVICES) {
    console.log(device.name.padEnd(13), TABLE_LEVELS.map((level) => {
      const b = board(level, device);
      return `L${level}:${b.grid}@${b.tile}`;
    }).join('  '));
  }
}

if (process.argv.includes('--timing')) {
  const seeds = arg('seeds', 10);
  for (const device of DEVICES) {
    // The three largest boards of the device over the table levels (ties go to the higher level).
    const largest = [...TABLE_LEVELS].map((level) => ({ level, cells: board(level, device).cells }))
      .sort((a, b) => (b.cells - a.cells) || (b.level - a.level)).slice(0, 3);
    for (const { level } of largest) {
      const ms = Array.from({ length: seeds }, (_, index) => timeBuild(level, device, 1000 + (index * 7919)));
      console.log('timing', device.name.padEnd(13), `L${level}`, board(level, device).grid, 'p50', quantile(ms, 0.5), 'p90', quantile(ms, 0.9), 'max', Math.round(Math.max(...ms)));
    }
  }
}

const sweepStep = arg('sweep', 0);
if (sweepStep > 0) {
  for (const device of DEVICES) {
    let over = 0;
    let total = 0;
    let worst = 0;
    for (let level = 1; level <= 600; level += sweepStep) {
      const ms = timeBuild(level, device, 500 + level);
      total += 1;
      worst = Math.max(worst, ms);
      if (ms > 2000) { over += 1; }
    }
    console.log('sweep', device.name.padEnd(13), `levels ${total}`, `over2s ${over}`, `share ${(100 * over / total).toFixed(1)}%`, `worstMs ${Math.round(worst)}`);
  }
}
