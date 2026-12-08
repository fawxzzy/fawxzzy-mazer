// PG17 flow test for the Help notify proposal: real sessions, real runner role (postgres, NOT a superuser).
// Run from the repo root after scratch-pg.mjs init + build (README, Repeating the runs):
//   node docs/ops/sql-proposals/mazer-help-notify-20261207/scratch-test/pg17/flow-test.mjs --dir <scratch dir>
// Parts:
//  A. Claim race, same row. Session A opens a transaction, claims, holds 2 s, commits. Session B claims the same
//     row while A's transaction is open (marker-lock handshake 888/777 as in mazer-help-requests-20261126).
//     LOCKED (apply.sql as proposed): B waits until A commits, then answers skip/in_progress; attempts end at 1.
//     MUTANT (advisory lock AND "for update" removed): B also answers claimed (two emails); attempts end at 2.
//  B. Claim race, hour cap. 9 emails sent in the last hour; A claims row X (holds 2 s), B claims row Y.
//     LOCKED: B waits on the notify advisory lock, counts A's in-flight row and answers capped (10 max).
//     MUTANT (advisory lock removed, "for update" kept): B counts only 9 and is claimed too (11 in the hour).
//  C. Step 2 as the runner: apply-trigger.sql refused without the Vault secret; with a throwaway TEST value
//     (not a real secret) it runs twice -> one trigger, one job; a v2 insert queues exactly one call with body
//     {"id"} only and the signed headers x-mazer-notify-ts + x-mazer-notify-sig (the sig re-computed here with
//     node:crypto; the TEST value never in the call); a failing http_post never fails the insert; the sweep re-signs;
//     kill switch; rollback.sql with rows keeps the data, v2 (still saving) and v1; re-apply and rollback-again
//     refused; rollback-v2-cleanup.sql with rows keeps the columns (notice), v1 still saves; cleanup-again refused.
//  D. rollback.sql with 0 rows, then a v2 call still saves; cleanup before rollback refused; cleanup with 0 rows drops
//     the columns and apply.sql runs again; apply.sql refused (PREIMAGE_MISSING_HMAC) when the runner cannot
//     execute extensions.hmac.
// Exit 0 only when every LOCKED trial passes, every MUTANT trial shows the failure, and parts C and D pass.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const dir = argv[argv.indexOf('--dir') + 1];
if (!dir || argv.indexOf('--dir') < 0) { console.error('usage: flow-test.mjs --dir <scratch dir>'); process.exit(2); }
const pack = 'docs/ops/sql-proposals/mazer-help-notify-20261207';
const applyPath = path.resolve(pack, 'apply.sql');
const triggerPath = path.resolve(pack, 'apply-trigger.sql');
const killPath = path.resolve(pack, 'rollback-trigger.sql');
const rollbackPath = path.resolve(pack, 'rollback.sql');
const cleanupPath = path.resolve(pack, 'rollback-v2-cleanup.sql');
const V2 = 'mazer.mazer_submit_help_request_v2(text,text,text,text,integer,text,text,boolean,text)';
// Throwaway TEST value stored in the stand-in Vault (not a secret); used here only to re-compute signatures.
const TEST_KEY = 'pg17-scratch-test-value';
const seedPath = path.resolve(pack, 'scratch-test/pg17/seed.sql');
const apply = fs.readFileSync(applyPath, 'utf8').replace(/\r\n/g, '\n');
const ADVISORY = "  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_help_notify', 0));\n";
const FOR_UPDATE = '  select h.* into v_row from mazer.mazer_help_requests h where h.id = p_id for update;\n';
for (const [name, text] of [['advisory lock line', ADVISORY], ['for update line', FOR_UPDATE]]) {
  if (apply.split(text).length !== 2) { console.error(`${name} not found exactly once in apply.sql`); process.exit(2); }
}
const mutantNoLocks = path.join(dir, 'apply-mutant-nolocks.sql');
const mutantNoAdvisory = path.join(dir, 'apply-mutant-noadvisory.sql');
fs.writeFileSync(mutantNoLocks, apply.replace(ADVISORY, '  null; -- MUTANT: advisory lock removed\n').replace(FOR_UPDATE, FOR_UPDATE.replace(' for update;', '; -- MUTANT: no row lock')));
fs.writeFileSync(mutantNoAdvisory, apply.replace(ADVISORY, '  null; -- MUTANT: advisory lock removed\n'));

