# Mazer coin balance + first-time "seen" set: account sync design (2026-12-11)

Status: **design + SQL proposal, scratch-tested, NOT applied.** Nothing in production changed. The SQL needs an
independent review and Zac's yes on the exact sha256 before any apply (docs/ops/MAZER-SQL-CHANGE-PROCESS.md).

Owner decision behind it (Zac, 2026-12-11): "coin balance sync to account, approved, follow account not device yes".

- SQL proposal + evidence: `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/` (README has the hashes and run steps).
- Contracts it implements: `docs/architecture/MAZER-OFFLINE-SYNC-CONTRACT.md` (coin = append-only event ledger with
  client event ids, balance derived, union-by-id merge, l.98-116) and the economy draft
  `docs/research/MAZER_ECONOMY_AND_ENTITLEMENT_CONTRACT_DRAFT.md` (coins earned by play only, never sold, l.45; local
  balance is a cache until reconciled, l.89-90). The offline contract says it authorizes no new tables (l.198); this
  proposal is the separate, owner-approved step that adds them.

## 1. What exists today (persistence map)

Coins are not on main yet. They live in the coin lab branch (worktree `mazer-coins-20261211`, unpushed); file:line
below is from that branch. Everything else is origin/main fc1547d8.

| Thing | Where it lives now | Evidence |
|---|---|---|
| Coin record | `localStorage` key `mazer.coins.v1:<scope>`: `{v:1, base, ledger[{id, kind:'grant', amount, level, seq}], levels{L:count}, seq}`; ledger folds into `base` past 400 entries | lab `src/legacy-runtime/legacyCoinStore.ts` |
| Coin id / amount | `L<level>:<mazeSeed>:<cell>`, amount 1, banked once per id | lab `legacyCoinRun.ts` |
| Coins per level | min(unbanked planned, plan size - levelCount); curves gentle / steady (default) / generous, first level 2, absolute cap 30, max 12% of floor cells | lab `legacyCoinPlan.ts:64-77` |
| Coins on reset | not cleared (only the first-time key is) | lab `legacyProgressionResetFlow.ts:128-129` |
| First-time record | `localStorage` key `mazer.firsttime.seen.v1:<scope>`, entries `<cardId>`, `met/<cardId>`, `guide-viewed/<rowId>`, each `{revision, count, firstAckedAt, lastAckedAt}` | `src/legacy-runtime/legacyFirstTimeStore.ts` |
| First-time guest merge on sign-in | union into the account record (max revision/count, min first, max last); guest record kept | `legacyFirstTimeStore.ts:91-123`, `legacyFirstTimeSceneSession.ts:62-81` |
| First-time on reset | key removed | `legacyProgressionResetFlow.ts:121-130` (line 129), applied at `MenuScene.ts:15197` |
| Progression (server) | `mazer.mazer_progression_states` read at `legacyRemoteProgression.ts:403`; completions via RPC `mazer_complete_level` (`:1276`) | |
| Completion outbox | `mazer.remote-completion-outbox.v1:<scope>` (`legacyRemoteProgression.ts:76`), idempotent by clientRunId (`:970`), flush `:1344`, 40001 retry `:1567-1570`; no timer/backoff | |
| Sync triggers | boot (`main.ts:330` -> R`:619`), hydrate (`MenuScene.ts:15466` -> R`:761`), after a completion (`MenuScene.ts:15827`), `online` event (`MenuScene.ts:15924-15958`, `legacyOfflineCompletionFlush.ts:76-79`) | |
| Settings sync | whole JSON with CAS on `revision`, 240 ms debounce (`MenuScene.ts:15240` -> R`:1947`, conflict R`:2020-2033`) | |
| Server reset | `mazer_reset_progression` writes only progression + AI progression (`supabase/migrations/20260824170159_mazer_master_runtime_contracts.sql:637-766`); live body md5 `ee35f511fc230d53067f854e58292a0d` | preimage 2026-12-11 |
| Sign-out | user-scoped stores kept on the device; scope flips to guest (`legacyAuth.ts:821`, `:1070/:1081`) | |
| Guest progression on sign-in | adopted only when the account has no cycles (`legacyRemoteProgression.ts:521-525`) | |

