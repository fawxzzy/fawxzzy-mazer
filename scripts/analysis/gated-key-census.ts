// Keys behind Switches census (keys engine, manifest v4 `gatedKeys`): on the board a player really gets
// (lib/shardPlacementSweep.ts mirrors MenuScene's play-start job and its hazard install), per level and viewport:
//   - boards that carry a Switch, and how many of those get a key behind it (the hit rate);
//   - every cut board solvable by the lit-state solver and every gated key really guarded by its Switch;
//   - keys shipped on every board (the shard run places the level's full count, cut or not);
//   - every shipped key clear: never on the start, the star, a Switch, a wrap tile or mouth, or another key (the run
//     exits 1 when any board breaks this; review of #813, a key drawn on the star);
//   - board build time (generation + gate controller + key cut + shard run), p50 / p90.
//
//   npx vite-node --script scripts/analysis/gated-key-census.ts -- [--levels=30,60,100,150,250,400]
//     [--hit-levels=110,140] [--seeds=40] [--max-seeds=240] [--out=<file.json>] [--before-module=<path>]
//     [--viewports=phone390:390x844,phone320:320x568,laptop1440:1440x900]
//
// `--levels`: fixed seeds (shardSweepSeed index 0..seeds-1). `--hit-levels`: seeds until `--seeds` Switch boards are
// found (or `--max-seeds` tried). `--before-module`: a module exporting `resolveLegacyGatedKeyCut(maze)` (the one-key
// cut a change replaces), measured on the same Switch boards for the "before" hit-rate column. Seeds are fixed per
// (level, board, index), so a run is reproducible.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { measureBleedGateDistanceField, resolveLegacyBleedGateHiddenGrid } from '../../src/legacy-runtime/legacyBleedGates';
import { bleedGateKey } from '../../src/legacy-runtime/legacyBleedGateState';
import { resolveLegacyGatedKeyReservedCells } from '../../src/legacy-runtime/legacyGatedKeyPlan';
import { applyLegacyGatedKeys, readLegacyGatedKeyPlan, resolveLegacyGatedKeyCount } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { solveLitState } from '../../src/legacy-runtime/legacyLitStateSolver';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import {
  SHARD_SWEEP_VIEWPORTS,
  createShippedPlayJobInput,
  installShardsLikePlay,
  shardSweepSeed,
  type ShardSweepViewport
} from './lib/shardPlacementSweep';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const levelsArg = (name: string, fallback: string): number[] => arg(name, fallback).split(',').filter(Boolean).map(Number);
/** `--viewports=phone390:390x844,phone320:320x568,laptop1440:1440x900` (default: the two sweep viewports). */
const viewportsArg = (): readonly ShardSweepViewport[] => {
  const raw = arg('viewports', '');
  if (raw === '') return SHARD_SWEEP_VIEWPORTS;
  return raw.split(',').filter(Boolean).map((entry) => {
    const [name, size] = entry.split(':');
    const [width, height] = (size ?? '').split('x').map(Number);
    if (!name || !Number.isFinite(width) || !Number.isFinite(height)) throw new Error(`bad --viewports entry: ${entry}`);
    return { name, width: width!, height: height! };
  });
};
const quantile = (values: readonly number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
};
const pct = (n: number, d: number): string => (d === 0 ? '-' : `${Math.round((1000 * n) / d) / 10}%`);

type BeforeCut = (maze: LegacyMazeSnapshot) => unknown;

interface BoardRow {
  readonly level: number;
  readonly board: string;
  readonly seed: number;
  readonly keyCount: number;
  readonly switches: number;
  readonly planned: boolean;
  readonly gatedKeys: number;
  /** Gated keys after the first (each could have its Switch in the previous key's pocket), and how many do. */
  readonly chainable: number;
  readonly chained: number;
  readonly wanted: number;
  readonly solvable: boolean | null;
  readonly guarded: boolean | null;
  readonly shipped: number;
  /** Shipped keys on a reserved cell or on another key (0 = clear). */
  readonly overlap: number;
  readonly status: string;
  readonly beforeHit: boolean | null;
  readonly buildMs: number;
  readonly cutMs: number;
}

const measureBoard = (level: number, viewport: ShardSweepViewport, seed: number, beforeCut: BeforeCut | null): BoardRow => {
  const startedAt = performance.now();
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, seed)) as LegacyMazeSnapshot;
  const cutAt = performance.now();
  const maze = applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level });
  const cutMs = performance.now() - cutAt;
  const { result, run } = installShardsLikePlay(maze, level);
  const buildMs = performance.now() - startedAt;
  const switches = source.bleedGates?.length ?? 0;
  const plan = readLegacyGatedKeyPlan(maze);
  let solvable: boolean | null = null;
  let guarded: boolean | null = null;
  if (plan) {
    const solve = solveLitState({ width: maze.width, grid: maze.grid, start: maze.start, goal: maze.goal, gates: plan.gates }, plan.keys);
    solvable = solve.solvable && solve.deadlocked.length === 0;
    guarded = plan.steps.every((step) => {
      const others = new Set(plan.gates.filter((_, i) => i !== step.gateIndex).map(bleedGateKey));
      const reach = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(plan.grid, plan.gates, others), [maze.start]);
      return reach[(step.key.y * maze.width) + step.key.x]! < 0;
    });
  }
  const reserved = resolveLegacyGatedKeyReservedCells(maze, maze.grid, maze.bleedGates ?? []);
  const keyCells = run.describe().cells.map((cell) => (cell.y * maze.width) + cell.x);
  const overlap = keyCells.filter((cell) => reserved.has(cell)).length + (keyCells.length - new Set(keyCells).size);
  return {
    level,
    board: viewport.name,
    seed,
    keyCount: resolveLegacyGatedKeyCount(level),
    switches,
    planned: plan !== null,
    gatedKeys: plan?.steps.length ?? 0,
    chainable: Math.max(0, (plan?.steps.length ?? 0) - 1),
    chained: plan?.steps.filter((step, j) => j > 0 && step.chained).length ?? 0,
    wanted: plan?.wanted ?? Math.min(switches, resolveLegacyGatedKeyCount(level)),
    solvable,
    guarded,
    shipped: result.status === 'placed' ? result.count : 0,
    overlap,
    status: result.status,
    beforeHit: beforeCut !== null && switches > 0 ? beforeCut(source) !== null : null,
    buildMs,
    cutMs
  };
};