const psql = (db, role, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['scripts/db-scratch/scratch-pg.mjs', 'psql', '--dir', dir, '--db', db, '--as', role, '--', ...args]);
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => resolve({ code, out: out.replace(/\r/g, '') }));
});
const must = async (label, promise) => { const r = await promise; if (r.code !== 0) { console.error(`SETUP FAILED ${label}\n${r.out}`); process.exit(2); } return r; };
const q = async (db, sql) => (await must(sql.slice(0, 60), psql(db, 'postgres', ['-q', '-A', '-t', '-c', sql]))).out.trim();
const fresh = async (db, file) => {
  await must('drop', psql('postgres', 'scratch_super', ['-q', '-c', `drop database if exists ${db} with (force)`]));
  await must('clone', psql('postgres', 'scratch_super', ['-q', '-c', `create database ${db} template stub owner postgres`]));
  await must('seed', psql(db, 'postgres', ['-q', '-f', seedPath]));
  await must('apply', psql(db, 'postgres', ['-q', '-v', 'ON_ERROR_STOP=1', '-f', file]));
};
const drop = (db) => psql('postgres', 'scratch_super', ['-q', '-c', `drop database if exists ${db} with (force)`]);

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`); };
const waitFor = (key, who) => `do $w$ begin for i in 1..600 loop if exists (select 1 from pg_catalog.pg_locks where locktype = 'advisory' and objid = ${key} and granted) then return; end if; perform pg_sleep(0.05); end loop; raise exception 'RACE_HANDSHAKE_TIMEOUT ${who}'; end $w$;`;
const field = (out, key) => (out.split('\n').find((l) => l.startsWith(key + '|')) ?? '').split('|').slice(1).join('|');
const parse = (s) => { try { return JSON.parse(s); } catch { return { status: s || 'ERROR' }; } };
const race = async (db, idA, idB) => {
  const a = path.join(dir, 'flow-a.sql'), b = path.join(dir, 'flow-b.sql');
  fs.writeFileSync(a, [waitFor(888, 'A waited for B'), 'begin;', 'select pg_advisory_xact_lock(777);',
    `select 'A_RESULT', mazer.mazer_claim_help_notification_v1('${idA}')::text;`, 'select pg_sleep(2);',
    "select 'A_COMMIT_AT', to_char(clock_timestamp() at time zone 'UTC', 'HH24:MI:SS.MS');", 'commit;', ''].join('\n'));
  fs.writeFileSync(b, ['select pg_advisory_lock(888);', waitFor(777, 'B waited for A'), 'select pg_sleep(0.3);',
    "select 'B_CALL_AT', to_char(clock_timestamp() at time zone 'UTC', 'HH24:MI:SS.MS');",
    `select 'B_RESULT', mazer.mazer_claim_help_notification_v1('${idB}')::text;`,
    "select 'B_DONE_AT', to_char(clock_timestamp() at time zone 'UTC', 'HH24:MI:SS.MS');", ''].join('\n'));
  const [ra, rb] = await Promise.all([psql(db, 'postgres', ['-q', '-A', '-t', '-f', a]), psql(db, 'postgres', ['-q', '-A', '-t', '-f', b])]);
  fs.rmSync(a); fs.rmSync(b);
  return { a: parse(field(ra.out, 'A_RESULT')), b: parse(field(rb.out, 'B_RESULT')), commitAt: field(ra.out, 'A_COMMIT_AT'), bCall: field(rb.out, 'B_CALL_AT'), bDone: field(rb.out, 'B_DONE_AT'), codes: `${ra.code}/${rb.code}`, raw: ra.out + rb.out };
};
const TRIALS = 3;

// ---- A. same-row race
for (const [variant, file] of [['LOCKED', applyPath], ['MUTANT', mutantNoLocks]]) {
  const db = variant === 'LOCKED' ? 'notify_race_row' : 'notify_race_row_mutant';
  await fresh(db, file);
  for (let t = 1; t <= TRIALS; t++) {
    const id = await q(db, "delete from mazer.mazer_help_requests; insert into mazer.mazer_help_requests (contact_email, message) values ('race@example.com', 'race') returning id");
    const r = await race(db, id.split('\n')[0], id.split('\n')[0]);
    const attempts = await q(db, 'select notify_attempts from mazer.mazer_help_requests');
    const detail = `A=${r.a.status} B=${r.b.status}/${r.b.reason ?? ''} attempts=${attempts} B_call=${r.bCall} A_commit=${r.commitAt} B_done=${r.bDone} exit=${r.codes}`;
    if (variant === 'LOCKED') check(`same-row LOCKED trial ${t}: one winner, B answers in_progress after A commits, attempts 1`, r.a.status === 'claimed' && r.b.status === 'skip' && r.b.reason === 'in_progress' && attempts === '1' && r.bCall < r.commitAt && r.bDone >= r.commitAt, detail);
    else check(`same-row MUTANT trial ${t}: without the locks both claim (two emails), attempts 2 (the test bites)`, r.a.status === 'claimed' && r.b.status === 'claimed' && attempts === '2' && r.bCall < r.commitAt, detail);
    if (r.codes !== '0/0') console.log(r.raw);
  }
  await drop(db);
}

// ---- B. hour-cap race
for (const [variant, file] of [['LOCKED', applyPath], ['MUTANT', mutantNoAdvisory]]) {
  const db = variant === 'LOCKED' ? 'notify_race_cap' : 'notify_race_cap_mutant';
  await fresh(db, file);
  for (let t = 1; t <= TRIALS; t++) {
    await q(db, `delete from mazer.mazer_help_requests; insert into mazer.mazer_help_requests (contact_email, message, notify_status, notify_attempts, notified_at, notify_claimed_at) select 'sent' || i || '@example.com', 'sent', 'sent', 1, now() - make_interval(mins => 3 * i), now() - make_interval(mins => 3 * i) from generate_series(1, 9) i`);
    const ids = (await q(db, "insert into mazer.mazer_help_requests (contact_email, message) values ('x@example.com', 'x'), ('y@example.com', 'y') returning id")).split('\n');
    const r = await race(db, ids[0], ids[1]);
    const inHour = await q(db, "select count(*) from mazer.mazer_help_requests where notify_status in ('sent', 'sending')");
    const detail = `A=${r.a.status} B=${r.b.status} sent_or_sending=${inHour} B_call=${r.bCall} A_commit=${r.commitAt} B_done=${r.bDone} exit=${r.codes}`;
    if (variant === 'LOCKED') check(`cap LOCKED trial ${t}: A claimed, B capped after A commits, 10 in the hour`, r.a.status === 'claimed' && r.b.status === 'capped' && inHour === '10' && r.bCall < r.commitAt && r.bDone >= r.commitAt, detail);
    else check(`cap MUTANT trial ${t}: without the advisory lock B is claimed too, 11 in the hour (the test bites)`, r.a.status === 'claimed' && r.b.status === 'claimed' && inHour === '11' && r.bCall < r.commitAt, detail);
    if (r.codes !== '0/0') console.log(r.raw);
  }
  await drop(db);
}

// ---- C. step 2 and rollbacks as the runner
{
  const db = 'notify_flow';
  await fresh(db, applyPath);
  const run = (file) => psql(db, 'postgres', ['-q', '-v', 'ON_ERROR_STOP=1', '-f', file]);
  const noSecret = await run(triggerPath);
  check('apply-trigger.sql without the Vault secret is refused (TRIGGER_MISSING_SECRET), no trigger, no job', noSecret.code !== 0 && /MAZER_HELP_NOTIFY_TRIGGER_MISSING_SECRET/.test(noSecret.out) && (await q(db, "select (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_help_requests'::regclass and not tgisinternal) || '/' || (select count(*) from cron.job)")) === '0/0');
  // Throwaway TEST value, not a secret; production stores a generated value with vault.create_secret (README).
  await q(db, "insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', 'pg17-scratch-test-value')");
  const t1 = await run(triggerPath), t2 = await run(triggerPath);
  const shape = await q(db, "select (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_help_requests'::regclass and not tgisinternal) || '/' || (select count(*) from cron.job) || '/' || (select command from cron.job) || '/' || (select username from cron.job)");
  check('apply-trigger.sql runs twice as postgres: exactly one trigger and one job, command has no secret, job owned by postgres', t1.code === 0 && t2.code === 0 && shape === '1/1/select mazer.mazer_help_notify_sweep_v1()/postgres', `${shape} ${t1.code}/${t2.code} ${(t1.out + t2.out).trim().slice(0, 200)}`);
  await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v2('flow@example.com', 'PRIVATE TEXT', 'bug')");
  const call = await q(db, "select (select count(*) from net.stub_calls) || '|' || (select c_body::text from net.stub_calls) || '|' || (select c_body->>'id' = (select id::text from mazer.mazer_help_requests) from net.stub_calls) || '|' || (select c_url from net.stub_calls) || '|' || (select (c_body::text || c_headers::text) ~ '(flow@|PRIVATE|MZ-)' from net.stub_calls)");
  const parts = call.split('|');
  check('a v2 insert by the trigger queues exactly one call: body {"id"} of the row, function URL, no PII', parts[0] === '1' && /^\{"id": "[0-9a-f-]{36}"\}$/.test(parts[1]) && parts[2] === 'true' && parts[3] === 'https://bxtcuhkotumitoqtrcej.supabase.co/functions/v1/mazer-help-notify' && parts[4] === 'false', call);
  // Signed request (contract amendment): headers ts + sig, re-computed independently here with node:crypto.
  const signedRows = async () => (await q(db, "select c_body::text || chr(9) || c_headers::text from net.stub_calls order by n")).split('\n').filter(Boolean).map((l) => { const [b, h] = l.split('\t'); return { body: JSON.parse(b), headers: JSON.parse(h), raw: l }; });
  const signedOk = (c) => {
    const ts = c.headers['x-mazer-notify-ts'];
    return JSON.stringify(Object.keys(c.headers).sort()) === '["Content-Type","x-mazer-notify-sig","x-mazer-notify-ts"]'
      && c.headers['Content-Type'] === 'application/json' && /^[0-9]{10}$/.test(ts) && Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) <= 60
      && c.headers['x-mazer-notify-sig'] === crypto.createHmac('sha256', Buffer.from(TEST_KEY, 'utf8')).update(Buffer.from(`${c.body.id}.${ts}`, 'utf8')).digest('hex')
      && !c.raw.includes(TEST_KEY) && !c.raw.includes('x-mazer-notify-secret');
  };
  const sc = await signedRows();
  check('the call carries exactly Content-Type, x-mazer-notify-ts and x-mazer-notify-sig; the sig equals node:crypto HMAC-SHA256(TEST value, "<id>.<ts>"); the TEST value appears nowhere', sc.length === 1 && signedOk(sc[0]), sc.map((c) => JSON.stringify(c.headers)).join(' '));
  await q(db, 'update net.stub_mode set fail = true');
  const down = await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v2('down@example.com', 'net down')::text");
  check('http_post failing: the submit is still saved (trigger swallowed it), row pending', /"saved"/.test(down) && (await q(db, "select notify_status from mazer.mazer_help_requests where contact_email = 'down@example.com'")) === 'pending', down);
  await q(db, 'update net.stub_mode set fail = false; delete from net.stub_calls');
  const swept = await q(db, "update mazer.mazer_help_requests set created_at = now() - interval '5 minutes'; select mazer.mazer_help_notify_sweep_v1()");
  const sw = await signedRows();
  check('the sweep (as the job owner) re-posts both undelivered rows, each signed for its own id', swept.split('\n').pop() === '2' && sw.length === 2 && sw[0].body.id !== sw[1].body.id && sw.every(signedOk), swept);
  const kill = await run(killPath);
  const afterKill = await q(db, "select (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_help_requests'::regclass and not tgisinternal) || '/' || (select count(*) from cron.job)");
  check('rollback-trigger.sql (kill switch) as postgres: no trigger, no job', kill.code === 0 && afterKill === '0/0', `${afterKill} ${kill.out.trim().slice(0, 200)}`);
  await run(triggerPath);
  const rb = await run(rollbackPath);
  const afterRb = await q(db, `select (select count(*) from mazer.mazer_help_requests) || '/' || (select count(*) from cron.job) || '/' || (to_regprocedure('mazer.mazer_claim_help_notification_v1(uuid)') is null) || '/' || (to_regprocedure('${V2}') is not null) || '/' || has_function_privilege('anon', '${V2}', 'execute') || '/' || (to_regprocedure('mazer.mazer_new_help_ref()') is not null)`);
  check('rollback.sql with 2 rows (trigger + job present) as postgres: no notice, rows kept, job and claim gone, v2 kept (anon execute), generator kept', rb.code === 0 && !/NOTICE/.test(rb.out) && afterRb === '2/0/true/true/true/true', `${afterRb} ${rb.out.trim().slice(0, 200)}`);
  const v2After = await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v2('v2after@example.com', 'v2 after rollback')::text");
  check('a v2 call (cached client) still saves after rollback.sql, with an MZ- ref, no outbound call', /"saved"/.test(v2After) && /"ref": "MZ-/.test(v2After) && (await q(db, 'select count(*) from net.stub_calls')) === '2', v2After);
  const v1 = await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v1('after@example.com', 'v1 after rollback')::text");
  check('v1 still saves after the rollback with rows (ref code default kept)', /"saved"/.test(v1) && /^MZ-/.test(await q(db, "select ref_code from mazer.mazer_help_requests where contact_email = 'after@example.com'")), v1);
  const reApply = await run(applyPath);
  check('apply.sql after rollback.sql (v2 and columns kept) is refused by its guard', reApply.code !== 0 && /MAZER_HELP_NOTIFY_PREIMAGE_(COLUMN|FUNCTION)_EXISTS/.test(reApply.out), reApply.out.trim().split('\n')[0]);
  const rb2 = await run(rollbackPath);
  check('rollback.sql again is refused (ROLLBACK_NOT_APPLIED)', rb2.code !== 0 && /MAZER_HELP_NOTIFY_ROLLBACK_NOT_APPLIED/.test(rb2.out), rb2.out.trim().split('\n')[0]);
  const rows = await q(db, 'select count(*) from mazer.mazer_help_requests');
  const cl = await run(cleanupPath);
  const afterCl = await q(db, `select (select count(*) from mazer.mazer_help_requests) || '/' || (to_regprocedure('${V2}') is null) || '/' || (to_regprocedure('mazer.mazer_new_help_ref()') is not null)`);
  check(`rollback-v2-cleanup.sql with ${rows} rows as postgres: NOTICE CLEANUP_KEPT_COLUMNS rows=${rows}, v2 dropped, rows and generator kept`, cl.code === 0 && new RegExp(`MAZER_HELP_NOTIFY_CLEANUP_KEPT_COLUMNS rows=${rows}\\b`).test(cl.out) && afterCl === `${rows}/true/true`, `${afterCl} ${cl.out.trim().slice(0, 200)}`);
  const v1c = await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v1('aftercl@example.com', 'v1 after cleanup')::text");
  check('v1 still saves after the cleanup with rows', /"saved"/.test(v1c), v1c);
  const cl2 = await run(cleanupPath);
  check('rollback-v2-cleanup.sql again is refused (CLEANUP_NOT_APPLIED)', cl2.code !== 0 && /MAZER_HELP_NOTIFY_CLEANUP_NOT_APPLIED/.test(cl2.out), cl2.out.trim().split('\n')[0]);
  await drop(db);
}

// ---- D. rollback with 0 rows, then a v2 call; cleanup before rollback; missing hmac
{
  const db = 'notify_flow_empty';
  await fresh(db, applyPath);
  const run = (file) => psql(db, 'postgres', ['-q', '-v', 'ON_ERROR_STOP=1', '-f', file]);
  await q(db, "insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', 'pg17-scratch-test-value')");
  await run(triggerPath);
  const early = await run(cleanupPath);
  check('rollback-v2-cleanup.sql before rollback.sql is refused (CLEANUP_NEEDS_ROLLBACK)', early.code !== 0 && /MAZER_HELP_NOTIFY_CLEANUP_NEEDS_ROLLBACK/.test(early.out), early.out.trim().split('\n')[0]);
  await q(db, 'delete from mazer.mazer_help_requests');
  const rb = await run(rollbackPath);
  const state = await q(db, `select (select count(*) from mazer.mazer_help_requests) || '/' || (select count(*) from cron.job) || '/' || (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_help_requests'::regclass and not tgisinternal) || '/' || (to_regprocedure('${V2}') is not null)`);
  check('rollback.sql with 0 rows as postgres: no job, no trigger, v2 kept', rb.code === 0 && state === '0/0/0/true', `${state} ${rb.out.trim().slice(0, 200)}`);
  const v2After = await q(db, "select set_config('request.jwt.claim.sub', '', false), mazer.mazer_submit_help_request_v2('empty@example.com', 'v2 after empty rollback', 'idea')::text");
  check('a v2 call after the 0-row rollback saves with an MZ- ref and queues no call', /"saved"/.test(v2After) && /"ref": "MZ-/.test(v2After) && (await q(db, 'select count(*) from net.stub_calls')) === '0', v2After);
  await q(db, 'delete from mazer.mazer_help_requests');
  const cl = await run(cleanupPath);
  const cols = await q(db, "select count(*) from pg_attribute where attrelid = 'mazer.mazer_help_requests'::regclass and attname in ('ref_code', 'notify_status') and not attisdropped");
  check('rollback-v2-cleanup.sql with 0 rows as postgres: no notice, the new columns and the generator are dropped', cl.code === 0 && !/NOTICE/.test(cl.out) && cols === '0' && (await q(db, "select to_regprocedure('mazer.mazer_new_help_ref()') is null")) === 't', `${cols} ${cl.out.trim().slice(0, 200)}`);
  const re = await run(applyPath);
  check('apply.sql after rollback + cleanup (0 rows) runs again as postgres', re.code === 0, re.out.trim().split('\n')[0]);
  await drop(db);

  // extensions.hmac not executable by the runner -> apply.sql refused before any change.
  const dbh = 'notify_flow_nohmac';
  await must('drop', psql('postgres', 'scratch_super', ['-q', '-c', `drop database if exists ${dbh} with (force)`]));
  await must('clone', psql('postgres', 'scratch_super', ['-q', '-c', `create database ${dbh} template stub owner postgres`]));
  await must('revoke', psql(dbh, 'scratch_super', ['-q', '-c', 'revoke execute on function extensions.hmac(bytea, bytea, text) from public']));
  const nh = await psql(dbh, 'postgres', ['-q', '-v', 'ON_ERROR_STOP=1', '-f', applyPath]);
  check('apply.sql as postgres without EXECUTE on extensions.hmac is refused (PREIMAGE_MISSING_HMAC), nothing created', nh.code !== 0 && /MAZER_HELP_NOTIFY_PREIMAGE_MISSING_HMAC/.test(nh.out) && (await q(dbh, "select to_regprocedure('mazer.mazer_claim_help_notification_v1(uuid)') is null")) === 't', nh.out.trim().split('\n')[0]);
  await drop(dbh);
}

fs.rmSync(mutantNoLocks); fs.rmSync(mutantNoAdvisory);
console.log(`\nFLOW SUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
