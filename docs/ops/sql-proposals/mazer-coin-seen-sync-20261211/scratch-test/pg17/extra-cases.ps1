# PG17 extra cases for the coin + seen sync proposal, beyond `scratch-pg.mjs pair`:
#   1. check.sql again on a throwaway clone, counting CHECK_PASS lines (pair only reports pass/fail of the file);
#   2. MUTANT: apply.sql with the per-level quota line disabled -> check.sql must FAIL (proves the checks bite);
#   3. rollback with rows present keeps both tables and their rows, drops the functions; re-apply is refused while
#      the kept tables exist; emptying + rollback drops them; a clean re-apply then succeeds;
#   4. two-session race on the last quota slot of a level: with the advisory lock exactly one coin lands; with the
#      lock removed (MUTANT) both land, so the test can see the race it guards against.
# Run from the repo root after scratch-pg.mjs init + build (README, Repeating the PG17 run).
param([string]$Dir = 'C:\ATLAS\tmp\scratch-pg-coinsync-20261211')
$ErrorActionPreference = 'Continue'
$p = 'docs\ops\sql-proposals\mazer-coin-seen-sync-20261211'
$t = "$p\scratch-test\pg17"
$apply = (Resolve-Path "$p\apply.sql").Path
$rollback = (Resolve-Path "$p\rollback.sql").Path
$seed = (Resolve-Path "$t\seed.sql").Path
$check = (Resolve-Path "$t\check.sql").Path
$A = '00000000-0000-0000-0000-0000000000a1'
function Psql($db, $role, $argv) { & node scripts\db-scratch\scratch-pg.mjs psql --dir $Dir --db $db --as $role -- @argv 2>&1 | ForEach-Object { "$_" } }
function Fresh($db) {
  Psql 'postgres' 'scratch_super' @('-c', "drop database if exists $db") | Out-Null
  Psql 'postgres' 'scratch_super' @('-c', "create database $db template stub") | Out-Null
  Psql $db 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $seed) | Out-Null
}
function Mutant($name, $line, $replacement) {
  $src = [IO.File]::ReadAllText($apply)
  if (($src.Split([string[]]@($line), [StringSplitOptions]::None)).Count -ne 2) { throw "mutant line not found exactly once: $line" }
  $out = Join-Path $Dir $name
  [IO.File]::WriteAllText($out, $src.Replace($line, $replacement))
  return $out
}

'=== 1. check.sql on a fresh clone (expect 14 CHECK_PASS, 0 CHECK_FAILED)'
Fresh 'coin_x'
Psql 'coin_x' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
$out = Psql 'coin_x' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $check)
$out | Select-String 'CHECK_PASS|CHECK_FAILED|ERROR' | ForEach-Object { $_.Line -replace '^.*?(CHECK_PASS|CHECK_FAILED|ERROR)', '$1' }
"CHECK_PASS count=$(@($out | Select-String 'CHECK_PASS').Count) CHECK_FAILED count=$(@($out | Select-String 'CHECK_FAILED').Count)"
"rows left after check (expect 0 0): $(Psql 'coin_x' 'postgres' @('-At', '-c', 'select (select count(*) from mazer.mazer_coin_events), (select count(*) from mazer.mazer_seen_markers)'))"

'=== 2. MUTANT quota disabled (expect check.sql to FAIL with CHECK_FAILED on the quota)'
$mq = Mutant 'apply-noquota-mutant.sql' 'if v_used >= v_cap then' 'if false then -- MUTANT: quota removed'
Fresh 'coin_m'
Psql 'coin_m' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $mq) | Out-Null
$m = Psql 'coin_m' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $check)
$m | Select-String 'CHECK_FAILED' | Select-Object -First 1 | ForEach-Object { 'mutant result: ' + ($_.Line -replace '^.*?(CHECK_FAILED[^:]*).*$', '$1') }
if (@($m | Select-String 'CHECK_FAILED').Count -ge 1) { 'PASS  mutant without quota is caught by check.sql' } else { 'FAIL  mutant without quota passed check.sql' }

