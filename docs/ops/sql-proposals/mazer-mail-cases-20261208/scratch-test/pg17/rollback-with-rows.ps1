# PG17: rollback.sql must keep both tables (and their rows) and drop only the eleven functions when rows exist; then the
# owner read files must parse and return the rows, the write templates must run once the id is edited, and a
# second rollback after the rows are removed must drop the tables.
# Run from the repo root after scratch-pg.mjs init + build (see README, Repeating the PG17 run). Uses a throwaway clone database.
param([string]$Dir = 'C:\ATLAS\tmp\scratch-pg-mail-20261208')
$ErrorActionPreference = 'Continue'
$t = 'docs\ops\sql-proposals\mazer-mail-cases-20261208'
function Psql($db, $role, $argv) { & node scripts\db-scratch\scratch-pg.mjs psql --dir $Dir --db $db --as $role -- @argv 2>&1 | ForEach-Object { "$_" } }
Psql 'postgres' 'scratch_super' @('-c', 'drop database if exists mail_rows')
Psql 'postgres' 'scratch_super' @('-c', 'create database mail_rows template stub')
Psql 'mail_rows' 'postgres' @('-f', (Resolve-Path "$t\scratch-test\pg17\seed.sql"))
Psql 'mail_rows' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\apply.sql"))
Psql 'mail_rows' 'postgres' @('-At', '-c', "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',false), mazer.mazer_mail_submit_case_v1('help','keep me','keep-key-0000000001',5000)")
Psql 'mail_rows' 'postgres' @('-At', '-c', "select set_config('request.jwt.claim.sub','',false), mazer.mazer_mail_submit_case_v1('feedback','guest keep','keep-key-0000000002',5000,null,'guest.keep@example.com')")
'--- owner read file (expect 2 open rows: the signed-in one with username player_b1, the guest with email, open_total=2)'
Psql 'mail_rows' 'postgres' @('-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\ops\read-open-cases.sql")) | ForEach-Object { $_ -replace '\d{4}-\d\d-\d\d \S+', '<ts>' -replace 'H-[0-9A-Z]{6}', 'H-<id>' -replace 'F-[0-9A-Z]{6}', 'F-<id>' }
'--- owner intake-volume file (expect guests 1, guest limit 30, signed-in 1, total 2, total limit 90)'
Psql 'mail_rows' 'postgres' @('-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\ops\read-intake-last-hour.sql"))
'--- owner retention-due file (expect nothing due: 0 | 0 | 0 | open guest contacts | open cases)'
Psql 'mail_rows' 'postgres' @('-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\ops\read-retention-due.sql"))
'--- write templates with the placeholder id (expect ERROR MAZER_MAIL_CASE_NOT_FOUND), then with the real ids (close -> resolved with the guest email cleared; reply -> replied)'
Psql 'mail_rows' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\ops\close-case.sql")) | Select-String -Pattern 'ERROR' | ForEach-Object { $_.Line -replace '^.*?ERROR', 'ERROR' }
$guest = (Psql 'mail_rows' 'postgres' @('-At', '-c', "select case_no from mazer.mazer_mail_cases where user_id is null limit 1") | Select-Object -First 1).Trim()
$signed = (Psql 'mail_rows' 'postgres' @('-At', '-c', "select case_no from mazer.mazer_mail_cases where user_id is not null limit 1") | Select-Object -First 1).Trim()
$closeSrc = Resolve-Path "$t\ops\close-case.sql"
$replySrc = Resolve-Path "$t\ops\reply-to-case.sql"
$editedClose = Join-Path $Dir 'close-edited.sql'
$editedReply = Join-Path $Dir 'reply-edited.sql'
(Get-Content -Raw $closeSrc).Replace('H-000000', $guest) | Set-Content -NoNewline -Encoding ascii $editedClose
(Get-Content -Raw $replySrc).Replace('H-000000', $signed) | Set-Content -NoNewline -Encoding ascii $editedReply
Psql 'mail_rows' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $editedClose) | ForEach-Object { $_ -replace '[HF]-[0-9A-Z]{6}', '<case>' }
Psql 'mail_rows' 'postgres' @('-At', '-v', 'ON_ERROR_STOP=1', '-f', $editedReply) | ForEach-Object { $_ -replace '[HF]-[0-9A-Z]{6}', '<case>' }
Remove-Item $editedClose, $editedReply -ErrorAction SilentlyContinue
'--- rollback with rows present (expect NOTICE MAZER_MAIL_ROLLBACK_KEPT_TABLES cases=2 messages=3: the reply template added a team message)'
Psql 'mail_rows' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\rollback.sql"))
'--- after rollback (expect cases=2 messages=3 functions=0)'
Psql 'mail_rows' 'postgres' @('-At', '-c', "select 'cases=' || (select count(*) from mazer.mazer_mail_cases), 'messages=' || (select count(*) from mazer.mazer_mail_messages), 'functions=' || (select count(*) from pg_proc where proname like 'mazer\_mail\_%')")
'--- kept tables are still closed to clients (expect f f) and RLS stays on (expect t)'
Psql 'mail_rows' 'postgres' @('-At', '-F', ' ', '-c', "select has_table_privilege('anon','mazer.mazer_mail_cases','select'), has_table_privilege('authenticated','mazer.mazer_mail_messages','select'), (select relrowsecurity from pg_class where oid='mazer.mazer_mail_cases'::regclass)")
'--- re-apply while the kept tables still have rows (expect ERROR MAZER_MAIL_PREIMAGE_TABLE_EXISTS, nothing changed)'
Psql 'mail_rows' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\apply.sql")) | Select-String -Pattern 'MAZER_MAIL_|ROLLBACK' | ForEach-Object { $_.Line -replace '^.*?(ERROR|NOTICE)', '$1' }
Psql 'mail_rows' 'postgres' @('-At', '-c', "select 'after refused apply: cases=' || (select count(*) from mazer.mazer_mail_cases), 'functions=' || (select count(*) from pg_proc where proname like 'mazer\_mail\_%')")
'--- empty the kept tables, rollback again (expect both tables dropped)'
Psql 'mail_rows' 'postgres' @('-c', 'delete from mazer.mazer_mail_cases')
Psql 'mail_rows' 'postgres' @('-v', 'ON_ERROR_STOP=1', '-f', (Resolve-Path "$t\rollback.sql")) | Select-String -Pattern 'ERROR|KEPT|ORPHAN'
Psql 'mail_rows' 'postgres' @('-At', '-c', "select 'cases_exists=' || (to_regclass('mazer.mazer_mail_cases') is not null), 'messages_exists=' || (to_regclass('mazer.mazer_mail_messages') is not null)")
Psql 'postgres' 'scratch_super' @('-c', 'drop database mail_rows')
