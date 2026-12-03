/**
 * Output-identical memo for pure, maze-sized summaries that the production diagnostics publisher recomputes on a timer
 * (MAZER-PERF-018).
 *
 * `publishVisualDiagnostics` runs every `diagnosticsPublishIntervalMs` (1.5 s) plus forced calls at state changes, in
 * production, and walks the whole maze each time (the reveal-order summary and the progression topology metrics: about
 * 3 ms and 2.3 ms per call on a 25x51 board under a 4x CPU throttle, 6.5 ms for the whole publish). The maze, the reveal
 * order and the solution path are replaced, never mutated in place, so between two publishes the inputs are the same
 * objects and the answer is the same numbers.
 *
 * The memo is keyed by the identity of the large input (a WeakMap, so a replaced maze is collectable) and carries a
 * stamp: cheap values that change whenever a field that feeds the result is swapped or resized (array identity and
 * length). A different stamp recomputes. A hit returns a fresh shallow copy, so a caller that edits the result cannot
 * corrupt the next one. Results here are flat records of numbers, strings and booleans.
 *
 * Not covered, by design: a cell flipped inside an existing grid array. Nothing in `src/` does that (mazes are replaced
 * wholesale on a new level), and tests/legacy-runtime/stamped-memo.test.ts pins the stamp rules.
 */
export interface StampedMemo<K extends object, A, V extends object> {
  resolve(key: K, arg: A): V;
  /** How many times `compute` really ran (tests pin this). */
  readonly computeCount: number;
}

export const createStampedMemo = <K extends object, A, V extends object>(
  compute: (key: K, arg: A) => V,
  stamp: (key: K, arg: A) => readonly unknown[]
): StampedMemo<K, A, V> => {
  const entries = new WeakMap<K, { stamp: readonly unknown[]; value: V }>();
  let computeCount = 0;
  return {
    resolve(key, arg) {
      const nextStamp = stamp(key, arg);
      const hit = entries.get(key);
      if (hit && hit.stamp.length === nextStamp.length && hit.stamp.every((value, index) => value === nextStamp[index])) {
        return { ...hit.value };
      }
      const value = compute(key, arg);
      computeCount += 1;
      entries.set(key, { stamp: nextStamp, value });
      return { ...value };
    },
    get computeCount() {
      return computeCount;
    }
  };
};
