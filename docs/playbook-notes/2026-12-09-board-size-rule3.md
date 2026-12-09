# Board size rule 3: biggest board at level 600, max scale 112 (2026-12-09)

- WHAT changed: size rule 3 is the play board's rule: rule 2's ramp to (level 40, scale 28), then a power-1.5 ease to scale 112 at level 600, held after it, and never above rule 2 before level 250, so levels 1..61 build exactly rule 2's boards on every screen. Phones are held by the 5.5 px tile floor below 112 (390 px phone: 65x145 at the cap), so the bigger top only gives tablets and computers more room (iPad 107x145, laptop and desktop 149x83).
- WHY it changed: owner picks 9D (cap level 600) and 8 (max 112, delegated, with max 100 as the fallback if p90 build time on the largest boards passed about 3 s; measured top p90 is 2.1 s on iPad at level 600, so 112 stays).
- Rule: a size-curve change that must leave early levels alone gets a pin comparing the shipped job input under both rules, not only the curve values (a 0.07 scale difference flipped a 1440x900 grid).
- Rule: re-measure a board-size curve against the felt ladder (misses per viewport) and build time (p90 of the largest boards, share over 2 s), before and after, back to back on one machine. A quadratic ease lost on the felt ladder (48 of 3,444 misses vs 6 for rule 2 and 8 for power 1.5).
- Evidence: tests/reset/legacy-board-size-rule3.test.ts, tests/reset/legacy-geometry-budget-ladder.test.ts, scripts/analysis/measure-board-size-rule.ts, scripts/analysis/measure-board-size-felt-fit.ts; tables in the PR body and docs/PLAYBOOK_NOTES.md.
- Status: source proof only; not checked on a real phone.