Live database facts (read-only preimage 2026-12-11T21:09Z, `preimage/pack/`): no coin or seen objects exist; `mazer`
tables are owned by `postgres`, user tables have RLS forced; the runner `postgres` is not superuser and has BYPASSRLS;
function ACL pattern `{postgres=X, authenticated=X}`; PG 17.6, collation en_US.UTF-8.

## 2. Proposed objects (all new; nothing existing altered)

| Object | Purpose |
|---|---|
| `mazer.mazer_coin_events` | Append-only grant ledger. PK `(user_id, event_id)`; `event_id` must match `^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$` (canonical, no leading zeros) and its `L<level>` prefix must equal `level`; `kind='grant'`, `amount=1`, `level>=2`, `client_seq` (hint), `created_at`. FK to `auth.users` on delete cascade. |
| `mazer.mazer_seen_markers` | Grow-only marker set. PK `(user_id, marker_id)`; id `^(met/|guide-viewed/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` (camelCase allowed for hazard guide rows like `pulseGate`); `revision` 1..1000; `first_seen_at`, `updated_at`. FK cascade. |
| `mazer.mazer_coin_sync_v1(p_expected_user_id uuid, p_events jsonb) -> jsonb` | Push grants `[{id, seq?}]`. Returns `{balance, player_level, levels{L:n for touched levels}, results[{id,status}]}` positionally. |
| `mazer.mazer_coin_state_v1(p_expected_user_id uuid) -> jsonb` | Pull `{balance, levels{L:n}}`. |
| `mazer.mazer_seen_sync_v1(p_expected_user_id uuid, p_markers jsonb) -> jsonb` | Push `[{id, revision?}]`; `[]` = pull. Returns `{markers[{id,revision}], results[{id,status}]}`. |

Access: clients get **no** table privilege and RLS is on with **no** policy, so direct reads/writes are denied twice.
Only the three SECURITY DEFINER functions (`search_path ''`, owner `postgres`, execute for `authenticated` only; not
`anon`, not `service_role`) touch the tables. `service_role` may SELECT for support reads. The user id comes only from
`auth.uid()`; a mismatched `p_expected_user_id` raises 28000 (same contract as `mazer_complete_level`), so an outbox
queued under account A can never credit account B after an account switch.

Why the balance is not a column: a stored absolute total lets one device overwrite another's earnings (the endless
checkpoint store says "never store raw client totals", `docs/architecture/MAZER-ENDLESS-CHECKPOINT-STORE.md:52`). A
ledger with per-account unique ids makes every retry, replay and two-device merge exact.

## 3. Idempotency

