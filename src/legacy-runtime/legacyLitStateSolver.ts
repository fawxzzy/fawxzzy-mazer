/**
 * The lit-state solver for Switch levels (keys engine, Zac's picks 2026-12-09, manifest v4 `gatedKeys.proof`).
 *
 * A gated wrap is closed until ITS Switch is lit, and a lit Switch stays lit for the attempt (triggering a lit gate does
 * nothing; Pause > Reset level clears all). The hazard adapter (`maskLegacyBleedGatedCells`) walls every gated wrap for
 * good, which is the right view for "what can the player do before touching anything" but cannot say whether a key
 * behind a Switch can be taken. This solver answers, for any number of Switches and ordered keys: can the level be
 * finished, in which Switch order, and which Switch each key really needs.
 *
 * Why a greedy walk is exact: lighting a Switch only OPENS a wrap and keys block nothing, so the set of tiles the player
 * can stand on only grows. The player is always somewhere in the start's region of the current lit state, so the state
 * is (lit set, next key) and the greedy closure (light every Switch you can reach, take the next key while you can reach
 * it, repeat) reaches the goal exactly when SOME order does. Its lighting order is a witness order.
 * A Switch the closure never lights while its tile exists is deadlocked; `selfLocked` names the ones whose tile is
 * reachable only through the wrap they open themselves (the circular dependency).
 *
 * Pure and deterministic: BFS distances only. Nothing passed in is changed.
 */
import { measureBleedGateDistanceField, resolveLegacyBleedGateHiddenGrid } from './legacyBleedGates';
import { bleedGateKey, type LegacyBleedGate } from './legacyBleedGateState';

interface GridPoint {
  readonly x: number;
  readonly y: number;
}

export interface LitSolverMaze {
  readonly width: number;
  readonly grid: readonly (readonly boolean[])[];
  readonly start: GridPoint;
  readonly goal: GridPoint;
  readonly gates: readonly Pick<LegacyBleedGate, 'axis' | 'line' | 'x' | 'y'>[];
}

export interface LitSolveResult {
  /** True when every key can be taken in order and then the goal reached. */
  readonly solvable: boolean;
  /** Gate indices in the order the witness walk lights them (only the ones it lights). */
  readonly litOrder: readonly number[];
  /** Keys the walk took (== keys.length when solvable). */
  readonly keysTaken: number;
  /** Why it stopped: the next key, the goal, or nothing (solvable). */
  readonly stuck: 'key' | 'goal' | null;
  /** Per key: the gate indices it needs (unreachable with that one gate unlit and every other gate lit). */
  readonly requires: readonly (readonly number[])[];
  /** Gates whose tile exists (reachable with every gate lit) but the walk never lit. */
  readonly deadlocked: readonly number[];
  /** Deadlocked gates whose tile is reachable once that gate's own wrap is open: the circular dependency. */
  readonly selfLocked: readonly number[];
  /** BFS runs spent (cost probe). */
  readonly bfsRuns: number;
}

const index = (width: number, point: GridPoint): number => (point.y * width) + point.x;

export const solveLitState = (maze: LitSolverMaze, keys: readonly GridPoint[]): LitSolveResult => {
  const { width, grid, start, goal, gates } = maze;
  let bfsRuns = 0;
  const reachWith = (litKeys: ReadonlySet<string>): Int32Array => {
    bfsRuns += 1;
    return measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates, litKeys), [start]);
  };
  const lit = new Set<string>();
  const litOrder: number[] = [];
  let next = 0;
  let reach = reachWith(lit);
  for (;;) {
    while (next < keys.length && reach[index(width, keys[next]!)]! >= 0) {
      next += 1;
    }
    const newlyLit = gates
      .map((gate, gateIndex) => ({ gate, gateIndex }))
      .filter(({ gate }) => !lit.has(bleedGateKey(gate)) && reach[index(width, gate)]! >= 0);
    if (newlyLit.length === 0) {
      break;
    }
    for (const { gate, gateIndex } of newlyLit) {
      // Two Switches on one wrap: the first lights it, the second is then already lit (same key), still listed.
      lit.add(bleedGateKey(gate));
      litOrder.push(gateIndex);
    }
    reach = reachWith(lit);
  }
  const keysTaken = next;
  const goalReached = keysTaken === keys.length && reach[index(width, goal)]! >= 0;
  const allKeys = new Set(gates.map((gate) => bleedGateKey(gate)));
  const allLit = reachWith(allKeys);
  const deadlocked: number[] = [];
  const selfLocked: number[] = [];
  gates.forEach((gate, gateIndex) => {
    if (lit.has(bleedGateKey(gate)) || allLit[index(width, gate)]! < 0) return;
    deadlocked.push(gateIndex);
    const withOwn = new Set(lit);
    withOwn.add(bleedGateKey(gate));
    if (reachWith(withOwn)[index(width, gate)]! >= 0) selfLocked.push(gateIndex);
  });
  // Necessity: one gate unlit, every other lit.
  const oneUnlit = gates.map((gate) => {
    const others = new Set(allKeys);
    others.delete(bleedGateKey(gate));
    return reachWith(others);
  });
  const requires = keys.map((key) => (
    gates.map((_, gateIndex) => gateIndex).filter((gateIndex) => oneUnlit[gateIndex]![index(width, key)]! < 0)
  ));
  return {
    solvable: goalReached,
    litOrder,
    keysTaken,
    stuck: goalReached ? null : keysTaken < keys.length ? 'key' : 'goal',
    requires,
    deadlocked,
    selfLocked,
    bfsRuns
  };
};
