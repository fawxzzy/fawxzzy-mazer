# Keys engine: lock from 30, schedule C, keys behind Switches (2026-12-09)

- WHAT changed: manifest v4 moves the full key lock to level 30 and adds key schedule C (1 key, then +1 at 80, 170, 280, 420, 600, 820). On a level with a Switch, each key is placed behind its Switch by walling one corridor cell that only the lit board gets around; the next Switch goes in that pocket where it fits. A lit-state solver proves every cut board finishable before it is used; otherwise the board keeps ordinary keys.
- WHY it changed: Zac's 2026-12-09 picks (1B 2C 3C). The lab version missed the cut on 30-65% of Switch boards because it only tried cuts that left start and star together and ignored dead-end closets.
- Rule: anything that reads the Switch graph or plans a route must reason about lit state (cell + lit Switch set), and a cut maze is applied once, at the single place the scene takes the maze, never inside a planner.
- Rule: a speedup to a placement planner must keep a plan signature over shipped boards identical, and ship a test that compares the fast path with the slow one on real boards.
- Evidence: tests/legacy-runtime/legacyGatedKeyPlan.test.ts, tests/architecture/hazard-schedule-contract.test.ts, scripts/analysis/gated-key-census.ts (40 seeds per level, phone and laptop; numbers in the product contract amendment and the PR body).
- Status: source proof only; not checked on a real phone.