- Coin id is the idempotency key, unique per account (not global: one account cannot block another's id). A replayed
  id answers `duplicate` and changes nothing; a duplicate inside one batch is caught too (tested).
- Status precedence per event: `invalid` (shape, level < 2) -> `duplicate` -> `level_ahead` -> `rate_limited` ->
  `quota` -> `applied`. Duplicate comes first so a retry of an already-banked coin is always "done", whatever limits
  say now.
- Seen markers are idempotent by construction: under the per-user lock the function reads the row, then either
  inserts it (`added`, or `limit` past 512) or raises it (`raised` when the new revision is higher, else `unchanged`).
  The insert itself is `on conflict do update set revision = greatest(old, new)`, so even without the lock a race
  could only keep the higher revision, never fail or lower it.
- Invalid entries are never echoed back (results are positional) and nothing is written for them.

## 4. Offline and merge rules

- Coins: each device keeps its local ledger (the lab store) plus a **coin outbox** of grant ids not yet acknowledged.
  Merge = union by id on the server; balance shown signed-in = server balance + local unacknowledged grants. Two
  devices offline on the same level: the per-level quota is enforced at sync time under a per-user advisory lock, so
  the union can never exceed the level cap; the loser's extra coin answers `quota` and is dropped from the outbox and
  the local ledger (the player sees the balance settle to the server number).
- Ordering: `client_seq` is stored as a hint only; grants are commutative (no spends exist), so order does not change
  the balance. When spends arrive (ECON-001), the contract's "spends held if balance would go negative" rule needs a
  v2 RPC; this table already has `kind` for that.
- Seen: union by id, revision = max, never removes. Push on change (debounced), pull at hydrate, merge locally as union
  with the same max/min rules the store already uses for guest merge. The server keeps only `revision` and
  `first_seen_at` (the pull returns both); `count` and `lastAckedAt` stay device-local, because nothing on screen reads
  them across devices. A pulled marker merges as revision = max, firstAckedAt = min(local, server first_seen_at).

## 5. Reset semantics

Server reset (`mazer_reset_progression`) only touches progression tables, so coins and markers survive it by
construction; this proposal does not change the reset function.

**Recommendation (A): reset keeps the coin balance AND the per-level quota.** Coins already banked on level L stay
banked, so replaying L after a reset shows only the coins not yet collected there. This makes reset farm-proof (reset
then replay cannot mint coins) and matches the lab, which already keeps coins on reset.

Alternatives, and why they lose:
- B. Keep the balance, reset the quota: every reset re-opens every level's coins, an unlimited farm (reset is free and
  instant). Needs a reset epoch column and makes the server cap meaningless.
- C. Wipe coins on reset: destroys earned currency the player did not ask to lose, contradicts "coins earned by play"
  being durable, and the lab does not do it.

Side effect to know: after a reset the account's `player_level` drops to 1, so coins still queued for higher levels
answer `level_ahead` and wait until the player reaches that level again. The client should flush the coin outbox
before calling reset (the reset flow is already server-first) to keep that window tiny.

Seen markers: **recommend markers survive reset for signed-in players** (cards are "what the player has learned", not
progress). That needs a client change: drop the line-129 removal of the first-time key for signed-in scopes. A guest
reset stays as today (local only). This conflicts with the first-time cards spec D7 ("reset clears") and so is an open
decision below.

## 6. Sign-out to guest, sign-in from guest

