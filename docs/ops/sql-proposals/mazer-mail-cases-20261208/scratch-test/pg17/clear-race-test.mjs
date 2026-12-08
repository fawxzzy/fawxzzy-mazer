// PG17 two-connection race test for player Clear vs the owner's team reply (the review P2-1 interleaving).
// Run from the repo root after scratch-pg.mjs init + build (README, Repeating the PG17 run):
//   node docs/ops/sql-proposals/mazer-mail-cases-20261208/scratch-test/pg17/clear-race-test.mjs --dir <scratch dir>
// Two real connections as the runner `postgres`; the player session sets the JWT subject claim (b1) the way
// PostgREST does, the owner session has no claim. One signed-in case H-RACE22 (team_seq 0) is re-created per trial.
//   A  OWNER-FIRST, CLEAR BLOCKED  the owner BEGINs first (its transaction start time is the OLDEST), inserts the team
//        reply and holds the case row lock, the player reads the inbox (cannot see the uncommitted reply: cursor 0),
//        the player taps Clear and blocks on the row lock, the owner COMMITs. Expect newer_message, case still
//        in the inbox, never hidden.
//   B  OWNER-FIRST, CLEAR AFTER COMMIT  same, but the player taps Clear only after the owner committed (no lock wait at
//        all). This is exactly the interleaving the timestamp guard lost (created_at = owner txn start < the read).
//   C  CLEAR-FIRST  the player's Clear holds the row lock (cursor 0, accepted), the owner's reply blocks on it and lands
//        after the player's commit: the case comes back (team_seq 1 > covered seq 0), reply visible.
// Variants: LOCKED = apply.sql as proposed (A, B, C); MUTANT = the same file with the guard line
// `if v_case.team_seq > p_seen_team_seq then` replaced by `if false then` (A and B must now LOSE the reply: Clear
// answers cleared and the inbox is empty; the test must see that, or it proves nothing).
// Handshakes use advisory-lock markers and a 30 s timeout (RACE_HANDSHAKE_TIMEOUT), never bare timing.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const dir = argv[argv.indexOf('--dir') + 1];
if (!dir || argv.indexOf('--dir') < 0) { console.error('usage: clear-race-test.mjs --dir <scratch dir>'); process.exit(2); }
const trials = 3;
const pack = 'docs/ops/sql-proposals/mazer-mail-cases-20261208';
const applyPath = path.resolve(pack, 'apply.sql');
const seedPath = path.resolve(pack, 'scratch-test/pg17/seed.sql');
const GUARD = 'if v_case.team_seq > p_seen_team_seq then';
const apply = fs.readFileSync(applyPath, 'utf8');
if (apply.split(GUARD).length !== 2) { console.error('guard line not found exactly once in apply.sql'); process.exit(2); }
const mutantPath = path.join(dir, 'apply-clear-guard-mutant.sql');
fs.writeFileSync(mutantPath, apply.replace(GUARD, 'if false then -- MUTANT: stale-cursor guard removed'));

const psql = (db, role, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['scripts/db-scratch/scratch-pg.mjs', 'psql', '--dir', dir, '--db', db, '--as', role, '--', ...args]);
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => resolve({ code, out: out.replace(/\r/g, '') }));
});
const must = async (label, r) => { const x = await r; if (x.code !== 0) { console.error(`SETUP FAILED ${label}\n${x.out}`); process.exit(2); } return x; };

