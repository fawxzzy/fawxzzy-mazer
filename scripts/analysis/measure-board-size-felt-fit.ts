// Board size rule felt fit (MAZER-UI-098 rule 3): how many budget levels (2..288) miss their felt window after every base,
// per ladder-test viewport, under a pinned size rule. Compares rules on the same seeds; node, not a phone.
// Run: npx vite-node scripts/analysis/measure-board-size-felt-fit.ts --rule=3 --seeds=4
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { GEOMETRY_BUDGET_SATURATION_LEVEL, LAST_BUDGET_LEVEL, resolveGeometryBudgetTarget, resolveGeometryBudgetBoardFeltPermille, scaleGeometryBudgetFelt } from '../../src/legacy-runtime/legacyGeometryBudget';
import { measurePricedFeltSteps } from '../../src/legacy-runtime/legacyMazeFeltDifficulty';
import { createEmptyLegacyProgressionState, LEGACY_PROGRESSION_MIN_COMPLEXITY, resolveLegacyMazeGenerationProfileForProgression, resolveLegacyProgressionScaleDetail } from '../../src/legacy-runtime/legacyProgression';
import type { LegacyBoardSizeRule } from '../../src/legacy-runtime/legacyBoardScale';

const base = createEmptyLegacyProgressionState().tracks.player;
const trackForLevel = (level: number) => ({ ...base, level: String(level), targetComplexity: Math.min(400, LEGACY_PROGRESSION_MIN_COMPLEXITY + ((level - 1) * 4)) });
const VIEWPORTS = { phone: { width: 390, height: 844, aspectRatio: 23 / 51 }, desktop: { width: 1440, height: 900, aspectRatio: 45 / 27 }, square: { width: 900, height: 900, aspectRatio: 1 } } as const;
const SEEDS = { phone: 3000, desktop: 1000, square: 4000 } as const;
const rule = Number(process.argv.find((a) => a.startsWith('--rule='))?.slice(7) ?? 3) as LegacyBoardSizeRule;
const extraSeeds = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? 1);
for (const [name, viewport] of Object.entries(VIEWPORTS) as [keyof typeof VIEWPORTS, typeof VIEWPORTS[keyof typeof VIEWPORTS]][]) {
  const misses: string[] = [];
  let total = 0;
  for (let level = 2; level <= GEOMETRY_BUDGET_SATURATION_LEVEL; level += 1) {
    const track = trackForLevel(level);
    const { scale, fraction, sizeRule } = resolveLegacyProgressionScaleDetail(50, track, { sizeRule: rule, surface: 'play', viewport: { width: viewport.width, height: viewport.height } });
    for (let k = 0; k < extraSeeds; k += 1) {
      const seed = SEEDS[name] + level + (k * 100003);
      const maze = createLegacyRuntimeMazeForMode('play', scale, seed, resolveLegacyMazeGenerationProfileForProgression(track, { fraction, sizeRule }), { targetComplexity: track.targetComplexity }, viewport.aspectRatio);
      total += 1;
      const target = scaleGeometryBudgetFelt(resolveGeometryBudgetTarget(Math.min(level, LAST_BUDGET_LEVEL))!, resolveGeometryBudgetBoardFeltPermille(scale));
      const dist = maze.generation?.selection?.selectedDistance ?? -1;
      if (dist !== 0) {
        misses.push(`L${level}/s${seed}: scale ${scale} ${maze.width}x${maze.height} felt ${measurePricedFeltSteps(maze)} target ${target} dist ${dist}`);
      }
    }
  }
  console.log(`rule ${rule} ${name}: ${misses.length}/${total} missed`);
  for (const m of misses) { console.log('  ', m); }
}
