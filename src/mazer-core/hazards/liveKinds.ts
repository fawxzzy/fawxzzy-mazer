/**
 * Which hazard kinds the live game allocates (manifest v3 `liveKinds`). Kept in its own tiny module so the one switch
 * is easy to find, and so tests of the dormant Pulse Gate / Sentry / Hunter machinery can substitute it for their own
 * file with `vi.mock` instead of the production code carrying a test seam.
 *
 * Owner decision 2026-11-25 ("endless progression = locked end tile + collect shards; hazards, gate chains and time
 * pressure do not fit endless"), re-asserted 2026-11-29 after the build-default flip (slice H9, PR 746) put Pulse Gates
 * on the live game at level 10: only the shard is live. The other kinds stay in the code, gated off here.
 * Re-enabling them needs a new signed manifest (v4) as well as an edit to this list.
 */

export type HazardUnitKind = 'pulseGate' | 'sentry' | 'hunter' | 'shard';

export const HAZARD_LIVE_UNIT_KINDS: readonly HazardUnitKind[] = Object.freeze(['shard'] as HazardUnitKind[]);