'=== 3. rollback with rows present'
Fresh 'coin_r'
Psql 'coin_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply) | Out-Null
# JSON goes through a file: Windows PowerShell 5.1 strips embedded double quotes from native arguments.
$w = Join-Path $Dir 'rows-write.sql'
"select set_config('request.jwt.claim.sub','$A',false);`nselect 'balance=' || (mazer.mazer_coin_sync_v1('$A','[{""id"":""L2:1:1""}]') ->> 'balance');`nselect 'markers=' || jsonb_array_length(mazer.mazer_seen_sync_v1('$A','[{""id"":""tip.trail""}]') -> 'markers');" | Set-Content -Encoding ascii $w
Psql 'coin_r' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $w) | Select-Object -Skip 1 | ForEach-Object { "wrote (expect balance=1, markers=1): $_" }
'--- rollback (expect two NOTICE MAZER_COINSYNC_ROLLBACK_KEPT_TABLE rows=1)'
Psql 'coin_r' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', $rollback) | Select-String 'NOTICE|ERROR' | ForEach-Object { $_.Line -replace '^.*?(NOTICE|ERROR)', '$1' }
$q = "select 'coin_rows=' || (select count(*) from mazer.mazer_coin_events) || ' seen_rows=' || (select count(*) from mazer.mazer_seen_markers) || ' functions=' || (select count(*) from pg_proc where pronamespace = 'mazer'::regnamespace and proname like 'mazer_%_v1')"
"after rollback (expect coin_rows=1 seen_rows=1 functions=0): $(Psql 'coin_r' 'postgres' @('-At', '-c', $q))"
'--- re-apply while kept tables exist (expect ERROR MAZER_COINSYNC_PREIMAGE_TABLE_EXISTS)'
Psql 'coin_r' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', $apply) | Select-String 'MAZER_COINSYNC' | ForEach-Object { $_.Line -replace '^.*?(ERROR)', '$1' }
"after refused apply (expect coin_rows=1 seen_rows=1 functions=0): $(Psql 'coin_r' 'postgres' @('-At', '-c', $q))"
'--- empty the kept tables, rollback again, then a clean re-apply'
Psql 'coin_r' 'postgres' @('-q', '-c', 'delete from mazer.mazer_coin_events; delete from mazer.mazer_seen_markers;') | Out-Null
Psql 'coin_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $rollback) | Out-Null
"after second rollback (expect f f): $(Psql 'coin_r' 'postgres' @('-At', '-c', "select to_regclass('mazer.mazer_coin_events') is not null, to_regclass('mazer.mazer_seen_markers') is not null"))"
$re = Psql 'coin_r' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $apply)
if ($LASTEXITCODE -eq 0) { 'PASS  re-apply after a clean rollback succeeds' } else { 'FAIL  re-apply after rollback'; $re }
"after re-apply (expect t t 3): $(Psql 'coin_r' 'postgres' @('-At', '-c', "select to_regclass('mazer.mazer_coin_events') is not null, to_regclass('mazer.mazer_seen_markers') is not null, (select count(*) from pg_proc where pronamespace = 'mazer'::regnamespace and proname like 'mazer_%_v1')"))"

'=== 4. two-session race on the last level-2 quota slot (cap 3, 2 pre-banked)'
$lockLine = "perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_coin_sync_v1:' || v_user_id::text, 0));"
$ml = Mutant 'apply-nolock-mutant.sql' $lockLine 'null; -- MUTANT: advisory lock removed'
foreach ($variant in @(@('LOCKED', $apply, 1), @('MUTANT', $ml, 2))) {
  $name, $file, $want = $variant
  Fresh 'coin_race'
  Psql 'coin_race' 'postgres' @('-q', '-v', 'ON_ERROR_STOP=1', '-f', $file) | Out-Null
  Psql 'coin_race' 'postgres' @('-q', '-c', "insert into mazer.mazer_coin_events (user_id, event_id, level) values ('$A','L2:9:1',2), ('$A','L2:9:2',2)") | Out-Null
  $s1 = Join-Path $Dir 'race-s1.sql'; $s2 = Join-Path $Dir 'race-s2.sql'
  "select set_config('request.jwt.claim.sub','$A',false);`nbegin;`nselect 'S1 ' || (mazer.mazer_coin_sync_v1('$A','[{""id"":""L2:9:3""}]') -> 'results' -> 0 ->> 'status');`nselect pg_sleep(4);`ncommit;" | Set-Content -Encoding ascii $s1
  "select pg_sleep(1.5);`nselect set_config('request.jwt.claim.sub','$A',false);`nselect 'S2 ' || (mazer.mazer_coin_sync_v1('$A','[{""id"":""L2:9:4""}]') -> 'results' -> 0 ->> 'status');" | Set-Content -Encoding ascii $s2
  $j1 = Start-Job -ScriptBlock { param($r, $d, $f) Set-Location $r; & node scripts\db-scratch\scratch-pg.mjs psql --dir $d --db coin_race --as postgres -- -At -f $f 2>&1 | ForEach-Object { "$_" } } -ArgumentList (Get-Location).Path, $Dir, $s1
  $j2 = Start-Job -ScriptBlock { param($r, $d, $f) Set-Location $r; & node scripts\db-scratch\scratch-pg.mjs psql --dir $d --db coin_race --as postgres -- -At -f $f 2>&1 | ForEach-Object { "$_" } } -ArgumentList (Get-Location).Path, $Dir, $s2
  $r1 = Receive-Job -Wait -AutoRemoveJob $j1 | Where-Object { $_ -like 'S1 *' }
  $r2 = Receive-Job -Wait -AutoRemoveJob $j2 | Where-Object { $_ -like 'S2 *' }
  $n = (Psql 'coin_race' 'postgres' @('-At', '-c', "select count(*) from mazer.mazer_coin_events where user_id = '$A' and level = 2")) | Select-Object -First 1
  $newRows = [int]$n - 2
  $verdict = if ($newRows -eq $want) { 'PASS' } else { 'FAIL' }
  "$verdict  $name race: $r1 / $r2 / level-2 rows=$n (expect $(2 + $want))"
}
Psql 'postgres' 'scratch_super' @('-c', 'drop database coin_x') | Out-Null
Psql 'postgres' 'scratch_super' @('-c', 'drop database coin_m') | Out-Null
Psql 'postgres' 'scratch_super' @('-c', 'drop database coin_r') | Out-Null
Psql 'postgres' 'scratch_super' @('-c', 'drop database coin_race') | Out-Null