const summarize = (rows: readonly BoardRow[]) => {
  const switchRows = rows.filter((row) => row.switches > 0);
  const planned = switchRows.filter((row) => row.planned);
  const beforeRows = switchRows.filter((row) => row.beforeHit !== null);
  return {
    boards: rows.length,
    keyCount: rows[0]?.keyCount ?? 0,
    switchBoards: switchRows.length,
    multiSwitch: switchRows.filter((row) => row.switches >= 2).length,
    multiGated: switchRows.filter((row) => row.gatedKeys >= 2).length,
    chainable: switchRows.reduce((sum, row) => sum + row.chainable, 0),
    chained: switchRows.reduce((sum, row) => sum + row.chained, 0),
    hit: switchRows.filter((row) => row.gatedKeys > 0).length,
    allWantedGated: switchRows.filter((row) => row.planned && row.gatedKeys === row.wanted).length,
    solvable: planned.filter((row) => row.solvable === true).length,
    guarded: planned.filter((row) => row.guarded === true).length,
    planned: planned.length,
    fullKeys: rows.filter((row) => row.shipped === row.keyCount).length,
    clear: rows.filter((row) => row.overlap === 0).length,
    beforeBoards: beforeRows.length,
    beforeHit: beforeRows.filter((row) => row.beforeHit === true).length,
    buildP50: quantile(rows.map((row) => row.buildMs), 0.5),
    buildP90: quantile(rows.map((row) => row.buildMs), 0.9),
    cutP50: quantile(switchRows.map((row) => row.cutMs), 0.5),
    cutP90: quantile(switchRows.map((row) => row.cutMs), 0.9)
  };
};

const main = async (): Promise<void> => {
  const seeds = Number(arg('seeds', '40'));
  const maxSeeds = Number(arg('max-seeds', '240'));
  const viewports = viewportsArg();
  const beforePath = arg('before-module', '');
  const beforeCut: BeforeCut | null = beforePath === ''
    ? null
    : ((await import(pathToFileURL(resolve(beforePath)).href)) as { resolveLegacyGatedKeyCut: BeforeCut }).resolveLegacyGatedKeyCut;
  const rows: BoardRow[] = [];
  const lines: string[] = [];
  const report = (label: string, level: number, viewport: ShardSweepViewport, set: readonly BoardRow[]): void => {
    const s = summarize(set);
    lines.push([
      label, `L${level}`, viewport.name, `boards ${s.boards}`, `keys ${s.keyCount}`, `Switch ${s.switchBoards}`,
      `multiSwitch ${s.multiSwitch}`, `hit ${s.hit}/${s.switchBoards} (${pct(s.hit, s.switchBoards)})`,
      `multiGated ${s.multiGated}`, `chained ${s.chained}/${s.chainable}`,
      s.beforeBoards > 0 ? `before ${s.beforeHit}/${s.beforeBoards} (${pct(s.beforeHit, s.beforeBoards)})` : 'before -',
      `allWanted ${s.allWantedGated}`, `solvable ${s.solvable}/${s.planned}`, `guarded ${s.guarded}/${s.planned}`,
      `fullKeys ${s.fullKeys}/${s.boards} (${pct(s.fullKeys, s.boards)})`, `clear ${s.clear}/${s.boards}`,
      `build p50 ${s.buildP50.toFixed(0)}ms p90 ${s.buildP90.toFixed(0)}ms`, `cut p50 ${s.cutP50.toFixed(1)}ms p90 ${s.cutP90.toFixed(1)}ms`
    ].join(' | '));
    console.log(lines.at(-1));
  };
  for (const level of levelsArg('levels', '30,60,100,150,250,400')) {
    for (const [boardIndex, viewport] of viewports.entries()) {
      const set: BoardRow[] = [];
      for (let k = 0; k < seeds; k += 1) set.push(measureBoard(level, viewport, shardSweepSeed(level, boardIndex, k), beforeCut));
      rows.push(...set);
      report('fixed', level, viewport, set);
    }
  }
  for (const level of levelsArg('hit-levels', '110,140')) {
    for (const [boardIndex, viewport] of viewports.entries()) {
      const set: BoardRow[] = [];
      for (let k = 0; k < maxSeeds && set.filter((row) => row.switches > 0).length < seeds; k += 1) {
        set.push(measureBoard(level, viewport, shardSweepSeed(level, boardIndex, k), beforeCut));
      }
      rows.push(...set);
      report('hit', level, viewport, set.filter((row) => row.switches > 0));
    }
  }
  const out = arg('out', '');
  if (out !== '') writeFileSync(out, `${JSON.stringify({ lines, rows }, null, 2)}\n`);
  const bad = rows.filter((row) => row.overlap > 0);
  console.log(`overlap boards ${bad.length}/${rows.length}${bad.length > 0 ? ` e.g. ${bad.slice(0, 5).map((row) => `L${row.level} ${row.board} ${row.seed}`).join(', ')}` : ''}`);
  if (bad.length > 0) process.exitCode = 1;
};

void main();