const waitFor = (key, who) => `do $w$ begin for i in 1..600 loop if exists (select 1 from pg_catalog.pg_locks where locktype = 'advisory' and objid = ${key} and granted) then return; end if; perform pg_sleep(0.05); end loop; raise exception 'RACE_HANDSHAKE_TIMEOUT ${who}'; end $w$;`;
const stamp = (tag) => `select '${tag}', to_char(clock_timestamp() at time zone 'UTC', 'HH24:MI:SS.MS');`;
const claim = "select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);";
const CASE = 'H-RACE22';
const readInbox = [
  `select (mazer.mazer_mail_inbox_v1(20)->'cases'->0->>'team_seq')::bigint as seen \\gset`,
  `select 'P_SEEN_CURSOR', :seen;`
];
const files = {};
const w = (name, lines) => { const p = path.join(dir, `clear-race-${name}.sql`); fs.writeFileSync(p, lines.join('\n') + '\n'); files[name] = p; return p; };
// ---- A: owner first, player's Clear blocks on the row lock
w('A-owner', [
  'begin;', 'select pg_advisory_xact_lock(777);',
  "select 'O_REPLY', mazer.mazer_mail_owner_reply_v1('" + CASE + "', 'Team reply added after the read.', 'replied')::text;",
  waitFor(779, 'O waited for the player read'), 'select pg_sleep(0.6);',
  stamp('O_COMMIT_AT'), 'commit;', ''
]);
w('A-player', [
  waitFor(777, 'P waited for the owner tx'), claim, ...readInbox,
  'select pg_advisory_lock(779);', stamp('P_CLEAR_CALL_AT'),
  "select 'P_CLEAR', mazer.mazer_mail_clear_case_v1('" + CASE + "', :seen)::text;", stamp('P_CLEAR_DONE_AT'), ''
]);
// ---- B: owner first, player's Clear only after the owner committed
w('B-owner', [
  'begin;', 'select pg_advisory_xact_lock(777);',
  "select 'O_REPLY', mazer.mazer_mail_owner_reply_v1('" + CASE + "', 'Team reply added after the read.', 'replied')::text;",
  waitFor(779, 'O waited for the player read'), 'select pg_sleep(0.3);',
  stamp('O_COMMIT_AT'), 'commit;', 'select pg_advisory_lock(780);', 'select pg_sleep(4);', ''
]);
w('B-player', [
  waitFor(777, 'P waited for the owner tx'), claim, ...readInbox,
  'select pg_advisory_lock(779);', waitFor(780, 'P waited for the owner commit'), stamp('P_CLEAR_CALL_AT'),
  "select 'P_CLEAR', mazer.mazer_mail_clear_case_v1('" + CASE + "', :seen)::text;", stamp('P_CLEAR_DONE_AT'), ''
]);
// ---- C: player's Clear first (holds the row lock), the owner's reply waits and lands after the player commit
w('C-player', [
  claim, 'begin;', 'select pg_advisory_xact_lock(777);', ...readInbox,
  "select 'P_CLEAR', mazer.mazer_mail_clear_case_v1('" + CASE + "', :seen)::text;",
  'select pg_sleep(1.5);', stamp('P_COMMIT_AT'), 'commit;', ''
]);
w('C-owner', [
  waitFor(777, 'O waited for the player tx'), 'select pg_sleep(0.2);', stamp('O_CALL_AT'),
  "select 'O_REPLY', mazer.mazer_mail_owner_reply_v1('" + CASE + "', 'Team reply behind the clear.', 'replied')::text;", stamp('O_DONE_AT'), ''
]);

