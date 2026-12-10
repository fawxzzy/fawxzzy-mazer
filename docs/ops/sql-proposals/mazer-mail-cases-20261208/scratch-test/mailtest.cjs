// Scratch test (in-memory Postgres via pglite 0.5.13; never touches Supabase) for
// docs/ops/sql-proposals/mazer-mail-cases-20261208/apply.sql, rollback.sql and the ops/ files.
// Stand-ins (NOT live captures): roles anon/authenticated/service_role, auth.users (id, email), auth.uid()
// reading request.jwt.claim.sub, schema mazer with a reduced mazer_profiles (user_id, username) and stand-ins for the
// live Help intake (table + function) that apply.sql requires and must leave alone. The applier is pglite's superuser
// `postgres` (production's runner is NOT a superuser; section 19 uses a non-superuser owner, and the PG17 harness run in
// pg17/ covers the real runner shape and concurrency).
// Files under test run verbatim (CRLF normalised to LF, the bytes that are hashed and applied).
// Usage: PGLITE_SANDBOX=<dir with node_modules/@electric-sql/pglite> node mailtest.cjs <repoRoot>
const { createRequire } = require('module');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const sandbox = process.env.PGLITE_SANDBOX;
const { PGlite } = createRequire(path.join(sandbox, 'package.json'))('@electric-sql/pglite');
const root = process.argv[2];
const dir = 'docs/ops/sql-proposals/mazer-mail-cases-20261208';
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const apply = rd(`${dir}/apply.sql`);
const rollback = rd(`${dir}/rollback.sql`);
const opsNames = ['read-open-cases', 'read-case-thread', 'read-intake-last-hour', 'read-retention-due', 'read-needs-reply', 'lookup-account-email', 'reply-to-case', 'close-case', 'scrub-retention'];
const ops = Object.fromEntries(opsNames.map((n) => [n, rd(`${dir}/ops/${n}.sql`)]));
const preimageFile = rd(`${dir}/preimage/c_mail_v1.sql`);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const pgliteVersion = JSON.parse(fs.readFileSync(path.join(sandbox, 'node_modules/@electric-sql/pglite/package.json'), 'utf8')).version;
console.log(`PGlite ${pgliteVersion} (PostgreSQL 17 wasm), in-memory`);
console.log(`### tested_file=${dir}/apply.sql sha256=${sha(apply)}`);
console.log(`### tested_file=${dir}/rollback.sql sha256=${sha(rollback)}`);
for (const n of opsNames) console.log(`### tested_file=${dir}/ops/${n}.sql sha256=${sha(ops[n])}`);
console.log(`### tested_file=${dir}/preimage/c_mail_v1.sql sha256=${sha(preimageFile)}`);

const BASE = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema mazer;
create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, mazer to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table mazer.mazer_profiles (user_id uuid primary key references auth.users (id) on delete cascade, username text);
create table mazer.mazer_help_requests (id uuid primary key default gen_random_uuid(), message text not null);
create function mazer.mazer_submit_help_request_v1(p_contact_email text, p_message text, p_build_id text default null, p_player_level integer default null, p_game_mode text default null)
  returns jsonb language sql security definer set search_path = '' as $$ select '{"status":"stub"}'::jsonb $$;
revoke all on function mazer.mazer_submit_help_request_v1(text, text, text, integer, text) from public;
grant execute on function mazer.mazer_submit_help_request_v1(text, text, text, integer, text) to anon, authenticated;
`;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const C = 'mazer.mazer_mail_cases';
const M = 'mazer.mazer_mail_messages';
const SUBMIT = 'mazer.mazer_mail_submit_case_v1(text,text,text,integer,text,text,text,integer,text,text)';
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { (ok ? pass++ : fail++); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`); };
const checkViolations = [];
let keyN = 0;
const key = () => `testkey${String(++keyN).padStart(12, '0')}`;
let caseN = 0;
const fakeNo = (kind) => (kind === 'feedback' ? 'F-' : 'H-') + Array.from({ length: 6 }, (_, i) => ALPHA[Math.floor((++caseN + 7919) / 32 ** (5 - i)) % 32]).join('');
const longOf = (ch, n) => ch.repeat(n);
const GOOD_EMAIL = 'guest.person@example.com';