- Sign-out: the account's local caches (coin store, coin outbox, first-time record) stay under the user scope on the
  device, as today; the scope flips to guest, which has its own local store. Nothing is sent after sign-out (the RPCs
  refuse without a session, and refuse another user's id).
- Sign-in, seen: keep today's union of the guest record into the account record, then push the union.
- Sign-in, coins (**recommend MOVE, gated like progression**): guest coins move into the account outbox only when the
  guest progression is adopted (same rule as `legacyRemoteProgression.ts:521-525`: account has no cycles). Otherwise
  they stay on the guest scope. Moving (not copying) means the same guest coins cannot be credited to two accounts on
  a shared device. The server re-checks every moved coin (`level_ahead`, quota), so a guest who claims coins on levels
  the account never reached gets nothing.

## 7. Abuse limits (server, authoritative; the client guard stays as the first line)

| Limit | Value | Answer |
|---|---|---|
| One coin per id per account | PK | `duplicate` |
| Coins per level | least(30, round(3 + 2.2*sqrt(L-2))) = the lab's "generous" curve, the largest curve, so no real board's coin is ever refused | `quota` |
| Level must be reached | L <= `mazer_progression_states.player_level` (no row = 1); coins start at L2 | `level_ahead` (retryable) |
| Daily grants | 3000 per account per rolling 24 h | `rate_limited` (retryable) |
| Request size | <= 100 events / 200 markers and <= 16384 bytes JSON per call | 22023 error, nothing written |
| Markers per account | 512 | `limit` |
| Concurrency | `pg_advisory_xact_lock` per user per function; two-session race tested (one slot, one winner; with the lock removed both win) | |

Known limit: the server does not know the maze, so it cannot check that a cell holds a coin or enforce the 12%
board-share cap; a modified client can still claim up to the level envelope on levels it has reached (at most ~30 per
level). Acceptable while coins buy nothing (ECON-001 unsigned); a recipe-verified grant is the upgrade path.

## 8. Privacy

No PII is added: coin ids hold a level, a maze seed and a cell index; markers hold registry ids. No IP, device id,
user agent, email or free text. Rows are deleted with the account (FK cascade). Error messages never echo payloads.
The privacy/data page should mention "coin balance and tutorial progress are saved to your account" when shipped.

## 9. Rollback plan

1. Client first: ship behind a flag; turning the flag off stops all calls (local stores keep working).
2. `rollback.sql`: drops the three functions (sync stops), drops each table **only if empty**; a table with rows is
   kept (still unreachable by clients) with NOTICE `MAZER_COINSYNC_ROLLBACK_KEPT_TABLE`. Deleting kept player data is
   a separate owner decision. Tested: rows kept, functions gone, re-apply refused while kept tables exist, empty +
   rollback drops them, clean re-apply works.
3. Clients must treat "function does not exist" (PGRST202 / 42883) as "sync unavailable": keep the outbox, back off,
   never clear local coins.

## 10. Client sync shape (design only, no code in this lane)

- **Modules:** `legacyCoinSync.ts` (outbox + flush + apply server state to the coin store) and `legacyFirstTimeSync.ts`
  (push/pull + union), both behind one `legacyAccountSync` flag; network calls go through the existing remote
  progression client; stores stay pure (no network inside `legacyCoinStore` / `legacyFirstTimeStore`).
- **Coin outbox:** key `mazer.coins.outbox.v1:<scope>`, entries `{id, seq}`, enqueue on bank (idempotent by id), cap
  2000 (oldest `invalid`/`quota` answers dropped first; never drop an unanswered grant silently, log it).
- **Flush order and triggers:** same triggers as the completion outbox (boot, hydrate, after a completion, `online`),
  always **after** the completion outbox flush so `player_level` is current; batches of 100.
- **Per-status handling:** `applied`/`duplicate` -> remove from outbox; `quota`/`invalid` -> remove and drop the local
  grant (balance settles to server); `level_ahead`/`rate_limited` -> keep, retry next trigger.
- **Retry/backoff:** exponential 2 s -> 5 min with jitter on network/5xx/40001; 28000 -> stop and re-resolve the
  session (never retry under another account); missing function -> sync off until next boot.
- **Conflict policy:** server balance + unacknowledged local grants is the displayed balance; server `levels` counts
  replace local `levels` when higher (so another device's banked coins are hidden on this device's board).
- **Seen:** push changed markers debounced (~1 s, like settings), pull at hydrate with `[]`, union locally.

## 10b. Accepted deviations (recorded after the independent review, 2026-12-11)

- **RLS enabled, not forced.** The older mazer user tables force RLS. These tables have no client privilege at all and
  the only writer is the owner's SECURITY DEFINER code; forcing would make that code depend on the runner keeping
  BYPASSRLS. The apply postcondition aborts if a client role gains any table privilege or a policy appears.
- **Coin id instead of a UUID `clientEventId`.** `docs/architecture/MAZER-OFFLINE-SYNC-CONTRACT.md:114` asks for a
  client UUID per outbox entry plus a schema `version`. A coin's natural id (`L<level>:<seed>:<cell>`) is used instead
  because it is deterministic: two devices banking the same coin produce the same id, which is what makes the union
  exact; a random UUID per device would double-credit. The version lives in the RPC name (`_v1`) and the outbox key
  (`.v1`). The contract should gain a line allowing a deterministic natural key when it is stable across devices.
- **`authenticated` includes Supabase anonymous users and Fitness/Web accounts** (one shared auth project). Any such
  session can call the RPCs for its own id only: it can bank coins only on levels its own `player_level` allows (no
  progression row = level 1 = nothing bankable) and write at most 512 markers. Exposure: a few small rows per account;
  no read or write of anyone else's data (tested).
- **Rollback dead end.** After a rollback that kept tables with rows, apply.sql refuses forever
  (`MAZER_COINSYNC_PREIMAGE_TABLE_EXISTS`, tested). The way forward is a separate functions-only re-create file
  (the function section of apply.sql plus a preflight that requires the kept tables), written and scratch-tested
  only if that rollback ever happens.
- **No call budget for no-write calls.** A batch of only duplicate / invalid / level_ahead events writes nothing and is
  not counted against the daily cap. Each call is bounded (<= 100 events, <= 16 KB, index lookups, 3 s lock wait, 15 s
  statement cap at apply time; the function sets lock_timeout 3s), and PostgREST rate limits sit in front. A per-call
  budget is the upgrade path if abuse is seen.
- **Lock window on `auth.users`** (measured on PG17 scratch): apply holds SHARE ROW EXCLUSIVE until commit (blocks
  auth.users row writes such as sign-up and sign-in timestamps for Fitness and Web too); rollback's table drop holds
  ACCESS EXCLUSIVE (blocks reads too). Both last milliseconds once granted and give up after 3 s queued. Run either in
  a low-traffic window right after a fresh waiting-locks read.

- **Canonical coin ids only.** Seed and cell must be written without leading zeros (`0` or `[1-9]...`), as the level
  already was, so `L2:1:1`, `L2:01:1` and `L2:001:01` cannot bank three copies of one coin (scratch check + mutant).
  The lab id builder (`legacyCoinPlan.ts:202`, `` `L${level}:${mazeSeed}:${index}` `` with `mazeSeed = seed >>> 0` and
  an integer cell index) always emits the canonical form, so no real client id is refused.
- **Unreachable on-conflict branch.** The seen insert's `on conflict do update` (apply.sql, seen function) cannot fire
  while the per-user advisory lock is held, because the row was just read as absent. It stays as a defence in depth
  if the lock is ever removed.
- **PostgreSQL 17.6 on production, 17.9 on scratch.** Minor releases of 17 share catalog and SQL semantics; nothing
  here uses a feature changed between them. The fresh preimage records the live version again.

## 11. OPEN DECISIONS (Zac)

1. **Seen markers on reset.** Recommend: survive reset for signed-in players (spec D7 says reset clears). If cleared
   is wanted, add a v2 "clear my markers" RPC instead.
2. **"Show tips again".** Monotonic server markers conflict with replaying cards. Recommend A: a device-local replay
   override (no server change). B: a server clear RPC (more surface, cross-device replays).
3. **Guest coins on sign-in.** Recommend MOVE only when guest progression is adopted (section 6). Alternative: never
   move guest coins (simplest, players lose pre-sign-in coins).
4. **Numbers:** daily cap 3000 and the per-level envelope (generous curve, cap 30). The numbers are not displayed,
   but players can feel them: a `quota` answer drops the local grant (section 10), so a player whose devices bank
   more coins on one level than the envelope allows (for example two devices with different maze seeds for the same
   level) sees the balance settle down to the server number after sync. The generous curve keeps this rare for one
   device. Recommend as proposed.
5. **Coin reset semantics.** Recommend A (keep balance and quota).

## 12. Risks

- The server cap is an envelope, not the exact client plan (no maze on the server); see section 7.
- `level_ahead` coins after a reset wait until the level is re-reached.
- Every behaviour here needs client work (outbox, flush, sign-in move, reset change); until it ships the tables stay
  empty.
- Independent review: first pass HOLD, second pass PASS at 91c7dc07 with 6 P3 notes, all fixed after it (section 10b,
  proposal README). The apply hash changed with the canonical-id fix, so the owner box must name the final hash.
- The apply and the rollback each briefly lock `auth.users`, which Fitness and Web share (section 10b).