const field = (out, key) => (out.split('\n').find((l) => l.startsWith(key + '|')) ?? '').split('|').slice(1).join('|');
const st = (s) => { try { return JSON.parse(s).status ?? '?'; } catch { return s || 'ERROR'; } };
const secs = (t) => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + s; };
let pass = 0, fail = 0;
const check = (name, ok, detail) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  [${detail}]`); };
const reset = (db) => must('reset', psql(db, 'postgres', ['-q', '-c',
  `delete from mazer.mazer_mail_cases; with c as (insert into mazer.mazer_mail_cases (case_no, kind, user_id, client_key) values ('${CASE}', 'help', '00000000-0000-0000-0000-0000000000b1', 'raceclearkey0000001') returning id) insert into mazer.mazer_mail_messages (case_id, sender, body) select id, 'player', 'My question' from c;`]));
const finalInbox = async (db) => { const r = (await psql(db, 'postgres', ['-q', '-A', '-t', '-c', "select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false), (select count(*) from jsonb_array_elements(mazer.mazer_mail_inbox_v1(20)->'cases')) || ',' || (select count(*) from jsonb_array_elements(mazer.mazer_mail_inbox_v1(20)->'cases') c, jsonb_array_elements(c->'messages') m where m->>'from' = 'team')"])).out.trim(); return r.split('|').pop(); };
const finalRow = async (db) => (await psql(db, 'postgres', ['-q', '-A', '-t', '-c', "select team_seq || ',' || (player_hidden_at is null) || ',' || coalesce(player_hidden_team_seq::text, 'null') from mazer.mazer_mail_cases"])).out.trim();

for (const [variant, file] of [['LOCKED', applyPath], ['MUTANT', mutantPath]]) {
  const db = variant === 'LOCKED' ? 'mail_clear_race' : 'mail_clear_race_mut';
  await must('drop', psql('postgres', 'scratch_super', ['-q', '-c', `drop database if exists ${db} with (force)`]));
  await must('clone', psql('postgres', 'scratch_super', ['-q', '-c', `create database ${db} template stub owner postgres`]));
  await must('seed', psql(db, 'postgres', ['-q', '-f', seedPath]));
  await must('apply', psql(db, 'postgres', ['-q', '-f', file]));
  console.log(`--- ${variant}: ${path.basename(file)} applied to ${db}`);
  for (const sc of (variant === 'LOCKED' ? ['A', 'B', 'C'] : ['A', 'B'])) {
    for (let t = 1; t <= trials; t++) {
      await reset(db);
      const [o, p] = sc === 'C'
        ? await Promise.all([psql(db, 'postgres', ['-q', '-A', '-t', '-f', files['C-owner']]), psql(db, 'postgres', ['-q', '-A', '-t', '-f', files['C-player']])])
        : await Promise.all([psql(db, 'postgres', ['-q', '-A', '-t', '-f', files[sc + '-owner']]), psql(db, 'postgres', ['-q', '-A', '-t', '-f', files[sc + '-player']])]);
      const final = await finalRow(db);
      const clr = st(field(p.out, 'P_CLEAR')), rep = st(field(o.out, 'O_REPLY'));
      const [cases, tmsg] = (await finalInbox(db)).split(',');
      const cursor = field(p.out, 'P_SEEN_CURSOR');
      const detail = `owner_reply=${rep} player_cursor=${cursor} clear=${clr} inbox_cases_after_both_finished=${cases} team_msgs_visible=${tmsg} final(team_seq,never_hidden,hidden_seq)=${final} exit=${o.code}/${p.code}`;
      const ok0 = o.code === 0 && p.code === 0 && rep === 'replied';
      if (variant === 'LOCKED' && sc === 'A') {
        const waited = secs(field(p.out, 'P_CLEAR_DONE_AT')) >= secs(field(o.out, 'O_COMMIT_AT')) && secs(field(p.out, 'P_CLEAR_CALL_AT')) <= secs(field(o.out, 'O_COMMIT_AT'));
        check(`LOCKED A trial ${t}: owner txn started first, player read before the commit, Clear (blocked on the row lock) with the OLD cursor => newer_message, case stays visible, not hidden`,
          ok0 && cursor === '0' && waited && clr === 'newer_message' && cases === '1' && tmsg === '1' && final === '1,true,null', detail);
      } else if (variant === 'LOCKED' && sc === 'B') {
        check(`LOCKED B trial ${t}: Clear issued after the owner committed, OLD cursor => newer_message, case stays visible, not hidden`,
          ok0 && cursor === '0' && clr === 'newer_message' && cases === '1' && tmsg === '1' && final === '1,true,null', detail);
      } else if (variant === 'LOCKED' && sc === 'C') {
        const lateOk = secs(field(o.out, 'O_DONE_AT')) >= secs(field(p.out, 'P_COMMIT_AT'));
        check(`LOCKED C trial ${t}: Clear first (accepted), owner reply waits for the row lock and lands after, the case comes back with the reply`,
          ok0 && clr === 'cleared' && lateOk && cases === '1' && tmsg === '1' && final === '1,false,0', detail);
      } else {
        check(`MUTANT ${sc} trial ${t}: with the guard removed the reply IS swallowed (Clear says cleared, inbox empty, case hidden): the test bites`,
          ok0 && clr === 'cleared' && cases === '0' && final === '1,false,1', detail);
      }
      if (o.code !== 0 || p.code !== 0) console.log(o.out + '\n' + p.out);
    }
  }
  await psql('postgres', 'scratch_super', ['-q', '-c', `drop database if exists ${db} with (force)`]);
}
fs.rmSync(mutantPath);
for (const f of Object.values(files)) fs.rmSync(f);
console.log(`\nCLEAR RACE SUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