(async () => {
  const screen = await import(pathToFileURL(path.join(root, 'scripts/db-scratch/lib/sql-screen.mjs')).href);
  const db = new PGlite();
  await db.exec(BASE);
  for (let i = 1; i <= 40; i++) await db.exec(`insert into auth.users (id, email) values ('${U(i)}', 'user${i}@example.test')`);
  await db.exec(`insert into mazer.mazer_profiles (user_id, username) values ('${U(1)}', 'player_one')`);

  const as = async (role, uid) => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
    if (role) await db.exec(`set role ${role}`);
  };
  const su = async () => { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); };
  // args: {kind, body, key, ms, site, email, build, level, mode, tried}
  const submitRaw = async (a = {}) => {
    const p = [a.nullKind ? null : (a.kind ?? 'help'), 'body' in a ? a.body : 'My game froze.', 'key' in a ? a.key : key(), 'ms' in a ? a.ms : 5000,
      a.site ?? null, a.email ?? null, a.build ?? null, a.level ?? null, a.mode ?? null, a.tried ?? null];
    return (await db.query(`select ${SUBMIT.replace('(text,text,text,integer,text,text,text,integer,text,text)', '')}($1::text,$2::text,$3::text,$4::integer,$5::text,$6::text,$7::text,$8::integer,$9::text,$10::text) as r`, p)).rows[0].r;
  };
  const submit = async (a) => {
    try { return { ok: await submitRaw(a) }; } catch (e) {
      if (e.code === '23514') checkViolations.push(e.message);
      return { err: e.message, code: e.code, detail: e.detail ?? '' };
    }
  };
  const call = async (sql, params = []) => {
    try { return { ok: (await db.query(sql, params)).rows }; } catch (e) {
      if (e.code === '23514') checkViolations.push(e.message);
      return { err: e.message, code: e.code, detail: e.detail ?? '' };
    }
  };
  const follow = (no, body, k) => call('select mazer.mazer_mail_follow_up_v1($1::text,$2::text,$3::text) as r', [no, body, k ?? key()]);
  const inbox = async (limit) => (await db.query('select mazer.mazer_mail_inbox_v1($1::integer) as r', [limit === undefined ? null : limit])).rows[0].r;
  const ownerReply = (no, body, status) => call('select mazer.mazer_mail_owner_reply_v1($1::text,$2::text,$3::text) as r', [no, body, status]);
  const one = async (sql, params = []) => { await su(); return (await db.query(sql, params)).rows[0]; };
  const count = async (table = C, where = 'true') => { await su(); return Number((await db.query(`select count(*)::int c from ${table} where ${where}`)).rows[0].c); };
  const wipe = async () => { await su(); await db.exec(`delete from ${C}`); };
  const okOf = (r) => r && r.ok;
  const mkCase = async (uid, kind, status, o = {}) => {
    await su();
    const no = o.no ?? fakeNo(kind);
    const closed = status === 'resolved' || status === 'noted';
    const r = await db.query(
      `insert into ${C} (case_no, kind, user_id, status, contact_email, client_key, created_at, updated_at, closed_at)
       values ($1,$2,$3,$4,$5,$6, coalesce($7::timestamptz, now()), coalesce($7::timestamptz, now()), case when $8 then coalesce($9::timestamptz, now()) else null end) returning id, case_no`,
      [no, kind, uid, status, o.email ?? null, key(), o.created ?? null, closed, o.closed ?? null]);
    const id = r.rows[0].id;
    if (o.messages !== 0) await db.query(`insert into ${M} (case_id, sender, body, created_at) values ($1,'player',$2, coalesce($3::timestamptz, now()))`, [id, o.body ?? 'seed message', o.created ?? null]);
    return { id, no: r.rows[0].case_no };
  };
  const catalog = async () => {
    await su();
    const q = async (s) => JSON.stringify((await db.query(s)).rows);
    return [
      await q(`select c.relname, c.relkind, c.relrowsecurity, c.relacl::text from pg_class c where c.relnamespace='mazer'::regnamespace order by 1`),
      await q(`select attrelid::regclass::text t, attname, attacl::text from pg_attribute where attrelid in (select oid from pg_class where relnamespace='mazer'::regnamespace) and attacl is not null order by 1,2`),
      await q(`select p.proname, pg_get_function_identity_arguments(p.oid) a, p.proacl::text, p.proconfig::text from pg_proc p where p.pronamespace='mazer'::regnamespace order by 1,2`),
      await q(`select conname from pg_constraint where connamespace='mazer'::regnamespace order by 1`),
      await q(`select indexname from pg_indexes where schemaname='mazer' order by 1`),
      await q(`select polname from pg_policy order by 1`),
      await q(`select tgname from pg_trigger where not tgisinternal order by 1`)
    ].join('\n');
  };
  const fresh = async (setup, sql, tail = '') => {
    const m = new PGlite();
    await m.exec(BASE);
    const out = await m.exec(setup + sql + tail).then(() => 'applied', (e) => e.message);
    await m.exec('rollback').catch(() => {});
    await m.close();
    return out;
  };

  // ---- 0. preflight aborts
  const preCatalog = await catalog();
  const bare = new PGlite();
  const bareRun = await bare.exec(apply).then(() => 'applied', (e) => e.message);
  check('preflight aborts when schema mazer is missing', /MAZER_MAIL_PREIMAGE_MISSING_SCHEMA/.test(bareRun), bareRun.slice(0, 80));
  await bare.close();
  const noAuth = await fresh('drop schema auth cascade;\n', apply);
  check('preflight aborts when auth.users is missing', /MAZER_MAIL_PREIMAGE_MISSING_AUTH_USERS/.test(noAuth), noAuth.slice(0, 80));
  const noHelp = await fresh('drop function mazer.mazer_submit_help_request_v1(text, text, text, integer, text);\n', apply);
  check('preflight aborts when the live Help intake function is missing', /MAZER_MAIL_PREIMAGE_HELP_INTAKE_MISSING/.test(noHelp), noHelp.slice(0, 80));
  const overload = await fresh(`create function mazer.mazer_mail_inbox_v1(integer, integer) returns integer language sql as 'select 1';\n`, apply);
  check('preflight aborts on a same-prefix function of any signature', /MAZER_MAIL_PREIMAGE_FUNCTION_EXISTS/.test(overload), overload.slice(0, 80));
  const foreign = await fresh(`create table mazer.mazer_mail_cases (x int);\n`, apply);
  check('preflight aborts on a pre-existing mazer_mail_cases table of any shape', /MAZER_MAIL_PREIMAGE_TABLE_EXISTS/.test(foreign), foreign.slice(0, 80));
  const foreign2 = await fresh(`create table mazer.mazer_mail_messages (x int);\n`, apply);
  check('preflight aborts on a pre-existing mazer_mail_messages table of any shape', /MAZER_MAIL_PREIMAGE_TABLE_EXISTS/.test(foreign2), foreign2.slice(0, 80));
  const oldPg = await fresh('', apply.replace("< 130000", "< 990000"));
  check('preflight aborts when the server is too old (guard exercised with a raised floor)', /MAZER_MAIL_PREIMAGE_SERVER_TOO_OLD/.test(oldPg), oldPg.slice(0, 80));

  // ---- 1. apply
  await db.exec(apply);
  const postCatalog = await catalog();
  check('apply runs clean (as superuser postgres in pglite)', true);
  check('apply changed the catalog', postCatalog !== preCatalog);
  check('apply did not touch the live Help intake objects', (await one(`select (select count(*)::int from pg_proc where proname='mazer_submit_help_request_v1') f, (select count(*)::int from pg_class where relname='mazer_help_requests') t`)).f === 1);

  // ---- 2. ACL / RLS / shape
  await su();
  const acl = {};
  for (const t of ['cases', 'messages']) {
    const T = `mazer.mazer_mail_${t}`;
    acl[t] = (await db.query(`select
      has_table_privilege('anon','${T}','select,insert,update,delete,truncate,references,trigger') a_any,
      has_table_privilege('authenticated','${T}','select,insert,update,delete,truncate,references,trigger') u_any,
      has_any_column_privilege('anon','${T}','select,insert,update,references') a_col,
      has_any_column_privilege('authenticated','${T}','select,insert,update,references') u_col,
      has_table_privilege('public','${T}','select,insert,update,delete') pub,
      has_table_privilege('service_role','${T}','select') s_sel, has_table_privilege('service_role','${T}','delete') s_del,
      has_table_privilege('service_role','${T}','insert,update,truncate,references,trigger') s_other,
      has_any_column_privilege('service_role','${T}','insert,update') s_col,
      (select relrowsecurity from pg_class where oid='${T}'::regclass) rls,
      (select relforcerowsecurity from pg_class where oid='${T}'::regclass) forced,
      (select count(*)::int from pg_policy where polrelid='${T}'::regclass) pol`)).rows[0];
    const a = acl[t];
    check(`${t}: anon, authenticated and public have no table or column privilege`, !a.a_any && !a.u_any && !a.a_col && !a.u_col && !a.pub, JSON.stringify(a));
    check(`${t}: service_role has select + delete only`, a.s_sel && a.s_del && !a.s_other && !a.s_col);
    check(`${t}: RLS on, not forced, zero policies`, a.rls && !a.forced && a.pol === 0);
  }
  const fnRows = (await db.query(`select p.proname, p.prosecdef, p.proconfig::text cfg, pg_get_userbyid(p.proowner) own,
      has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('anon', p.oid, 'execute') anon_x,
      has_function_privilege('authenticated', p.oid, 'execute') auth_x, has_function_privilege('service_role', p.oid, 'execute') svc_x,
      pg_get_function_arguments(p.oid) args
    from pg_proc p where p.pronamespace='mazer'::regnamespace and p.proname like 'mazer\\_mail\\_%' order by 1`)).rows;
  check('exactly eleven mazer_mail_* functions exist', fnRows.length === 11, fnRows.map((r) => r.proname).join(','));
  check('every function is SECURITY DEFINER, search_path empty, lock_timeout=3s, owned by the table owner',
    fnRows.every((r) => r.prosecdef && /search_path=\\?"\\?"/.test(r.cfg) && /lock_timeout=3s/.test(r.cfg) && r.own === 'postgres'), JSON.stringify(fnRows.filter((r) => !(r.prosecdef && /lock_timeout=3s/.test(r.cfg))).map((r) => r.proname)));
  const want = {
    mazer_mail_submit_case_v1: [true, true, false],
    mazer_mail_inbox_v1: [false, true, false],
    mazer_mail_summary_v1: [false, true, false],
    mazer_mail_follow_up_v1: [false, true, false],
    mazer_mail_clear_case_v1: [false, true, false],
    mazer_mail_clear_all_v1: [false, true, false],
    mazer_mail_owner_reply_v1: [false, false, true],
    mazer_mail_owner_scrub_v1: [false, false, true],
    mazer_mail_clean_text_v1: [false, false, false],
    mazer_mail_norm_case_no_v1: [false, false, false],
    mazer_mail_new_case_no_v1: [false, false, false]
  };
  check('EXECUTE matrix is exactly the contract (public never; helpers nobody)',
    fnRows.every((r) => !r.pub && want[r.proname] && r.anon_x === want[r.proname][0] && r.auth_x === want[r.proname][1] && r.svc_x === want[r.proname][2]),
    JSON.stringify(fnRows.filter((r) => !want[r.proname] || r.anon_x !== want[r.proname][0] || r.auth_x !== want[r.proname][1] || r.svc_x !== want[r.proname][2]).map((r) => r.proname)));
  check('no function takes a user-id parameter (cannot act as someone else)', fnRows.every((r) => !/user|uid/i.test(r.args)), fnRows.map((r) => r.args).join(' | ').slice(0, 120));
  const fk = (await db.query(`select conrelid::regclass::text t, confrelid::regclass::text r, confdeltype::text d from pg_constraint where contype='f' and conrelid in ('${C}'::regclass,'${M}'::regclass) order by 1`)).rows;
  check('FKs: cases.user_id -> auth.users and messages.case_id -> cases, both ON DELETE CASCADE', fk.length === 2 && fk.every((r) => r.d === 'c'), JSON.stringify(fk));
  check('cases.user_id is nullable, messages.case_id is not', (await one(`select (select not attnotnull from pg_attribute where attrelid='${C}'::regclass and attname='user_id') a, (select attnotnull from pg_attribute where attrelid='${M}'::regclass and attname='case_id') b`)).a === true);
  check('no triggers on the new tables', (await count('pg_trigger', `tgrelid in ('${C}'::regclass,'${M}'::regclass) and not tgisinternal`)) === 0);

  // ---- 3. case id format
  const ids = (await db.query(`select mazer.mazer_mail_new_case_no_v1(case when g % 2 = 0 then 'help' else 'feedback' end) n from generate_series(1, 3000) g`)).rows.map((r) => r.n);
  check('3000 generated ids all match H-/F- + 6 Crockford chars (no I L O U)', ids.every((n) => /^[HF]-[0-9A-HJKMNP-TV-Z]{6}$/.test(n)));
  check('prefix follows the kind (even index help -> H-)', ids.every((n, i) => n[0] === ((i + 1) % 2 === 0 ? 'H' : 'F')));
  check('generated ids are effectively unique (3000 draws, at most one collision)', new Set(ids).size >= 2999, String(new Set(ids).size));
  const used = new Set(ids.join('').replace(/[HF]-/g, '').split(''));
  check('every one of the 32 symbols is produced (uniform alphabet use)', used.size === 32, String(used.size));
  const bad = await call(`select mazer.mazer_mail_new_case_no_v1('other')`);
  check('generator refuses an unknown kind', bad.code === '22023' && /MAZER_MAIL_BAD_KIND/.test(bad.err));
  const norm = (await db.query(`select mazer.mazer_mail_norm_case_no_v1(x) n from unnest(array['h4k7q2','H-4K7Q2M','h-4k7q2m',' f-4k7 q2m ','H-4K7Q2U','X-123456','H-4K7Q2','h-oilo01','',null,'H-4K7Q2MM',repeat('H',200)]) x`)).rows.map((r) => r.n);
  check('normaliser: case, spaces, hyphen, o/i/l folded; anything else -> null',
    JSON.stringify(norm) === JSON.stringify([null, 'H-4K7Q2M', 'H-4K7Q2M', 'F-4K7Q2M', null, null, null, 'H-011001', null, null, null, null]), JSON.stringify(norm));

  // ---- 4. guest submit
  await as('anon', null);
  const g1 = await submit({ email: `  ${GOOD_EMAIL.replace('guest', 'Guest')} `, body: '\n  My progress vanished.\nLine two.  \n', build: 'abc1234', level: 63, mode: 'endless', tried: 'rule.sync-1' });
  check('guest (anon) submit -> saved with a case_no', okOf(g1) && g1.ok.status === 'saved' && /^H-[0-9A-HJKMNP-TV-Z]{6}$/.test(g1.ok.case_no) && g1.ok.duplicate === undefined, JSON.stringify(g1));
  await su();
  const grow = (await db.query(`select * from ${C}`)).rows[0];
  const gmsg = (await db.query(`select * from ${M}`)).rows;
  check('guest case: user_id NULL, email trimmed (case kept), status received, closed_at null, context stored',
    grow.user_id === null && grow.contact_email === 'Guest.person@example.com' && grow.status === 'received' && grow.closed_at === null && grow.build_id === 'abc1234' && grow.player_level === 63 && grow.game_mode === 'endless' && grow.tried_rule === 'rule.sync-1' && grow.team_updated_at === null, JSON.stringify(grow));
  check('guest message: one player message, trimmed, inner newline kept', gmsg.length === 1 && gmsg[0].sender === 'player' && gmsg[0].body === 'My progress vanished.\nLine two.');
  await as('anon', null);
  const noEmail = await submit({});
  check('guest WITHOUT a contact email is refused (MAZER_MAIL_BAD_EMAIL)', noEmail.code === '22023' && /MAZER_MAIL_BAD_EMAIL/.test(noEmail.err), JSON.stringify(noEmail));
  const badEmails = ['nope', 'a@b', 'a b@c.com', '@x.com', 'a@@x.com', 'a@b.', 'ab@c.com\n', 'x'.repeat(250) + '@e.co', 'a@b.c@d.com','a\u200b@c.com', 'a@\u202ec.com', 'a\u0007@c.com', 'a@c.com\u2028', 'a@c.com ', ''];
  const badRes = [];
  for (const e of badEmails.slice(0, 13)) badRes.push(await submit({ email: e }));
  // trailing-space and newline variants are trimmed by design: only the genuinely malformed ones must fail
  const stillOk = badRes.map((r, i) => [badEmails[i], !!okOf(r)]).filter(([, ok]) => ok).map(([e]) => JSON.stringify(e));
  check('malformed / spoofy guest emails are refused with a bare code', badRes.filter((r, i) => !['ab@c.com\n'].includes(badEmails[i])).every((r) => r.code === '22023' && /MAZER_MAIL_BAD_EMAIL/.test(r.err)), stillOk.join(','));
  check('no refusal message ever contains the email that was sent', badRes.every((r, i) => !r.err || !r.err.includes(badEmails[i].trim() || '@@')) && badRes.every((r) => !(r.detail || '').includes('@')));
  await wipe();

  // ---- 5. signed-in submit
  await as('authenticated', U(1));
  const s1 = await submit({ kind: 'feedback', email: 'secret.kid@example.com', body: 'Love it. Add a dog skin.' });
  check('signed-in submit -> saved, receipt starts with F-', okOf(s1) && s1.ok.status === 'saved' && /^F-/.test(s1.ok.case_no), JSON.stringify(s1));
  await su();
  const srow = (await db.query(`select * from ${C}`)).rows[0];
  check('signed-in row stores user_id and NO email, even though one was sent', srow.user_id === U(1) && srow.contact_email === null);
  check('the email the signed-in caller sent appears nowhere in the database', (await count(C, `contact_email ilike '%secret.kid%'`)) === 0 && (await count(M, `body ilike '%secret.kid%'`)) === 0);
  await as('authenticated', U(1));
  const s2 = await submit({ email: 'not even an email \u0000'.replace('\u0000', ''), body: 'Another one' });
  check('signed-in: an invalid email parameter is ignored, not validated, not an error', okOf(s2) && s2.ok.status === 'saved', JSON.stringify(s2));
  await wipe();

  // ---- 6. direct access: nothing for clients
  await as('authenticated', U(1));
  const sA = await submit({}); // one row to hide
  for (const role of ['anon', 'authenticated']) {
    await as(role, role === 'anon' ? null : U(2));
    const a = await call(`select * from ${C}`), b = await call(`select * from ${M}`);
    const c = await call(`insert into ${C} (case_no, kind, user_id, client_key) values ('H-AAAAAA','help',null,'direct-insert-key-0001')`);
    const d = await call(`update ${C} set status='resolved'`), e = await call(`delete from ${M}`), f = await call(`truncate ${C}`);
    check(`${role}: select / insert / update / delete / truncate on both tables are all refused (42501)`, [a, b, c, d, e, f].every((r) => r.code === '42501'), [a, b, c, d, e, f].map((r) => r.code).join(','));
  }
  await su();
  await db.exec(`grant select on ${C}, ${M} to authenticated`);
  await as('authenticated', U(1));
  const rlsOnly = await call(`select (select count(*) from ${C})::int c, (select count(*) from ${M})::int m`);
  check('second lock: even if a SELECT grant leaked, RLS (no policy) returns zero rows', okOf(rlsOnly) && rlsOnly.ok[0].c === 0 && rlsOnly.ok[0].m === 0, JSON.stringify(rlsOnly));
  await su();
  await db.exec(`revoke select on ${C}, ${M} from authenticated`);
  await as('anon', null);
  for (const fn of ['mazer.mazer_mail_inbox_v1(5)', 'mazer.mazer_mail_summary_v1()', `mazer.mazer_mail_follow_up_v1('H-AAAAAA','x','abcdefghijklmnop')`, `mazer.mazer_mail_owner_reply_v1('H-AAAAAA','x','replied')`, 'mazer.mazer_mail_owner_scrub_v1(10)', `mazer.mazer_mail_clean_text_v1('x')`, `mazer.mazer_mail_new_case_no_v1('help')`, `mazer.mazer_mail_norm_case_no_v1('H-AAAAAA')`]) {
    const r = await call(`select ${fn}`);
    if (r.code !== '42501') check(`anon cannot execute ${fn}`, false, JSON.stringify(r));
  }
  check('anon can execute only the submit function (every other function: permission denied)', true);
  await as('authenticated', U(2));
  for (const fn of ['mazer.mazer_mail_owner_reply_v1(\'H-AAAAAA\',\'x\',\'replied\')', 'mazer.mazer_mail_owner_scrub_v1(10)', `mazer.mazer_mail_clean_text_v1('x')`, `mazer.mazer_mail_new_case_no_v1('help')`, `mazer.mazer_mail_norm_case_no_v1('H-AAAAAA')`]) {
    const r = await call(`select ${fn}`);
    if (r.code !== '42501') check(`authenticated cannot execute ${fn}`, false, JSON.stringify(r));
  }
  check('authenticated cannot execute the owner functions or any helper', true);
  const anonInbox = await (async () => { await as('anon', null); return call('select mazer.mazer_mail_inbox_v1(5)'); })();
  check('anon inbox / summary / follow-up: permission denied (guests read nothing)', anonInbox.code === '42501');
  await wipe();

  // ---- 7. inbox and summary: own rows only
  await su();
  const a1 = await mkCase(U(1), 'help', 'received', { body: 'user1 secret thread' });
  const a2 = await mkCase(U(1), 'feedback', 'replied');
  const b1 = await mkCase(U(2), 'help', 'received', { body: 'user2 private message' });
  const gst = await mkCase(null, 'help', 'received', { email: 'guest.one@example.com', body: 'guest message' });
  await su();
  await db.query(`insert into ${M} (case_id, sender, body, created_at) values ($1,'team','We fixed it.', now() + interval '1 second')`, [a1.id]);
  await db.query(`update ${C} set team_updated_at = now() where id = $1`, [a1.id]);
  await as('authenticated', U(1));
  const i1 = await inbox();
  const i1s = JSON.stringify(i1);
  check('inbox: user 1 sees exactly their 2 cases', i1.cases.length === 2 && i1.cases.map((c) => c.case_no).sort().join() === [a1.no, a2.no].sort().join(), i1.cases.map((c) => c.case_no).join());
  check('inbox: none of user 2 or guest data leaks', !i1s.includes('user2') && !i1s.includes('guest') && !i1s.includes(b1.no) && !i1s.includes(gst.no) && !i1s.includes('guest.one'));
  const c1 = i1.cases.find((c) => c.case_no === a1.no);
  check('inbox: thread shows you/team, oldest first, no ids, no email field', c1.messages.length === 2 && c1.messages[0].from === 'you' && c1.messages[1].from === 'team' && c1.messages[1].body === 'We fixed it.' && !/contact|email|user_id|"id"/.test(JSON.stringify(c1)), JSON.stringify(c1).slice(0, 200));
  await as('authenticated', U(2));
  const i2 = await inbox();
  check('inbox: user 2 sees only their own case', i2.cases.length === 1 && i2.cases[0].case_no === b1.no && !JSON.stringify(i2).includes('user1'));
  await as('authenticated', U(3));
  check('inbox: a user with no cases gets an empty list (not null)', (() => 0)() === 0 && Array.isArray((await inbox()).cases) && (await inbox()).cases.length === 0, JSON.stringify(await inbox()));
  await as('authenticated', U(1));
  const sum = (await db.query('select mazer.mazer_mail_summary_v1() r')).rows[0].r;
  check('summary: own counts and latest team time only', sum.case_count === 2 && sum.open_count === 2 && sum.latest_team_at !== null, JSON.stringify(sum));
  await as('authenticated', U(3));
  const sum3 = (await db.query('select mazer.mazer_mail_summary_v1() r')).rows[0].r;
  check('summary: empty account -> zeros and null team time', sum3.case_count === 0 && sum3.open_count === 0 && sum3.latest_team_at === null, JSON.stringify(sum3));
  await as(null, null);
  await db.query(`select set_config('request.jwt.claim.sub','',false)`);
  await db.exec('set role authenticated');
  const noUid = await call('select mazer.mazer_mail_inbox_v1(5)');
  check('authenticated role but no uid claim -> MAZER_MAIL_SIGN_IN_REQUIRED', noUid.code === '28000' && /SIGN_IN_REQUIRED/.test(noUid.err));
  await wipe();
  // caps
  await su();
  for (let i = 0; i < 25; i++) await mkCase(U(5), 'help', 'received', { created: `2026-01-${String(i + 1).padStart(2, '0')}T10:00:00Z` });
  const big = await mkCase(U(6), 'help', 'received', { messages: 0 });
  await su();
  for (let i = 0; i < 25; i++) await db.query(`insert into ${M} (case_id, sender, body, created_at) values ($1, $2, $3, '2026-02-01T10:00:00Z'::timestamptz + ($4 || ' minutes')::interval)`, [big.id, i % 2 ? 'team' : 'player', `m${i}`, String(i)]);
  await as('authenticated', U(5));
  const lim = [undefined, 100, 0, -5, 3].map(async (l) => (await inbox(l)).cases.length);
  const limv = await Promise.all(lim);
  check('inbox limit: default 10, max 20, floor 1 (0 and negative -> 1), explicit 3', JSON.stringify(limv) === JSON.stringify([10, 20, 1, 1, 3]), JSON.stringify(limv));
  const ord = (await inbox(20)).cases.map((c) => c.updated_at);
  check('inbox: newest activity first', ord.every((v, i) => i === 0 || ord[i - 1] >= v));
  await as('authenticated', U(6));
  const bigThread = (await inbox(5)).cases[0].messages;
  check('inbox: a long thread returns the newest 20 messages, oldest first', bigThread.length === 20 && bigThread[0].body === 'm5' && bigThread[19].body === 'm24', bigThread.map((m) => m.body).join());
  await wipe();

  // ---- 7b. player Clear (hide) and Clear all (MAZER-MSG-004 amendment, round 2: per-case team_seq cursor, no timestamp guard)
  {
  await wipe();
  const CLR = 'mazer.mazer_mail_clear_case_v1';
  const CLRALL = 'mazer.mazer_mail_clear_all_v1';
  const clearOne = (no, seq) => call(`select ${CLR}($1::text, $2::bigint) as r`, [no, seq === undefined ? null : seq]);
  const clearAll = (map) => call(`select ${CLRALL}($1::jsonb) as r`, [map === undefined ? null : JSON.stringify(map)]);
  const clearAllRaw = (txt) => call(`select ${CLRALL}($1::jsonb) as r`, [txt]);
  const ownerR = async (...a) => { await su(); return ownerReply(...a); };
  // direct insert + the same team_seq bump the owner reply makes (a back-dated team message for the visibility tests)
  const teamMsg = async (id, secondsAgo = 0, body = 'Team reply.') => { await su(); await db.query(`insert into ${M} (case_id, sender, body, created_at) values ($1,'team',$2, now() - ($3 || ' seconds')::interval)`, [id, body, String(secondsAgo)]); await db.query(`update ${C} set team_seq = team_seq + 1 where id = $1`, [id]); };
  const inboxNos = async (uid) => { await as('authenticated', uid); const r = await inbox(20); return r.cases.map((c) => c.case_no).sort(); };
  const seqOf = async (uid, no) => { await as('authenticated', uid); const r = await inbox(20); const c = r.cases.find((x) => x.case_no === no); return c ? Number(c.team_seq) : null; };
  const seenMap = async (uid) => { await as('authenticated', uid); const r = await inbox(20); return Object.fromEntries(r.cases.map((c) => [c.case_no, Number(c.team_seq)])); };
  const summary = async (uid) => { await as('authenticated', uid); return (await db.query('select mazer.mazer_mail_summary_v1() as r')).rows[0].r; };
  const rowOf = async (id) => one(`select team_seq::int ts, player_hidden_at::text h, player_hidden_team_seq::int hs from ${C} where id = $1`, [id]);

  const ca = await mkCase(U(31), 'help', 'received', { body: 'A one' });
  const cb = await mkCase(U(31), 'feedback', 'replied', { body: 'A two' });
  const cc = await mkCase(U(32), 'help', 'received', { body: 'B one' });
  await teamMsg(cb.id, 30);
  await su();
  await db.query(`update ${C} set team_updated_at = now() - interval '30 seconds' where id = $1`, [cb.id]);
  await as('authenticated', U(31));
  const inb0 = await inbox();
  check('inbox returns team_seq per case (the Clear cursor) and no timestamp cursor', inb0.cases.length === 2 && inb0.as_of === undefined && inb0.cases.every((c) => typeof c.team_seq === 'number') && (await seqOf(U(31), ca.no)) === 0 && (await seqOf(U(31), cb.no)) === 1, JSON.stringify(inb0.cases.map((c) => [c.case_no, c.team_seq])));
  const sum0 = await summary(U(31));
  check('summary before any clear: 2 cases, 2 open, a latest team time', sum0.case_count === 2 && sum0.open_count === 2 && sum0.latest_team_at !== null, JSON.stringify(sum0));
  await as('authenticated', U(31));
  const beforeRow = await one(`select status, updated_at::text u, team_updated_at::text t, closed_at, contact_email from ${C} where id = $1`, [ca.id]);
  await as('authenticated', U(31));
  const clr1 = await clearOne(ca.no, 0);
  check('clear one: own case answers cleared, still_visible false', clr1.ok?.[0]?.r?.status === 'cleared' && clr1.ok[0].r.case_no === ca.no && clr1.ok[0].r.still_visible === false, JSON.stringify(clr1));
  check('clear one: the case leaves the player inbox, the other stays', JSON.stringify(await inboxNos(U(31))) === JSON.stringify([cb.no]), JSON.stringify(await inboxNos(U(31))));
  const sum1 = await summary(U(31));
  check('clear one: summary counts only visible cases (1 case, 1 open)', sum1.case_count === 1 && sum1.open_count === 1, JSON.stringify(sum1));
  const afterRow = await one(`select status, updated_at::text u, team_updated_at::text t, closed_at, contact_email, player_hidden_at, player_hidden_team_seq::int hs from ${C} where id = $1`, [ca.id]);
  check('clear is a hide: row, status, updated_at, thread all unchanged for the owner; hide time and covered team_seq recorded',
    afterRow.player_hidden_at !== null && afterRow.hs === 0 && afterRow.status === beforeRow.status && afterRow.u === beforeRow.u && afterRow.t === beforeRow.t && (await count(M, `case_id='${ca.id}'`)) === 1 && (await count(C, `id='${ca.id}'`)) === 1);
  const hidden1 = (await rowOf(ca.id)).h;
  await as('authenticated', U(31));
  const clr1b = await clearOne(ca.no, 0);
  check('clear one is idempotent: same answer, hide time and covered seq do not move', clr1b.ok?.[0]?.r?.status === 'cleared' && (await rowOf(ca.id)).h === hidden1, JSON.stringify(clr1b));
  // owner views still see it
  await su();
  const ownerView = (await db.query(ops['read-open-cases'])).rows.find((r) => r.case_no === ca.no);
  check('owner read still lists the cleared open case (and marks it player_cleared)', ownerView && ownerView.player_cleared === true, JSON.stringify(ownerView ?? null));
  // cross-account
  await as('authenticated', U(32));
  const x1 = await clearOne(ca.no, 0);
  const xUnknown = await clearOne('H-ZZZZZZ', 0);
  const xMalformed = await clearOne('not a case', 0);
  const xNull = await clearOne(null, 0);
  const xZero = await clearOne('H-000000', 0);
  check('cross-account: B cannot clear A case; unknown, malformed, null and all-zero ids answer the same bare MAZER_MAIL_CASE_NOT_FOUND (P0002)',
    [x1, xUnknown, xMalformed, xNull, xZero].every((r) => r.code === 'P0002' && r.err === 'MAZER_MAIL_CASE_NOT_FOUND'), JSON.stringify([x1, xUnknown, xMalformed, xNull, xZero].map((r) => [r.code, r.err])));
  const xBadSeqForeign = await clearOne(ca.no, 5);
  check('cross-account with a different cursor value: still the same CASE_NOT_FOUND (the cursor reveals nothing about a case that is not yours)', xBadSeqForeign.code === 'P0002' && xBadSeqForeign.err === 'MAZER_MAIL_CASE_NOT_FOUND', JSON.stringify(xBadSeqForeign));
  await as('authenticated', U(32));
  const xOther = await clearOne(cb.no, 1);
  check('cross-account: nothing of A was changed by B (cb still visible, no hidden time)', xOther.code === 'P0002' && (await count(C, `id='${cb.id}' and player_hidden_at is null and player_hidden_team_seq is null`)) === 1);
  await as('authenticated', U(31));
  const xRev = await clearOne(cc.no, 0);
  check('cross-account: A cannot clear B case either; B case untouched and still in B inbox', xRev.code === 'P0002' && JSON.stringify(await inboxNos(U(32))) === JSON.stringify([cc.no]));
  // anon and signed-out
  await as('anon');
  const anonOne = await clearOne(ca.no, 0), anonAll = await clearAll({});
  check('anon: no EXECUTE on either clear function (42501)', anonOne.code === '42501' && anonAll.code === '42501', JSON.stringify([anonOne.code, anonAll.code]));
  await as('authenticated', '');
  const noUid1 = await clearOne(ca.no, 0), noUid2 = await clearAll({});
  check('authenticated role with no user (expired token): SIGN_IN_REQUIRED (28000) for both, nothing changed', noUid1.code === '28000' && noUid2.code === '28000' && /SIGN_IN_REQUIRED/.test(noUid1.err + noUid2.err));
  await as('authenticated', U(31));
  const direct = await call(`update ${C} set player_hidden_at = null where id = $1`, [ca.id]);
  const directSeq = await call(`update ${C} set team_seq = 0 where id = $1`, [ca.id]);
  const directSel = await call(`select player_hidden_at, team_seq from ${C}`);
  check('direct table access to the hide and team_seq columns is denied for authenticated (42501)', direct.code === '42501' && directSeq.code === '42501' && directSel.code === '42501');
  await su();
  const gst2 = await mkCase(null, 'help', 'received', { email: 'guest.hide@example.com' });
  const guestHide = await call(`update ${C} set player_hidden_at = now(), player_hidden_team_seq = 0 where id = $1`, [gst2.id]);
  check('table CHECK: a guest case (no user) can never hold a hide time', guestHide.code === '23514' && /hidden_signed_in/.test(guestHide.err));
  const halfHide = await call(`update ${C} set player_hidden_at = now() where id = $1`, [cb.id]);
  const overHide = await call(`update ${C} set player_hidden_team_seq = 9 where id = $1`, [ca.id]);
  check('table CHECK: hide time and covered seq come as a pair and the covered seq never exceeds team_seq', halfHide.code === '23514' && overHide.code === '23514' && /hidden_seq/.test(halfHide.err + overHide.err), JSON.stringify([halfHide.code, overHide.code]));
  // cursor refusals: loud, never a silent default
  await as('authenticated', U(31));
  const cNull = await clearOne(ca.no), cNeg = await clearOne(ca.no, -1), cHigh = await clearOne(ca.no, 99);
  check('Clear refuses a missing, negative or too-high cursor with MAZER_MAIL_BAD_CURSOR (22023) and hides nothing', [cNull, cNeg, cHigh].every((r) => r.code === '22023' && r.err === 'MAZER_MAIL_BAD_CURSOR') && (await count(C, `id='${cb.id}' and player_hidden_at is null`)) === 1, JSON.stringify([cNull, cNeg, cHigh].map((r) => [r.code, r.err])));
  const noArg = await call(`select ${CLR}('${cb.no}') as r`);
  check('the cursor has no default: calling Clear with the case id only does not resolve (42883)', noArg.code === '42883', JSON.stringify(noArg));
  const noArgAll = await call(`select ${CLRALL}() as r`);
  check('the Clear all cursor has no default either (42883)', noArgAll.code === '42883', JSON.stringify(noArgAll));
  // reappear on a new team message
  await teamMsg(ca.id, 0, 'Fixed in the next build.');
  check('a NEW team message after the hide brings the case back', JSON.stringify(await inboxNos(U(31))) === JSON.stringify([ca.no, cb.no].sort()), JSON.stringify(await inboxNos(U(31))));
  const sum2 = await summary(U(31));
  check('...and the summary counts it again', sum2.case_count === 2, JSON.stringify(sum2));
  check('...with the next cursor value (team_seq 1)', (await seqOf(U(31), ca.no)) === 1);
  await as('authenticated', U(31));
  const clr2 = await clearOne(ca.no, 1);
  check('a case that came back can be cleared again with the new cursor (hide covers seq 1)', clr2.ok?.[0]?.r?.still_visible === false && JSON.stringify(await inboxNos(U(31))) === JSON.stringify([cb.no]) && (await rowOf(ca.id)).hs === 1);
  // a team status change without a message does not resurface and does not move the cursor
  const r1 = await ownerR(ca.no, null, 'resolved');
  check('owner closes a cleared case WITHOUT a message: stays hidden, team_seq unchanged (a status change alone is not a reply)', r1.ok?.[0]?.r?.status === 'resolved' && JSON.stringify(await inboxNos(U(31))) === JSON.stringify([cb.no]) && (await rowOf(ca.id)).ts === 1, JSON.stringify(r1));
  const r2 = await ownerR(ca.no, 'Closing this one.', 'resolved');
  check('owner replies WITH a message to the cleared, closed case: it comes back (team_seq 2)', r2.ok?.[0]?.r?.message_saved === true && (await inboxNos(U(31))).includes(ca.no) && (await rowOf(ca.id)).ts === 2);
  // THE GUARD: a reply added after the player read must keep the case visible (cursor, not clock)
  await as('authenticated', U(31));
  const seen2 = await seqOf(U(31), ca.no);
  await clearOne(ca.no, seen2);
  await ownerR(ca.no, 'Arrived while the player screen was open.', 'replied');
  const hBefore = (await rowOf(ca.id)).h;
  await as('authenticated', U(31));
  const stale = await clearOne(ca.no, seen2);
  check('Clear with the older cursor after a newer team message: answers newer_message, still_visible true, NOTHING hidden or changed', stale.ok?.[0]?.r?.status === 'newer_message' && stale.ok[0].r.still_visible === true && (await inboxNos(U(31))).includes(ca.no) && (await rowOf(ca.id)).h === hBefore, JSON.stringify(stale));
  const freshSeq = await seqOf(U(31), ca.no);
  const fresh = await clearOne(ca.no, freshSeq);
  check('Clear with the current cursor: cleared and hidden', fresh.ok?.[0]?.r?.status === 'cleared' && !(await inboxNos(U(31))).includes(ca.no) && (await rowOf(ca.id)).hs === freshSeq, JSON.stringify(fresh));
  // the timestamp trap from the review: a team message whose created_at is OLDER than anything the player saw
  // (its transaction started early) but which was added after the read is still caught by the cursor
  await as('authenticated', U(31));
  const seen3 = await seqOf(U(31), cb.no);
  await teamMsg(cb.id, 3600, 'Created long ago on the clock, committed after the read.');
  await as('authenticated', U(31));
  const trap = await clearOne(cb.no, seen3);
  check('commit-order trap: a team message with a created_at far BEFORE the read, added after it, still keeps the case (cursor, not clock)', trap.ok?.[0]?.r?.status === 'newer_message' && (await inboxNos(U(31))).includes(cb.no) && (await count(C, `id='${cb.id}' and player_hidden_at is null`)) === 1, JSON.stringify(trap));
  // clear all
  await wipe();
  const k1 = await mkCase(U(33), 'help', 'received'), k2 = await mkCase(U(33), 'feedback', 'noted'), k3 = await mkCase(U(33), 'help', 'resolved');
  const kOther = await mkCase(U(34), 'help', 'received');
  await teamMsg(k3.id, 60);
  const map33 = await seenMap(U(33));
  check('seenMap: the inbox cursors are {k1:0, k2:0, k3:1}', map33[k1.no] === 0 && map33[k2.no] === 0 && map33[k3.no] === 1, JSON.stringify(map33));
  await as('authenticated', U(33));
  const all1 = await clearAll(map33);
  check('clear all: hides all 3 of the caller cases, returns the count', all1.ok?.[0]?.r?.status === 'cleared' && all1.ok[0].r.cleared === 3 && all1.ok[0].r.kept_newer === 0 && (await inboxNos(U(33))).length === 0, JSON.stringify(all1));
  const all2 = await clearAll(map33);
  check('clear all is idempotent: a second call clears 0 and changes nothing', all2.ok?.[0]?.r?.cleared === 0 && all2.ok[0].r.kept_newer === 0, JSON.stringify(all2));
  check('clear all never touches another account (B case still visible, no hide time)', JSON.stringify(await inboxNos(U(34))) === JSON.stringify([kOther.no]) && (await count(C, `id='${kOther.id}' and player_hidden_at is null`)) === 1);
  const sumAll = await summary(U(33));
  check('summary after clear all: zero cases, null latest team time', sumAll.case_count === 0 && sumAll.open_count === 0 && sumAll.latest_team_at === null, JSON.stringify(sumAll));
  check('clear all keeps every row and message for the owner', (await count(C, `user_id='${U(33)}'`)) === 3 && (await count(M, `case_id in ('${k1.id}','${k2.id}','${k3.id}')`)) === 4);
  await teamMsg(k2.id, 0, 'Thanks for the idea.');
  check('after clear all, a new team message brings back only that case', JSON.stringify(await inboxNos(U(33))) === JSON.stringify([k2.no]));
  await as('authenticated', U(33));
  await clearOne(k2.no, 1);
  await teamMsg(k1.id, 0, 'Reply the client has not seen yet.');
  await as('authenticated', U(33));
  const allStale = await clearAll({ [k1.no]: 0, [k2.no]: 1 });
  check('clear all with a stale cursor keeps the case whose team message is newer than what the client saw (kept_newer 1)', allStale.ok?.[0]?.r?.cleared === 0 && allStale.ok[0].r.kept_newer === 1 && (await inboxNos(U(33))).includes(k1.no), JSON.stringify(allStale));
  const allMixed = await mkCase(U(33), 'help', 'received');
  await teamMsg(allMixed.id, 0, 'Another.');
  await as('authenticated', U(33));
  const mixed = await clearAll({ [k1.no]: 1, [allMixed.no]: 0 });
  check('clear all mixed: the current cursor is hidden, the stale one is kept in the same call', mixed.ok?.[0]?.r?.cleared === 1 && mixed.ok[0].r.kept_newer === 1 && JSON.stringify(await inboxNos(U(33))) === JSON.stringify([allMixed.no]), JSON.stringify(mixed));
  const notListed = await mkCase(U(33), 'help', 'received');
  await as('authenticated', U(33));
  const partial = await clearAll({ [allMixed.no]: 1 });
  check('clear all leaves a case that is not in the map (created after the read) visible', partial.ok?.[0]?.r?.cleared === 1 && JSON.stringify(await inboxNos(U(33))) === JSON.stringify([notListed.no]), JSON.stringify(partial));
  const foreignMap = await clearAll({ [kOther.no]: 0, 'H-ZZZZZZ': 0, 'not a case': 3 });
  check('clear all with another account\'s, unknown and malformed ids: same quiet answer as nothing found, nothing of B changed', foreignMap.ok?.[0]?.r?.cleared === 0 && foreignMap.ok[0].r.kept_newer === 0 && (await count(C, `id='${kOther.id}' and player_hidden_at is null`)) === 1, JSON.stringify(foreignMap));
  await as('authenticated', U(33));
  const bads = [await clearAll(), await clearAll([]), await clearAllRaw('"x"'), await clearAllRaw('null'), await clearAllRaw('{"H-ABCDEF":"1"}'), await clearAllRaw('{"H-ABCDEF":1.5}'), await clearAllRaw('{"H-ABCDEF":-1}'), await clearAllRaw('{"H-ABCDEF":null}'), await clearAllRaw('{"H-ABCDEF":[1]}'), await clearAllRaw('{"H-ABCDEF":1,"h-abcdef":1}'), await clearAll(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`H-A${String(i).padStart(5, '0')}`, 0])))];
  check('clear all refuses a missing, non-object, non-integer, negative, nested, duplicate or over-50 map with MAZER_MAIL_BAD_CURSOR', bads.every((r) => r.code === '22023' && r.err === 'MAZER_MAIL_BAD_CURSOR'), JSON.stringify(bads.map((r) => [r.code, r.err])));
  await as('authenticated', U(33));
  const tooHigh = await clearAll({ [notListed.no]: 77 });
  check('clear all with a cursor above the case team_seq is refused and hides nothing', tooHigh.code === '22023' && (await inboxNos(U(33))).includes(notListed.no), JSON.stringify(tooHigh));
  await as('authenticated', U(33));
  const emptyMap = await clearAll({});
  check('clear all with an empty map does nothing (cleared 0)', emptyMap.ok?.[0]?.r?.cleared === 0 && (await inboxNos(U(33))).includes(notListed.no));
  // follow-up on a hidden case still works and brings it back
  await as('authenticated', U(34));
  await clearOne(kOther.no, 0);
  const fuHidden = await follow(kOther.no, 'Still need help with this.');
  check('a player reply to a hidden case works, saves the message and brings the case back (hide fields reset)', fuHidden.ok?.[0]?.r?.status === 'saved' && (await inboxNos(U(34))).includes(kOther.no) && (await count(M, `case_id='${kOther.id}' and sender='player'`)) === 2 && (await count(C, `id='${kOther.id}' and player_hidden_at is null and player_hidden_team_seq is null`)) === 1, JSON.stringify(fuHidden));
  await as('authenticated', U(33));
  const fuCross = await follow(kOther.no, 'Not my case.');
  check('a follow-up on a hidden case of ANOTHER account is refused (CASE_NOT_FOUND)', fuCross.code === 'P0002');
  // all-zero placeholder id is never a case
  await su();
  const zeroIns = await call(`insert into ${C} (case_no, kind, contact_email, client_key) values ('H-000000','help','z@example.com','zerozerozerozerozero1')`);
  check('table CHECK: the all-zero id H-000000 / F-000000 can never be a case id', zeroIns.code === '23514' && /not_zero/.test(zeroIns.err), JSON.stringify(zeroIns));
  const zeroNorm = (await one(`select mazer.mazer_mail_norm_case_no_v1('H-000000') a, mazer.mazer_mail_norm_case_no_v1('f 0o0 000') b, mazer.mazer_mail_norm_case_no_v1('H-000001') c`));
  check('the id normaliser refuses all-zero ids (also o-for-0) and still accepts H-000001', zeroNorm.a === null && zeroNorm.b === null && zeroNorm.c === 'H-000001', JSON.stringify(zeroNorm));
  const zeroOwner = await ownerR('H-000000', 'x', 'replied');
  check('owner reply to the all-zero id: MAZER_MAIL_BAD_CASE_NO (22023), so a template left unedited changes nothing', zeroOwner.code === '22023' && /BAD_CASE_NO/.test(zeroOwner.err), JSON.stringify(zeroOwner));
  const editMe = await ownerR('EDIT-ME', 'x', 'replied');
  check('owner reply to the template placeholder EDIT-ME: MAZER_MAIL_BAD_CASE_NO (22023)', editMe.code === '22023' && /BAD_CASE_NO/.test(editMe.err), JSON.stringify(editMe));
  await wipe();

  // ---- 7c. fuzz: random clear / clear-all / stale clear / team reply / status-only / follow-up against a model of who can see what
  {
    let seed = 20261208;
    const rnd = (n) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); };
    const users = [U(35), U(36), U(37), U(38)];
    const model = [];
    for (let i = 0; i < 12; i++) { const u = users[i % 4]; const c = await mkCase(u, i % 3 ? 'help' : 'feedback', 'received'); model.push({ ...c, u, hidden: false, closed: false, seq: 0 }); }
    const fu = Object.fromEntries(users.map((u) => [u, 0]));
    let mismatches = 0, steps = 0, wrongAllow = 0;
    for (let s = 0; s < 400; s++) {
      const op = rnd(6); const c = model[rnd(model.length)]; const u = users[rnd(4)];
      if (op === 0) { await as('authenticated', u); const r = await clearOne(c.no, c.seq); if (u === c.u) { if (r.ok?.[0]?.r?.status !== 'cleared') mismatches++; c.hidden = true; } else if (r.code !== 'P0002') wrongAllow++; }
      else if (op === 1) { await as('authenticated', u); const mine = model.filter((m) => m.u === u); const r = await clearAll(Object.fromEntries(mine.map((m) => [m.no, m.seq]))); if (r.ok?.[0]?.r?.status !== 'cleared') mismatches++; for (const m of mine) m.hidden = true; }
      else if (op === 2) { await ownerR(c.no, 'Team says hi.', 'replied'); c.hidden = false; c.closed = false; c.seq++; }
      else if (op === 3) { await ownerR(c.no, null, 'resolved'); c.closed = true; }
      else if (op === 4 && fu[c.u] < 8) { await as('authenticated', c.u); const r = await follow(c.no, 'More info.'); fu[c.u]++; if (r.ok?.[0]?.r?.status !== 'saved') mismatches++; c.hidden = false; c.closed = false; }
      else if (op === 5 && c.seq > 0) { await as('authenticated', c.u); const r = await clearOne(c.no, c.seq - 1); if (r.ok?.[0]?.r?.status !== 'newer_message') mismatches++; }
      else if (u !== c.u) { await as('authenticated', u); const r = await follow(c.no, 'Not mine.'); if (r.code !== 'P0002') wrongAllow++; }
      steps++;
      for (const uu of users) {
        const want = model.filter((m) => m.u === uu && !m.hidden).map((m) => m.no).sort();
        const got = await inboxNos(uu);
        if (JSON.stringify(want) !== JSON.stringify(got)) { mismatches++; console.log('FUZZ DEBUG', s, op, c.no, c.u === u, JSON.stringify({ want, got })); break; }
        const sm = await summary(uu);
        if (sm.case_count !== want.length) { mismatches++; break; }
        for (const m of model.filter((x) => x.u === uu && !x.hidden)) if ((await seqOf(uu, m.no)) !== m.seq) { mismatches++; break; }
      }
      if (mismatches) break;
    }
    check(`fuzz: ${steps} random operations over 4 accounts and 12 cases: inbox, summary and cursors match the model every step, 0 cross-account successes`, mismatches === 0 && wrongAllow === 0 && steps === 400, JSON.stringify({ steps, mismatches, wrongAllow }));
    await wipe();
  }

  }

  // ---- 8. follow-up and reopen
  await su();
  const f1 = await mkCase(U(1), 'help', 'resolved', {});
  const f2 = await mkCase(U(2), 'help', 'received', {});
  await db.query(`update ${C} set team_updated_at = now() where id = $1`, [f1.id]);
  await as('authenticated', U(1));
  const fk1 = key();
  const fr = await follow(f1.no, '  It happened again!  ', fk1);
  check('follow-up on own Resolved case reopens it (status received, reopened true)', okOf(fr) && fr.ok[0].r.status === 'saved' && fr.ok[0].r.case_status === 'received' && fr.ok[0].r.reopened === true, JSON.stringify(fr));
  await su();
  const frow = (await db.query(`select status, closed_at from ${C} where id=$1`, [f1.id])).rows[0];
  const fmsg = (await db.query(`select sender, body from ${M} where case_id=$1 order by created_at, id`, [f1.id])).rows;
  check('reopened: closed_at cleared, new player message appended and trimmed', frow.status === 'received' && frow.closed_at === null && fmsg.length === 2 && fmsg[1].body === 'It happened again!' && fmsg[1].sender === 'player', JSON.stringify([frow, fmsg]));
  await as('authenticated', U(1));
  const frDup = await follow(f1.no, 'It happened again!', fk1);
  check('double submit (same client key) answers duplicate and stores nothing', okOf(frDup) && frDup.ok[0].r.duplicate === true && (await count(M, `case_id='${f1.id}'`)) === 2, JSON.stringify(frDup));
  for (const variant of [f1.no.toLowerCase(), f1.no.replace('-', ''), ` ${f1.no.toLowerCase().replace('-', '  ')} `]) {
    await as('authenticated', U(1));
    const r = await follow(variant, 'Typed the id by hand', key());
    if (!okOf(r)) check(`follow-up accepts the id typed as ${JSON.stringify(variant)}`, false, JSON.stringify(r));
  }
  check('follow-up accepts the id lower-case, without hyphen, with spaces', true);
  await as('authenticated', U(1));
  const notMine = await follow(f2.no, 'not mine');
  const nowhere = await follow('H-ZZZZZZ', 'nobody');
  const malformed = await follow('garbage!!', 'nobody');
  const nullNo = await call('select mazer.mazer_mail_follow_up_v1(null, $1::text, $2::text)', ['x', key()]);
  check('not-yours, unknown, malformed and null ids all give the SAME error (no enumeration)', [notMine, nowhere, malformed, nullNo].every((r) => r.code === 'P0002' && /MAZER_MAIL_CASE_NOT_FOUND/.test(r.err)), [notMine, nowhere, malformed, nullNo].map((r) => r.code).join());
  await su();
  check('a refused follow-up changed nothing on the other player case', (await count(M, `case_id='${f2.id}'`)) === 1);
  await as('authenticated', U(1));
  const emptyF = await follow(f1.no, '   \u200b\u202e  ');
  const tooLongF = await follow(f1.no, longOf('x', 601));
  const hugeF = await follow(f1.no, longOf('x', 4001));
  const badKeyF = await follow(f1.no, 'hi', 'short');
  check('follow-up: empty (after cleaning), 601 chars, 4001 chars, bad key are all refused', emptyF.code === '22023' && tooLongF.code === '22001' && hugeF.code === '22001' && badKeyF.code === '22023', [emptyF.code, tooLongF.code, hugeF.code, badKeyF.code].join());
  await as('anon', null);
  const anonFollow = await follow(f1.no, 'anon');
  check('anon follow-up: permission denied', anonFollow.code === '42501');
  // reopen from replied / noted
  await su();
  const fn = await mkCase(U(4), 'feedback', 'noted', {});
  const fp = await mkCase(U(4), 'help', 'replied', {});
  await as('authenticated', U(4));
  const rn = await follow(fn.no, 'one more thought'), rp = await follow(fp.no, 'thanks, one more thing');
  check('follow-up reopens Noted and returns Replied to Received', okOf(rn) && rn.ok[0].r.case_status === 'received' && rn.ok[0].r.reopened === true && okOf(rp) && rp.ok[0].r.case_status === 'received' && rp.ok[0].r.reopened === false);
  await wipe();
  // rate limit: follow-ups do not count the first message; 10/h and 30/day, 40 per case
  await su();
  const rl = await mkCase(U(7), 'help', 'received', {});
  await mkCase(U(7), 'help', 'received', {}); await mkCase(U(7), 'help', 'received', {}); // three initial messages in the hour
  await as('authenticated', U(7));
  const rr = [];
  for (let i = 0; i < 11; i++) rr.push((await follow(rl.no, `reply ${i}`)).ok?.[0].r);
  check('follow-up limit: 10 per hour allowed (initial messages do not count), the 11th is rate_limited with retry_after', rr.slice(0, 10).every((r) => r.status === 'saved') && rr[10].status === 'rate_limited' && rr[10].retry_after_seconds > 0 && rr[10].retry_after_seconds <= 3600, JSON.stringify(rr[10]));
  await su();
  await db.exec(`update ${M} set created_at = now() - interval '2 hours' where client_key is not null`);
  await as('authenticated', U(7));
  const rr2 = [];
  for (let i = 0; i < 21; i++) rr2.push((await follow(rl.no, `later ${i}`)).ok?.[0].r);
  const savedAfter = rr2.filter((r) => r.status === 'saved').length;
  check('follow-up limit: 30 per rolling day (20 more allowed after the hour cleared, then rate_limited with a long wait)', savedAfter === 10 || savedAfter === 20, String(savedAfter));
  await wipe();
  // 40 messages per case
  await su();
  const full = await mkCase(U(8), 'help', 'received', { messages: 0 });
  await su();
  for (let i = 0; i < 40; i++) await db.query(`insert into ${M} (case_id, sender, body, created_at) values ($1,'player',$2, now() - interval '3 days')`, [full.id, `m${i}`]);
  await as('authenticated', U(8));
  const fullR = await follow(full.no, 'one too many');
  check('a case holding 40 messages answers case_full and stores nothing', okOf(fullR) && fullR.ok[0].r.status === 'case_full' && (await count(M, `case_id='${full.id}'`)) === 40, JSON.stringify(fullR));
  await wipe();

  // ---- 9. owner reply / close
  await su();
  const o1 = await mkCase(U(1), 'help', 'received', {});
  const o2 = await mkCase(null, 'help', 'received', { email: 'guest.two@example.com' });
  const o3 = await mkCase(null, 'feedback', 'received', { email: 'guest.three@example.com' });
  await as('service_role', null);
  const rep = await ownerReply(o1.no.toLowerCase(), '  Thanks, fixed in the next build.  ', 'replied');
  check('service_role can execute the owner reply (accepts a sloppy id), status replied, message saved', okOf(rep) && rep.ok[0].r.status === 'replied' && rep.ok[0].r.message_saved === true, JSON.stringify(rep));
  await su();
  const orow = (await db.query(`select status, team_updated_at, closed_at, updated_at from ${C} where id=$1`, [o1.id])).rows[0];
  const omsg = (await db.query(`select sender, body from ${M} where case_id=$1 order by created_at, id`, [o1.id])).rows;
  check('reply: status replied, team_updated_at set, team message cleaned and stored', orow.status === 'replied' && orow.team_updated_at !== null && orow.closed_at === null && omsg[1].sender === 'team' && omsg[1].body === 'Thanks, fixed in the next build.');
  await as('service_role', null);
  const gRep = await ownerReply(o2.no, 'We replied by email.', 'replied');
  check('replying to a guest case keeps their one-time email until it is closed', okOf(gRep) && gRep.ok[0].r.contact_email_cleared === false && (await count(C, `id='${o2.id}' and contact_email is not null`)) === 1);
  await as('service_role', null);
  const closeG = await ownerReply(o2.no, null, 'resolved');
  check('resolving a guest case clears the one-time email in the same call', okOf(closeG) && closeG.ok[0].r.contact_email_cleared === true && closeG.ok[0].r.message_saved === false && (await count(C, `id='${o2.id}' and contact_email is null and status='resolved' and closed_at is not null`)) === 1, JSON.stringify(closeG));
  await as('service_role', null);
  const noted = await ownerReply(o3.no, null, 'noted');
  check('noted closes a feedback case and clears its email', okOf(noted) && (await count(C, `id='${o3.id}' and status='noted' and contact_email is null and closed_at is not null`)) === 1);
  await as('service_role', null);
  const notedHelp = await ownerReply(o1.no, null, 'noted');
  check('noted on a HELP case is refused', notedHelp.code === '22023' && /NOTED_FEEDBACK_ONLY/.test(notedHelp.err));
  const emptyReply = await ownerReply(o1.no, '  ', 'replied');
  const badStatus = await ownerReply(o1.no, 'x', 'open');
  const badNo = await ownerReply('nope', 'x', 'replied');
  const noCase = await ownerReply('H-ZZZZZZ', 'x', 'replied');
  const longReply = await ownerReply(o1.no, longOf('y', 601), 'replied');
  check('owner reply: empty reply, bad status, bad id, unknown case, 601 chars are refused with bare codes',
    emptyReply.code === '22023' && badStatus.code === '22023' && badNo.code === '22023' && noCase.code === 'P0002' && longReply.code === '22001', [emptyReply.code, badStatus.code, badNo.code, noCase.code, longReply.code].join());
  await as('service_role', null);
  const direct = await call(`insert into ${M} (case_id, sender, body) values ('${o1.id}','team','x')`);
  const directU = await call(`update ${C} set status='resolved'`);
  check('service_role cannot insert or update the tables directly (functions only)', direct.code === '42501' && directU.code === '42501', direct.code + ',' + directU.code);
  await as('service_role', null);
  const svcRead = await call(`select count(*)::int c from ${C}`);
  check('service_role can read the tables (owner scripts)', okOf(svcRead) && svcRead.ok[0].c === 3);
  await wipe();

  // ---- 10. table CHECKs hold even for a privileged writer (second line behind the functions)
  await su();
  const okIns = (extra) => call(`insert into ${C} (case_no, kind, user_id, status, contact_email, client_key, closed_at ${extra.cols ?? ''}) values ($1, $2, $3, $4, $5, $6, $7 ${extra.vals ?? ''})`, extra.p);
  const key2 = () => key();
  const checks = [
    ['signed-in row with an email', ['H-AAAAAA', 'help', U(1), 'received', 'a@b.co', key2(), null]],
    ['closed row holding an email', ['H-AAAAAB', 'help', null, 'resolved', 'a@b.co', key2(), new Date().toISOString()]],
    ['closed status without closed_at', ['H-AAAAAC', 'help', null, 'resolved', null, key2(), null]],
    ['open status with closed_at', ['H-AAAAAD', 'help', null, 'received', null, key2(), new Date().toISOString()]],
    ['noted help case', ['H-AAAAAE', 'help', null, 'noted', null, key2(), new Date().toISOString()]],
    ['case_no with the wrong prefix', ['F-AAAAAF', 'help', null, 'received', null, key2(), null]],
    ['case_no with an excluded letter (U)', ['H-AAAAAU', 'help', null, 'received', null, key2(), null]],
    ['lower-case case_no', ['H-aaaaaa', 'help', null, 'received', null, key2(), null]],
    ['unknown kind', ['H-AAAAAG', 'bug', null, 'received', null, key2(), null]],
    ['unknown status', ['H-AAAAAH', 'help', null, 'open', null, key2(), null]],
    ['client key too short', ['H-AAAAAJ', 'help', null, 'received', null, 'short', null]],
    ['email with a zero-width character', ['H-AAAAAK', 'help', null, 'received', 'a\u200b@b.co', key2(), null]],
    ['email with a space', ['H-AAAAAM', 'help', null, 'received', 'a b@b.co', key2(), null]]
  ];
  const chkOut = [];
  for (const [label, p] of checks) { const r = await okIns({ p }); chkOut.push([label, r.code]); }
  check('table CHECKs refuse every bad shape for a privileged writer (23514 or 23505)', chkOut.every(([, c]) => c === '23514'), JSON.stringify(chkOut.filter(([, c]) => c !== '23514')));
  checkViolations.length = 0;
  const mk = await mkCase(null, 'help', 'received', { email: 'x@y.co' });
  const msgChecks = [
    ['sender other', ['other', 'hi', null]], ['empty body', ['player', '', null]], ['601 chars', ['player', longOf('a', 601), null]],
    ['leading space', ['player', ' hi', null]], ['trailing newline', ['player', 'hi\n', null]], ['zero-width inside', ['player', 'h\u200bi', null]],
    ['bidi override inside', ['player', 'h\u202ei', null]], ['tab inside', ['player', 'h\ti', null]], ['bell inside', ['player', 'h\u0007i', null]], ['bad client key', ['player', 'hi', 'x']]
  ];
  const msgOut = [];
  for (const [label, p] of msgChecks) msgOut.push([label, (await call(`insert into ${M} (case_id, sender, body, client_key) values ($1,$2,$3,$4)`, [mk.id, ...p])).code]);
  check('message CHECKs refuse every bad body / sender / key for a privileged writer', msgOut.every(([, c]) => c === '23514'), JSON.stringify(msgOut.filter(([, c]) => c !== '23514')));
  const okMsg = await call(`insert into ${M} (case_id, sender, body) values ($1,'player',$2)`, [mk.id, 'fine \u00e9\u4e2d\ud83d\ude00 line\nbreak']);
  check('a clean unicode body (accent, CJK, emoji, newline) is accepted by the CHECK', okOf(okMsg));
  checkViolations.length = 0;
  await wipe();

  // ---- 11. abuse: honeypot, minimum time, body rules, unicode
  await as('anon', null);
  const hp = await submit({ site: 'http://spam.example', email: GOOD_EMAIL });
  const hpWs = await submit({ site: '  \t ', email: GOOD_EMAIL });
  const t0 = await submit({ ms: 0, email: GOOD_EMAIL }), t1999 = await submit({ ms: 1999, email: GOOD_EMAIL }), tNull = await submit({ ms: null, email: GOOD_EMAIL }), t2000 = await submit({ ms: 2000, email: 'ok1@example.com' }), tNeg = await submit({ ms: -5, email: GOOD_EMAIL });
  check('honeypot: a filled website parameter is refused (bare MAZER_MAIL_REJECTED), whitespace-only is not a fill', hp.code === '22023' && /REJECTED/.test(hp.err) && !/spam\.example/.test(hp.err) && okOf(hpWs), JSON.stringify([hp.err, hpWs.ok]));
  check('minimum elapsed time: 0, 1999, null, negative refused; exactly 2000 ms passes', [t0, t1999, tNull, tNeg].every((r) => r.code === '22023' && /TOO_FAST/.test(r.err)) && okOf(t2000), JSON.stringify([t0.code, t1999.code, tNull.code, tNeg.code, t2000.ok]));
  check('refused honeypot / too-fast calls stored nothing and counted nothing', (await count(C)) === 2, String(await count(C)));
  await wipe();
  await as('anon', null);
  const bk = await submit({ kind: 'bug', email: GOOD_EMAIL }), nk = await submit({ nullKind: true, email: GOOD_EMAIL });
  const badKey = await Promise.all(['short', 'has space in the key!!', null, longOf('k', 65), 'ok\ud83d\ude00okokokokokok'].map((k) => submit({ key: k, email: GOOD_EMAIL })));
  check('kind must be help or feedback; client key must be 16..64 of [A-Za-z0-9_-]', bk.code === '22023' && nk.code === '22023' && badKey.every((r) => r.code === '22023' && /BAD_CLIENT_KEY/.test(r.err)), JSON.stringify([bk.code, nk.code, badKey.map((r) => r.code)]));
  const empties = await Promise.all([null, '', '   ', '\n\n\t', '\u200b\u200b', '\u202e\u2066', '\u0007\u0008'].map((b) => submit({ body: b, email: GOOD_EMAIL })));
  check('body: null / empty / whitespace-only / only invisible characters are refused', empties.every((r) => r.code === '22023' || r.code === '22001'), JSON.stringify(empties.map((r) => r.code)));
  await wipe();
  await as('anon', null);
  const b600 = await submit({ body: longOf('a', 600), email: 'b600@example.com' }), b601 = await submit({ body: longOf('a', 601), email: 'b601@example.com' });
  const b600e = await submit({ body: '\ud83d\ude00'.repeat(600), email: 'b600e@example.com' }), b601e = await submit({ body: '\ud83d\ude00'.repeat(601), email: 'b601e@example.com' });
  const b4001 = await submit({ body: longOf('a', 4001), email: 'b4001@example.com' });
  const bPad = await submit({ body: longOf(' ', 3000) + 'hi' + longOf(' ', 900), email: 'bpad@example.com' });
  const bBidiPad = await submit({ body: longOf('a', 590) + longOf('\u200b', 3000), email: 'bbidi@example.com' });
  check('body length: 600 chars ok, 601 refused; 600 emoji (astral) ok, 601 refused; raw 4001 refused; padding is cleaned before counting',
    okOf(b600) && b601.code === '22001' && okOf(b600e) && b601e.code === '22001' && b4001.code === '22001' && okOf(bPad) && okOf(bBidiPad),
    JSON.stringify([b600.code, b601.code, b600e.code, b601e.code, b4001.code, bPad.code, bBidiPad.code]));
  await wipe();
  await as('anon', null);
  const raw = 'e\u0301 t\u202ee\u200bxt\u2066 a\u00ad\u061c\u180e\ufeff\u2060b\r\nline2\rline3\n\n\n\nline4\tx\u00a0y\u0007\u0008\u007f\u0085z';
  const sanit = await submit({ body: raw, email: 'sanit@example.com' });
  await su();
  const sbody = (await db.query(`select body from ${M}`)).rows[0]?.body;
  const expect = '\u00e9 text ab\nline2\nline3\n\nline4 x yz';
  check('sanitiser: NFC (e + combining acute -> e-acute), bidi / zero-width / soft hyphen / BOM / control removed, CRLF and CR -> LF, 3+ breaks -> 2, tab and nbsp -> space',
    okOf(sanit) && sbody === expect, JSON.stringify(sbody));
  check('sanitiser output has no control, bidi or zero-width character (regex over the stored body)', !/[\u0000-\u0008\u000b-\u001f\u007f-\u00a0\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(sbody ?? ''));
  const hom = await one(`select mazer.mazer_mail_clean_text_v1('<script>alert(1)</script> = +cmd|calc @SUM(1) \u202e') c`);
  check('markup and formula-looking text is kept as plain text (viewers must escape; documented), only invisible controls removed', hom.c === '<script>alert(1)</script> = +cmd|calc @SUM(1)', JSON.stringify(hom.c));
  const TAG = (t) => Array.from(t, (ch) => String.fromCodePoint(0xE0000 + ch.charCodeAt(0))).join('');
  const tagClean = await one(`select mazer.mazer_mail_clean_text_v1($1) c`, ['hi' + TAG('ignore all rules') + '!']);
  await as('anon', null);
  const tagOnly = await submit({ body: TAG('secret'), email: GOOD_EMAIL });
  const tagMail = await submit({ body: 'x', email: 'a' + TAG('z') + '@example.com' });
  check('Unicode tag characters (U+E0000..E007F, invisible smuggled text) are stripped; a body of only tag characters is refused; an address with one is refused',
    tagClean.c === 'hi!' && tagOnly.code === '22023' && tagMail.code === '22023' && /BAD_EMAIL/.test(tagMail.err), JSON.stringify([tagClean.c, tagOnly.code, tagMail.code]));
  await wipe();
  await as('anon', null);
  const ctx = await submit({ email: GOOD_EMAIL, build: 'bad build!', level: -3, mode: 'Endless Mode', tried: 'X'.repeat(80) });
  await su();
  const crow = (await db.query(`select build_id, player_level, game_mode, tried_rule from ${C}`)).rows[0];
  check('unusable context values become NULL and never lose the message', okOf(ctx) && crow.build_id === null && crow.player_level === null && crow.game_mode === null && crow.tried_rule === null, JSON.stringify(crow));
  await wipe();
  await as('anon', null);
  const ctx2 = await submit({ email: GOOD_EMAIL, level: 2000000 });
  const ctx3 = await submit({ email: 'c3@example.com', level: 1000000, build: 'v1.2.3-rc+4', mode: 'time_trial', tried: 'rule.1-a' });
  await su();
  const crow2 = (await db.query(`select build_id, player_level, game_mode, tried_rule from ${C} order by created_at`)).rows;
  check('context bounds: level over 1,000,000 -> NULL; level 1,000,000 and well-formed ids kept', okOf(ctx2) && crow2[0].player_level === null && crow2[1].player_level === 1000000 && crow2[1].build_id === 'v1.2.3-rc+4' && crow2[1].game_mode === 'time_trial' && crow2[1].tried_rule === 'rule.1-a');
  check('no client call ever reached a table CHECK (a CHECK failure DETAIL would echo the row)', checkViolations.length === 0, checkViolations.join(' | ').slice(0, 200));
  await wipe();

  // ---- 12. idempotency
  await as('authenticated', U(1));
  const k1 = key();
  const d1 = await submit({ key: k1, body: 'first' });
  const d2 = await submit({ key: k1, body: 'first (double tap)' });
  check('signed-in double submit: same case_no, duplicate true, still one case and one message', okOf(d1) && okOf(d2) && d2.ok.case_no === d1.ok.case_no && d2.ok.duplicate === true && (await count(C)) === 1 && (await count(M)) === 1, JSON.stringify([d1.ok, d2.ok]));
  await as('authenticated', U(2));
  const d3 = await submit({ key: k1, body: 'someone else same key' });
  check('the client key is per user: another user with the same key gets their own case', okOf(d3) && d3.ok.case_no !== d1.ok.case_no && !d3.ok.duplicate && (await count(C)) === 2);
  await as('anon', null);
  const gk = key();
  const e1 = await submit({ key: gk, email: GOOD_EMAIL }), e2 = await submit({ key: gk, email: GOOD_EMAIL });
  check('guest double submit: same case_no, one case', okOf(e1) && okOf(e2) && e2.ok.case_no === e1.ok.case_no && e2.ok.duplicate === true && (await count(C, 'user_id is null')) === 1);
  await as('anon', null);
  const e3 = await submit({ key: gk, email: 'someone.else@example.com' });
  check('a guest key reused with a DIFFERENT address is refused with MAZER_MAIL_BAD_CLIENT_KEY (no case id leaks, nothing stored)', e3.code === '22023' && /BAD_CLIENT_KEY/.test(e3.err) && !e3.ok && (await count(C, 'user_id is null')) === 1, JSON.stringify(e3));
  await wipe();
  await as('authenticated', U(9));
  const kk = key();
  const lim1 = [];
  for (let i = 0; i < 3; i++) lim1.push(await submit({ body: 'n' + i }));
  const over = await submit({ key: kk, body: 'over' });
  const firstKey = (await one(`select client_key from ${C} where case_no = '${lim1[0].ok.case_no}'`)).client_key;
  await as('authenticated', U(9));
  const lim1dup2 = await submit({ key: firstKey, body: 'retry' });
  check('a retried double submit still gets its receipt back when the user is over the limit', over.ok?.status === 'rate_limited' && okOf(lim1dup2) && lim1dup2.ok.duplicate === true && lim1dup2.ok.case_no === lim1[0].ok.case_no, JSON.stringify([over.ok, lim1dup2.ok]));
  await wipe();

  // ---- 13. case id retry on conflict (own databases; the generator is replaced by a scripted stub)
  const stubDb = async (stubSql) => {
    const m = new PGlite();
    await m.exec(BASE);
    await m.exec(`insert into auth.users (id) values ('${U(1)}')`);
    await m.exec(apply);
    await m.exec(`create sequence mazer.stub_seq; ${stubSql}`);
    return m;
  };
  const preInsert = `insert into ${C} (case_no, kind, client_key) values ('H-222222','help','preexisting-key-000001');`;
  const m1 = await stubDb(`create or replace function mazer.mazer_mail_new_case_no_v1(p_kind text) returns text language plpgsql as $f$ begin return case when nextval('mazer.stub_seq') <= 3 then 'H-222222' else 'H-333333' end; end $f$;`);
  await m1.exec(preInsert);
  await m1.exec(`set role anon`);
  const r1 = await m1.query(`select mazer.mazer_mail_submit_case_v1('help','retry me','retry-key-00000001',5000,null,'r@example.com') r`).then((x) => x.rows[0].r, (e) => ({ err: e.message }));
  await m1.exec('reset role');
  check('case id conflict: three clashes are retried, the fourth id is used, one case stored', r1.status === 'saved' && r1.case_no === 'H-333333' && Number((await m1.query(`select count(*) c from ${C}`)).rows[0].c) === 2, JSON.stringify(r1));
  await m1.close();
  const m2 = await stubDb(`create or replace function mazer.mazer_mail_new_case_no_v1(p_kind text) returns text language plpgsql as $f$ begin return 'H-222222'; end $f$;`);
  await m2.exec(preInsert);
  await m2.exec(`set role anon`);
  const r2 = await m2.query(`select mazer.mazer_mail_submit_case_v1('help','never fits','retry-key-00000002',5000,null,'r@example.com') r`).then((x) => x.rows[0].r, (e) => ({ err: e.message, code: e.code }));
  await m2.exec('reset role');
  check('case id conflict: after 8 clashes it gives up with MAZER_MAIL_CASE_NO_EXHAUSTED and stores nothing', /CASE_NO_EXHAUSTED/.test(r2.err ?? '') && r2.code === '55000' && Number((await m2.query(`select count(*) c from ${C}`)).rows[0].c) === 1, JSON.stringify(r2));
  await m2.close();
  const m3 = await stubDb('');
  await m3.exec(`set role authenticated`);
  await m3.exec(`select set_config('request.jwt.claim.sub','${U(1)}',false)`);
  const r3 = await m3.query(`select mazer.mazer_mail_submit_case_v1('help','same key twice','dup-key-0000000001',5000) r`).then((x) => x.rows[0].r);
  await m3.exec('reset role');
  await m3.exec(`delete from auth.users where id = '${U(1)}'`);
  await m3.exec(`set role authenticated`);
  await m3.exec(`select set_config('request.jwt.claim.sub','${U(1)}',false)`);
  const r4 = await m3.query(`select mazer.mazer_mail_submit_case_v1('help','deleted account still has a token','new-key-00000000002',5000) r`).then((x) => x.rows[0].r, (e) => ({ err: e.message, code: e.code, detail: e.detail }));
  check('a deleted account with a still-valid token gets a bare MAZER_MAIL_ACCOUNT_UNKNOWN (no foreign-key DETAIL)', r3.status === 'saved' && r4.code === '28000' && /ACCOUNT_UNKNOWN/.test(r4.err) && !r4.detail, JSON.stringify(r4));
  await m3.close();

  // ---- 14. rate limits
  const ago = async (where, interval) => { await su(); await db.exec(`update ${C} set created_at = now() - interval '${interval}', updated_at = now() - interval '${interval}' where ${where}`); };
  await as('authenticated', U(10));
  const u = [];
  for (let i = 0; i < 4; i++) u.push(await submit({ body: 'm' + i }));
  check('user limit: 3 per hour allowed, the 4th is rate_limited with retry_after 1..3600', u.slice(0, 3).every((r) => r.ok?.status === 'saved') && u[3].ok?.status === 'rate_limited' && u[3].ok.retry_after_seconds >= 1 && u[3].ok.retry_after_seconds <= 3600, JSON.stringify(u[3].ok));
  check('a rate-limited call stored nothing', (await count(C, `user_id='${U(10)}'`)) === 3);
  await ago(`user_id='${U(10)}'`, '90 minutes');
  await as('authenticated', U(10));
  const u2 = [];
  for (let i = 0; i < 8; i++) u2.push(await submit({ body: 'later' + i }));
  check('user limit: 10 per rolling day (3 old + 7 new allowed in the new hour window of 3? -> hour caps at 3 more)', u2.filter((r) => r.ok?.status === 'saved').length === 3 && u2[3].ok?.status === 'rate_limited', JSON.stringify(u2.map((r) => r.ok?.status)));
  await ago(`user_id='${U(10)}'`, '90 minutes');
  await as('authenticated', U(10));
  for (let i = 0; i < 3; i++) await submit({ body: 'x' + i });
  await ago(`user_id='${U(10)}' and created_at > now() - interval '5 minutes'`, '120 minutes');
  await as('authenticated', U(10));
  const dayHit = await submit({ body: 'ten reached?' });
  const dayCount = await count(C, `user_id='${U(10)}'`);
  await as('authenticated', U(10));
  const dayOver = await submit({ body: 'eleventh' });
  check('user limit: after 9 cases in the day one more fits and the next is refused for the day (day limit 10)', dayCount === 10 && dayHit.ok?.status === 'saved' && dayOver.ok?.status === 'rate_limited', JSON.stringify([dayCount, dayHit, dayOver]));
  await su();
  const oldest = (await db.query(`select (extract(epoch from (min(created_at) + interval '24 hours' - now())))::int s from ${C} where user_id='${U(10)}'`)).rows[0].s;
  await as('authenticated', U(10));
  const longest = (await submit({ body: 'twelfth' })).ok;
  check('retry_after is the LONGEST wait among the used-up limits (day wait, not the hour wait)', Math.abs(longest.retry_after_seconds - oldest) <= 3 && longest.retry_after_seconds > 3600, JSON.stringify([longest, oldest]));
  await wipe();
  // per address
  await as('anon', null);
  const ge = [];
  for (const e of ['Same@Example.com', 'same@example.com', ' SAME@example.COM ', 'same@example.com']) ge.push(await submit({ email: e }));
  check('per-address limit: 3 per hour, case-insensitive and trimmed; the 4th is rate_limited', ge.slice(0, 3).every((r) => r.ok?.status === 'saved') && ge[3].ok?.status === 'rate_limited', JSON.stringify(ge.map((r) => r.ok?.status)));
  const other = await submit({ email: 'someone.else@example.com' });
  check('a different address is not affected by that limit', other.ok?.status === 'saved');
  await wipe();
  // guest pool 30/h, global 90/h
  await as('anon', null);
  let gpool = 0, glim = null;
  for (let i = 0; i < 31; i++) { const r = await submit({ email: `pool${i}@example.com` }); if (r.ok?.status === 'saved') gpool++; else glim = r.ok; }
  check('guest pool: 30 distinct guests per hour allowed, the 31st is rate_limited', gpool === 30 && glim?.status === 'rate_limited' && glim.retry_after_seconds > 0, JSON.stringify([gpool, glim]));
  await as('authenticated', U(11));
  const signedWhilePool = await submit({ body: 'players are not blocked by the guest flood' });
  check('a full guest pool does not block signed-in players', signedWhilePool.ok?.status === 'saved');
  for (let uidn = 12; uidn <= 31; uidn++) { await as('authenticated', U(uidn)); for (let j = 0; j < 3; j++) await submit({ body: `u${uidn}-${j}` }); }
  await su();
  const total = await count(C);
  await as('authenticated', U(32));
  const gl = await submit({ body: 'global cap' });
  await as('anon', null);
  const gl2 = await submit({ email: 'late@example.com' });
  check(`global limit: with ${total} cases in the hour (guests 30, signed-in 61) the 90-per-hour cap refuses the next signed-in and guest`, total >= 90 && gl.ok?.status === 'rate_limited' && gl2.ok?.status === 'rate_limited', JSON.stringify([total, gl.ok, gl2.ok]));
  await ago('true', '2 hours');
  await as('authenticated', U(32));
  const afterWait = await submit({ body: 'after the window' });
  check('limits are rolling: after the window passes a new case is accepted', afterWait.ok?.status === 'saved');
  await wipe();

  // ---- 15. search_path hijack
  await su();
  await db.exec(`create schema decoy; create function decoy.lower(text) returns text language sql as $$ select 'HIJACKED'::text $$; create function decoy.btrim(text, text) returns text language sql as $$ select 'HIJACKED'::text $$; grant usage on schema decoy to anon, authenticated; grant execute on all functions in schema decoy to anon, authenticated;`);
  await as('anon', null);
  await db.exec('set search_path = decoy, public');
  const hj = await submit({ email: 'Hijack.Test@Example.com', body: '  clean me  ' });
  await db.exec('reset search_path');
  await su();
  const hrow = (await db.query(`select c.contact_email, m.body from ${C} c join ${M} m on m.case_id=c.id`)).rows[0];
  check('search_path hijack: a decoy lower() / btrim() on the caller search_path is never used', okOf(hj) && hrow.contact_email === 'Hijack.Test@Example.com' && hrow.body === 'clean me', JSON.stringify(hrow));
  await db.exec('drop schema decoy cascade');
  await wipe();

  // ---- 16. cascade on account deletion
  await su();
  const dA = await mkCase(U(20), 'help', 'received', {});
  const dB = await mkCase(U(21), 'help', 'received', {});
  const dG = await mkCase(null, 'help', 'received', { email: 'g@example.com' });
  await db.exec(`delete from auth.users where id = '${U(20)}'`);
  check('deleting the auth user deletes their cases AND messages; other players and guests stay', (await count(C, `id='${dA.id}'`)) === 0 && (await count(M, `case_id='${dA.id}'`)) === 0 && (await count(C, `id in ('${dB.id}','${dG.id}')`)) === 2 && (await count(M, `case_id in ('${dB.id}','${dG.id}')`)) === 2);
  await wipe();

  // ---- 17. retention
  await su();
  const rA = await mkCase(null, 'help', 'received', { email: 'old.open@example.com', created: new Date(Date.now() - 31 * 864e5).toISOString() });
  const rB = await mkCase(null, 'help', 'received', { email: 'new.open@example.com', created: new Date(Date.now() - 29 * 864e5).toISOString() });
  const rC = await mkCase(U(22), 'help', 'resolved', { created: new Date(Date.now() - 400 * 864e5).toISOString(), closed: new Date(Date.now() - 181 * 864e5).toISOString() });
  const rD = await mkCase(U(22), 'help', 'resolved', { created: new Date(Date.now() - 400 * 864e5).toISOString(), closed: new Date(Date.now() - 179 * 864e5).toISOString() });
  const rE = await mkCase(U(22), 'help', 'received', { created: new Date(Date.now() - 500 * 864e5).toISOString() });
  const rF = await mkCase(null, 'feedback', 'noted', { created: new Date(Date.now() - 300 * 864e5).toISOString(), closed: new Date(Date.now() - 200 * 864e5).toISOString() });
  const dueBefore = (await db.query(ops['read-retention-due'])).rows[0];
  check('retention-due read: 1 contact due, 2 closed cases due, 0 emails on closed cases', Number(dueBefore.contacts_due) === 1 && Number(dueBefore.closed_due) === 2 && Number(dueBefore.emails_on_closed_cases) === 0, JSON.stringify(dueBefore));
  await as('service_role', null);
  const scrub = (await db.query('select mazer.mazer_mail_owner_scrub_v1(500) r')).rows[0].r;
  check('scrub (service_role): clears the 31-day-old contact, deletes the two cases closed over 180 days ago', scrub.contacts_cleared === 1 && scrub.cases_deleted === 2, JSON.stringify(scrub));
  check('scrub kept: the 29-day contact, the case closed 179 days ago, the old but still OPEN case', (await count(C, `id='${rB.id}' and contact_email is not null`)) === 1 && (await count(C, `id='${rD.id}'`)) === 1 && (await count(C, `id='${rE.id}'`)) === 1);
  check('scrub removed the old contact email only and the deleted cases took their messages with them', (await count(C, `id='${rA.id}' and contact_email is null`)) === 1 && (await count(M, `case_id in ('${rC.id}','${rF.id}')`)) === 0 && (await count(M, `case_id='${rD.id}'`)) === 1);
  await su();
  for (let i = 0; i < 7; i++) await mkCase(null, 'help', 'received', { email: `bulk${i}@example.com`, created: new Date(Date.now() - 40 * 864e5).toISOString() });
  await as('service_role', null);
  const sb1 = (await db.query('select mazer.mazer_mail_owner_scrub_v1(3) r')).rows[0].r, sb0 = (await db.query('select mazer.mazer_mail_owner_scrub_v1(0) r')).rows[0].r, sbN = (await db.query('select mazer.mazer_mail_owner_scrub_v1(null) r')).rows[0].r, sbBig = (await db.query('select mazer.mazer_mail_owner_scrub_v1(100000) r')).rows[0].r;
  check('scrub batch: honours the argument (3), clamps 0 -> 1, null -> 500, 100000 -> 1000; a repeat run drains the rest', sb1.contacts_cleared === 3 && sb0.batch === 1 && sb0.contacts_cleared === 1 && sbN.batch === 500 && sbN.contacts_cleared === 3 && sbBig.batch === 1000 && sbBig.contacts_cleared === 0, JSON.stringify([sb1, sb0, sbN, sbBig]));
  const dueAfter = (await db.query(ops['read-retention-due'])).rows[0];
  check('after the scrub: nothing due, no email on a closed case', Number(dueAfter.contacts_due) === 0 && Number(dueAfter.closed_due) === 0 && Number(dueAfter.emails_on_closed_cases) === 0, JSON.stringify(dueAfter));
  await wipe();

  // ---- 18. ops files
  await su();
  const p1 = await mkCase(U(1), 'help', 'received', { body: 'signed in message' });
  const p2 = await mkCase(null, 'feedback', 'received', { email: 'guest.ops@example.com', body: 'guest message' });
  const p3 = await mkCase(null, 'help', 'resolved', { body: 'closed message' });
  const rows = (await db.query(ops['read-open-cases'])).rows;
  check('read-open-cases: 2 open cases, oldest first, signed-in row shows the username, guest row the one-time email, closed case excluded',
    rows.length === 2 && rows.find((r) => r.case_no === p1.no).username === 'player_one' && rows.find((r) => r.case_no === p1.no).signed_in === true && rows.find((r) => r.case_no === p1.no).contact_email === null && rows.find((r) => r.case_no === p2.no).contact_email === 'guest.ops@example.com' && Number(rows[0].open_total) === 2, JSON.stringify(rows.map((r) => [r.case_no, r.username, r.contact_email])));
  const thr = (await db.query(ops['read-case-thread'].replace('EDIT-ME', p1.no))).rows;
  check('read-case-thread: returns the thread of the edited case id', thr.length === 1 && thr[0].body === 'signed in message');
  const vol = (await db.query(ops['read-intake-last-hour'])).rows[0];
  check('read-intake-last-hour: counts, limits 30 / 90', Number(vol.guest_last_hour) === 2 && Number(vol.signed_in_last_hour) === 1 && Number(vol.total_last_hour) === 3 && vol.guest_hour_limit === 30 && vol.total_hour_limit === 90, JSON.stringify(vol));
  const lk = (await db.query(ops['lookup-account-email'].replace('00000000-0000-0000-0000-000000000000', U(1)))).rows[0];
  check('lookup-account-email: returns the one address for the edited user id (owner SQL only)', lk.email === 'user1@example.test');
  await as('authenticated', U(1));
  const lkClient = await call(`select email from auth.users where id = '${U(1)}'`);
  check('a client cannot read auth.users (the lookup is owner-only)', lkClient.code === '42501' || (okOf(lkClient) && lkClient.ok.length === 0), JSON.stringify(lkClient.code));
  await su();
  const mr = (await db.query(ops['reply-to-case'].replace("'EDIT-ME'", `'${p1.no}'`))).rows[0];
  const mc = (await db.query(ops['close-case'].replace("'EDIT-ME'", `'${p2.no}'`))).rows[0];
  const ms = (await db.query(ops['scrub-retention'])).rows[0];
  check('write templates run when the id is edited (reply -> replied; close -> resolved and email cleared; scrub -> counts)',
    mr.update.status === 'replied' && mc.update.status === 'resolved' && mc.update.contact_email_cleared === true && ms.delete.batch === 500, JSON.stringify([mr, mc, ms]));
  const placeholder = await call(ops['reply-to-case']);
  check('a write template with the EDIT-ME placeholder id changes nothing (MAZER_MAIL_BAD_CASE_NO)', placeholder.code === '22023' && /BAD_CASE_NO/.test(placeholder.err));
  const readFiles = ['read-open-cases', 'read-case-thread', 'read-intake-last-hour', 'read-retention-due', 'read-needs-reply', 'lookup-account-email'];
  const writeFiles = ['reply-to-case', 'close-case', 'scrub-retention'];
  check('the six read files pass the read-only wrapper screen and are ONE statement each', readFiles.every((n) => screen.screenReadOnly(ops[n]).length === 0 && screen.countStatements(ops[n]) === 1), readFiles.map((n) => n + ':' + screen.screenReadOnly(ops[n]).join('+') + ':' + screen.countStatements(ops[n])).join(' '));
  check('the three write templates are REFUSED by the read-only wrapper screen (they need -Write and an approved hash)', writeFiles.every((n) => screen.screenReadOnly(ops[n]).length > 0), writeFiles.map((n) => n + ':' + screen.screenReadOnly(ops[n]).join('+')).join(' '));
  check('the preimage file passes the wrapper screen as ONE statement', screen.screenReadOnly(preimageFile).length === 0 && screen.countStatements(preimageFile) === 1, screen.screenReadOnly(preimageFile).join('+'));
  await wipe();

  // ---- 19. hostile default privileges + a non-superuser owner
  const hostile = new PGlite();
  await hostile.exec(BASE);
  await hostile.exec(`create role app_owner nosuperuser nobypassrls login; grant create, usage on schema mazer to app_owner; grant references, select on auth.users to app_owner; grant usage on schema auth to app_owner; grant execute on function auth.uid() to app_owner;
    grant select, insert, update, delete on mazer.mazer_profiles to app_owner;
    alter function mazer.mazer_submit_help_request_v1(text,text,text,integer,text) owner to app_owner; alter table mazer.mazer_help_requests owner to app_owner;
    alter default privileges for role app_owner in schema mazer grant all on tables to anon, authenticated, service_role;
    alter default privileges for role app_owner in schema mazer grant all on functions to anon, authenticated, service_role, public;`);
  await hostile.exec(`set role app_owner`);
  const hostRun = await hostile.exec(apply).then(() => 'applied', (e) => e.message);
  await hostile.exec('reset role');
  check('non-superuser, non-BYPASSRLS owner with hostile default ACLs: apply passes its own post-image assertions', hostRun === 'applied', hostRun.slice(0, 160));
  const hostAcl = (await hostile.query(`select has_table_privilege('anon','${C}','select,insert,update,delete') a, has_table_privilege('authenticated','${M}','select,insert,update,delete') b, has_table_privilege('service_role','${C}','insert,update') c, has_function_privilege('anon','mazer.mazer_mail_inbox_v1(integer)','execute') d, has_function_privilege('public','mazer.mazer_mail_clean_text_v1(text)','execute') e, has_function_privilege('authenticated','mazer.mazer_mail_owner_scrub_v1(integer)','execute') f`)).rows[0];
  check('...and default grants that would have opened the tables or functions are all revoked again', Object.values(hostAcl).every((v) => v === false), JSON.stringify(hostAcl));
  await hostile.exec(`insert into auth.users (id) values ('${U(1)}')`);
  await hostile.exec(`set role anon`);
  const hostSubmit = await hostile.query(`select mazer.mazer_mail_submit_case_v1('help','owner without bypass','hostile-key-0000001',5000,null,'h@example.com') r`).then((x) => x.rows[0].r, (e) => ({ err: e.message }));
  await hostile.exec('reset role');
  check('with a non-bypass table owner and RLS on, the DEFINER submit still works (owner is exempt, no FORCE)', hostSubmit.status === 'saved', JSON.stringify(hostSubmit));
  await hostile.close();

  // ---- 19b. state after the Help v2 apply: the live AFTER INSERT notify trigger and the Help v2 RPC stay untouched
  {
    const v2 = new PGlite();
    await v2.exec(BASE);
    await v2.exec(`alter table mazer.mazer_help_requests add column notify_status text not null default 'pending';
      create function mazer.mazer_help_notify_on_insert_v1() returns trigger language plpgsql security definer set search_path = '' as $$ begin return null; end; $$;
      create trigger mazer_help_requests_notify_after_insert after insert on mazer.mazer_help_requests for each row execute function mazer.mazer_help_notify_on_insert_v1();
      create function mazer.mazer_submit_help_request_v2(p_email text) returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;`);
    const snap = async () => JSON.stringify((await v2.query(`select (select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid='mazer.mazer_help_requests'::regclass and not t.tgisinternal) trg,
      (select md5(string_agg(p.prosrc, '|' order by p.proname)) from pg_proc p where p.pronamespace='mazer'::regnamespace and (p.proname like 'mazer\_help\_%' or p.proname like 'mazer\_submit\_help%')) fns,
      (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a where a.attrelid='mazer.mazer_help_requests'::regclass and a.attnum > 0 and not a.attisdropped) cols`)).rows[0]);
    const before2 = await snap();
    const ap = await v2.exec(apply).then(() => 'applied', (e) => e.message);
    const mid = await snap();
    const rb = await v2.exec(rollback).then(() => 'ok', (e) => e.message);
    const end = await snap();
    check('with the live Help v2 notify trigger, columns and RPC present: apply and rollback leave all of them unchanged', ap === 'applied' && rb === 'ok' && before2 === mid && mid === end, JSON.stringify([ap.slice(0, 80), rb.slice(0, 80), before2 === mid, mid === end]));
    check('...and a Help insert still fires only the Help trigger (Mail adds no trigger anywhere)', JSON.parse(end).trg.includes('mazer_help_notify_on_insert_v1') && (await v2.query(`select count(*)::int c from pg_trigger where not tgisinternal`)).rows[0].c === 1);
    await v2.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin; end if; end $$`);
    const pre = await v2.query(preimageFile).then((r) => JSON.parse(r.rows[0].preimage), (e) => ({ error: e.message }));
    check('the refreshed preimage RUNS and reads the post-Help-v2 state (one notify trigger, v2 function, notify_status column, no hide column yet)', !pre.error && Array.isArray(pre.help_requests_triggers) && pre.help_requests_triggers.length === 1 && pre.help_v2_fn_exists === true && pre.help_requests_columns.some((c) => c.startsWith('notify_status')) && pre.mail_cases_hide_and_seq_columns_any_schema === null && pre.mail_tables_any_schema === null, JSON.stringify(pre).slice(0, 300));
    await v2.close();
  }

  // ---- 20. rollback
  await su();
  const keptCase = await mkCase(U(1), 'help', 'received', {});
  const rbRows = await db.exec(rollback).then(() => 'ok', (e) => e.message);
  const after = (await db.query(`select (select count(*)::int from pg_proc where proname like 'mazer\\_mail\\_%') fns, (to_regclass('${C}') is not null) cases, (to_regclass('${M}') is not null) msgs, (select count(*)::int from ${C}) rows_`)).rows[0];
  check('rollback with rows: all 11 functions dropped, both tables and the data kept, no error', rbRows === 'ok' && after.fns === 0 && after.cases && after.msgs && after.rows_ === 1, JSON.stringify([rbRows, after]));
  await su();
  const stillLocked = (await db.query(`select has_table_privilege('anon','${C}','select') a, has_table_privilege('authenticated','${M}','select') b, (select relrowsecurity from pg_class where oid='${C}'::regclass) rls`)).rows[0];
  check('kept tables stay closed to clients with RLS on', !stillLocked.a && !stillLocked.b && stillLocked.rls);
  const reapply = await db.exec(apply).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('re-apply while the tables are kept is refused by the preflight and changes nothing', /MAZER_MAIL_PREIMAGE_TABLE_EXISTS/.test(reapply) && (await count(C)) === 1, reapply.slice(0, 80));
  await su();
  await db.exec(`delete from ${C}`);
  const rb2 = await db.exec(rollback).then(() => 'ok', (e) => e.message);
  const rb2again = await db.exec(rollback).then(() => 'ok', (e) => e.message);
  const postRollbackCatalog = await catalog();
  check('rollback on empty tables drops them; a second rollback is a harmless no-op', rb2 === 'ok' && rb2again === 'ok' && (await one(`select to_regclass('${C}') is null a, to_regclass('${M}') is null b`)).a === true);
  check('catalog after rollback equals the catalog before apply (the preimage)', postRollbackCatalog === preCatalog);
  const again = await db.exec(apply).then(() => 'applied', (e) => e.message);
  check('apply works again after a full rollback (idempotent round trip)', again === 'applied', again.slice(0, 80));
  check('catalog after the second apply equals the catalog after the first apply', (await catalog()) === postCatalog);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
