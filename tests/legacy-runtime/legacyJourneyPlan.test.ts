// planLegacyJourney goal side (owner pick 2026-12-10, option B). Root cause this pins: the goal's side of the cross
// axis used to come from leg-count parity (`legs % 2`), so the 2-leg levels (L4-9) ended the star on the START's side
// (a U-shape) while 1-leg (L1-3) and 3-leg (L10+) levels ended it on the opposite side. The rule is now one line:
// the goal is on the opposite half of the cross axis from the start for EVERY leg count.
import { describe, expect, it } from 'vitest';
import { createSeededRng as createMulberry } from '../../src/domain/rng/seededRng';
import { planLegacyJourney } from '../../src/legacy-runtime/legacyMaze';
import { resolveGeometryBudgetJourneyLegs } from '../../src/legacy-runtime/legacyGeometryBudget';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { createLadderJobInput, PHONE_ASPECT } from '../reset/legacy-hazard-gate-fixture';

// Mulberry32 (a stronger stream than the generator's own LCG, so the sampled plans cover both start sides well).
const rngFor = (seed: number): (() => number) => {
  const rng = createMulberry(seed);
  return () => rng.nextFloat();
};

const BOARDS = [
  { name: 'phone 15x33', width: 15, height: 33 },
  { name: 'phone 25x51', width: 25, height: 51 },
  { name: 'desktop 45x27', width: 45, height: 27 },
  { name: 'square 21x21', width: 21, height: 21 }
] as const;

const crossHalf = (point: { x: number; y: number }, width: number, height: number): 'low' | 'high' => {
  const alongIsY = height >= width;
  const cross = alongIsY ? point.x : point.y;
  const crossSize = alongIsY ? width : height;
  return cross < crossSize / 2 ? 'low' : 'high';
};

const alongHalf = (point: { x: number; y: number }, width: number, height: number): 'low' | 'high' => {
  const alongIsY = height >= width;
  const along = alongIsY ? point.y : point.x;
  const alongSize = alongIsY ? height : width;
  return along < alongSize / 2 ? 'low' : 'high';
};

describe('planLegacyJourney goal side', () => {
  for (const legs of [1, 2, 3, 4]) {
    it(`${legs} leg(s): the goal is on the opposite half of the cross axis from the start, at the far end`, () => {
      for (const board of BOARDS) {
        for (let seed = 1; seed <= 150; seed += 1) {
          const plan = planLegacyJourney(board.width, board.height, legs, rngFor(seed));
          const goal = plan.waypoints[plan.waypoints.length - 1]!;
          expect(plan.waypoints).toHaveLength(legs);
          expect(crossHalf(goal, board.width, board.height), `${board.name} legs ${legs} seed ${seed}`)
            .not.toBe(crossHalf(plan.start, board.width, board.height));
          expect(alongHalf(goal, board.width, board.height), `${board.name} legs ${legs} seed ${seed}`)
            .not.toBe(alongHalf(plan.start, board.width, board.height));
        }
      }
    });
  }

  it('the first waypoint of a 2-leg plan is still on the side opposite the start (the zigzag turn), and the goal shares it', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const plan = planLegacyJourney(15, 33, 2, rngFor(seed));
      const startSide = crossHalf(plan.start, 15, 33);
      expect(crossHalf(plan.waypoints[0]!, 15, 33)).not.toBe(startSide);
      expect(crossHalf(plan.waypoints[1]!, 15, 33)).not.toBe(startSide);
    }
  });

  it('is seeded: the same seed gives the same plan', () => {
    expect(planLegacyJourney(15, 33, 2, rngFor(4242))).toEqual(planLegacyJourney(15, 33, 2, rngFor(4242)));
  });

  it('the ladder uses 1 leg below L4, 2 legs on L4-9 and 3 legs from L10 (the legs this rule is pinned for)', () => {
    expect([1, 2, 3, 4, 5, 9, 10, 11, 600].map(resolveGeometryBudgetJourneyLegs)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
  });
});

describe('real ladder mazes keep start and star on opposite sides', () => {
  // The generator may re-place a goal that cannot stand (span-aware goal, wraps), so the real maze is a share, not a
  // law. Measured 2026-12-10 on the phone board, seeds 1..48: L3-L9 and L12 48 of 48 opposite, L10 47 of 48. Before the
  // change L4, 5, 7 and 9 fell under 80 percent of these 24 seeds (the U-shape); the floor guards that coming back.
  const share = (level: number): number => {
    let opposite = 0;
    const seeds = 24;
    for (let seed = 1; seed <= seeds; seed += 1) {
      const maze = runLegacyMazeGenerationJob(createLadderJobInput(level, PHONE_ASPECT, seed));
      if (crossHalf(maze.start, maze.width, maze.height) !== crossHalf(maze.goal, maze.width, maze.height)) {
        opposite += 1;
      }
    }
    return opposite / seeds;
  };

  for (const level of [3, 4, 5, 7, 9, 10, 12]) {
    it(`L${level}: most mazes end the star on the side opposite the start`, () => {
      expect(share(level)).toBeGreaterThanOrEqual(0.9);
    });
  }
});
