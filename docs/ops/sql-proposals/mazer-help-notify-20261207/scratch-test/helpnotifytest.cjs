// Scratch test (in-memory Postgres via pglite 0.5.13; never touches Supabase) for
// docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql, apply-trigger.sql, rollback.sql,
// rollback-v2-cleanup.sql, rollback-trigger.sql.
// The preimage is built by running the merged v1 proposal (mazer-help-requests-20261126/apply.sql) verbatim; its
// v1 body has the same md5 as the LIVE body (preimage/c_help_notify.json), so the md5 guard is exercised for real.
// STAND-INS (not live captures, say so in every report):
//   * roles anon / authenticated / service_role; auth.users (id, email only); auth.uid() reading request.jwt.claim.sub;
//   * net.http_post: a plpgsql stub that RECORDS each call in net.stub_calls (url, body, headers, timeout) and can be
//     switched to fail (net.stub_mode); the real pg_net queues the request for a background worker instead;
//   * vault.secrets + vault.decrypted_secrets: a plain table and a view (no encryption);
//   * cron.job + cron.schedule / cron.unschedule: a table and two functions (no scheduler runs anything);
//   * the applier is pglite's superuser `postgres` (production's runner is NOT a superuser; the PG17 run in pg17/
//     covers the real runner shape, two real sessions for the claim race, and the catalog round trip).
// Single connection: real concurrency is tested in pg17/flow-test.mjs; here the second claim is sequential.
// Files under test run verbatim (CRLF normalised to LF, the bytes that are hashed and applied).
// NOT a stand-in: pgcrypto is pglite's contrib build of the real module (schema extensions, as live), and every
// recorded signature is re-computed independently here with node:crypto.
// Usage: PGLITE_SANDBOX=<dir with node_modules/@electric-sql/pglite> node helpnotifytest.cjs <repoRoot>
const { createRequire } = require('module');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sandbox = process.env.PGLITE_SANDBOX;
const req = createRequire(path.join(sandbox, 'package.json'));
const { PGlite } = req('@electric-sql/pglite');
// Real pgcrypto (pglite contrib build of the PostgreSQL module), installed in schema extensions as live.
const { pgcrypto } = req('@electric-sql/pglite/contrib/pgcrypto');
const newDb = () => new PGlite({ extensions: { pgcrypto } });
const root = process.argv[2];
const dir = 'docs/ops/sql-proposals/mazer-help-notify-20261207';
const v1Dir = 'docs/ops/sql-proposals/mazer-help-requests-20261126';
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const apply = rd(`${dir}/apply.sql`);
const applyTrigger = rd(`${dir}/apply-trigger.sql`);
const rollback = rd(`${dir}/rollback.sql`);
const cleanup = rd(`${dir}/rollback-v2-cleanup.sql`);
const rollbackTrigger = rd(`${dir}/rollback-trigger.sql`);
const v1Apply = rd(`${v1Dir}/apply.sql`);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const pgliteVersion = JSON.parse(fs.readFileSync(path.join(sandbox, 'node_modules/@electric-sql/pglite/package.json'), 'utf8')).version;
console.log(`PGlite ${pgliteVersion} (PostgreSQL 17 wasm), in-memory`);
for (const [f, s] of [['apply.sql', apply], ['apply-trigger.sql', applyTrigger], ['rollback.sql', rollback], ['rollback-v2-cleanup.sql', cleanup], ['rollback-trigger.sql', rollbackTrigger]]) {
  console.log(`### tested_file=${dir}/${f} sha256=${sha(s)}`);
}
console.log(`### preimage_file=${v1Dir}/apply.sql sha256=${sha(v1Apply)}`);

const STUB = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema mazer;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, mazer to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
-- REAL pgcrypto (contrib build), schema extensions as live
create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;
-- STAND-IN pg_net
create schema net;
create table net.stub_calls (n bigserial primary key, c_url text, c_body jsonb, c_params jsonb, c_headers jsonb, c_timeout integer);
create table net.stub_mode (fail boolean not null);
insert into net.stub_mode values (false);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$
declare v bigint;
begin
  if (select m.fail from net.stub_mode m) then raise exception 'NET_STUB_DOWN'; end if;
  insert into net.stub_calls (c_url, c_body, c_params, c_headers, c_timeout)
  values (url, body, params, headers, timeout_milliseconds) returning n into v;
  return v;
end $$;
grant usage on schema net to anon, authenticated, service_role;
grant execute on function net.http_post(text, jsonb, jsonb, jsonb, integer) to anon, authenticated, service_role;
-- STAND-IN supabase_vault
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as select s.id, s.name, s.secret as decrypted_secret from vault.secrets s;
revoke all on vault.secrets, vault.decrypted_secrets from public;
-- STAND-IN pg_cron
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text,
  username text default current_user, active boolean default true);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid into v;
  return v;
end $$;
create function cron.unschedule(job_id bigint) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobid = job_id;
  if not found then raise exception 'could not find valid entry for job %', job_id; end if;
  return true;
end $$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = job_name;
  if not found then raise exception 'could not find valid entry for job %', job_name; end if;
  return true;
end $$;
`;
const SECRET = 'scratch-test-value-not-a-secret';
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = 'mazer.mazer_help_requests';
const V2 = 'mazer.mazer_submit_help_request_v2(text,text,text,text,integer,text,text,boolean,text)';
const CLAIM = 'mazer.mazer_claim_help_notification_v1(uuid)';
const FINISH = 'mazer.mazer_finish_help_notification_v1(uuid,boolean,text)';
const URL = 'https://bxtcuhkotumitoqtrcej.supabase.co/functions/v1/mazer-help-notify';
const REF_RE = /^MZ-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
// Independent signature check (node:crypto, not pgcrypto): the contract amendment's exact scheme.
const hmacHex = (key, id, ts) => crypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(Buffer.from(`${id}.${ts}`, 'utf8')).digest('hex');
const signedOk = (c, key) => {
  const h = c.c_headers ?? {};
  const keys = JSON.stringify(Object.keys(h).sort());
  const ts = h['x-mazer-notify-ts'];
  const nowS = Math.floor(Date.now() / 1000);
  return keys === '["Content-Type","x-mazer-notify-sig","x-mazer-notify-ts"]' && h['Content-Type'] === 'application/json'
    && /^[0-9]{10}$/.test(ts) && Math.abs(nowS - Number(ts)) <= 60
    && /^[0-9a-f]{64}$/.test(h['x-mazer-notify-sig']) && h['x-mazer-notify-sig'] === hmacHex(key, c.c_body.id, ts)
    && !JSON.stringify(c).includes(key);
};
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { (ok ? pass++ : fail++); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? '  [' + String(detail).slice(0, 300) + ']' : ''}`); };

const setupPreimage = async (m) => {
  await m.exec(STUB);
  for (let i = 1; i <= 8; i++) await m.exec(`insert into auth.users (id, email) values ('${U(i)}', 'player${i}@example.com')`);
  await m.exec(`update auth.users set email = 'no-dot@localhost' where id = '${U(7)}'`); // 1 live account fails the shape
  await m.exec(`update auth.users set email = null where id = '${U(8)}'`);
  await m.exec(v1Apply);
};

(async () => {
  const db = newDb();
  await setupPreimage(db);
  const logs = [];
  const opts = { onNotice: (n) => logs.push(`${n.severity}: ${n.message}`) };

  const as = async (role, uid) => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
    if (role) await db.exec(`set role ${role}`);
  };
  const su = async () => { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); };
  const v1 = async (e, m) => (await db.query('select mazer.mazer_submit_help_request_v1($1::text,$2::text) r', [e, m], opts)).rows[0].r;
  const v2args = (a) => [a.email ?? null, a.message ?? null, a.category ?? null, a.build ?? null, a.level ?? null, a.mode ?? null, a.platform ?? null, a.standalone ?? null, a.viewport ?? null];
  const v2 = async (a) => (await db.query('select mazer.mazer_submit_help_request_v2($1::text,$2::text,$3::text,$4::text,$5::integer,$6::text,$7::text,$8::boolean,$9::text) r', v2args(a), opts)).rows[0].r;
  const tryV2 = async (a) => { try { return { ok: await v2(a) }; } catch (e) { return { err: e.message, code: e.code, detail: e.detail ?? '' }; } };
  const claim = async (id) => (await db.query('select mazer.mazer_claim_help_notification_v1($1::uuid) r', [id])).rows[0].r;
  const finish = async (id, ok, err) => db.query('select mazer.mazer_finish_help_notification_v1($1::uuid,$2::boolean,$3::text)', [id, ok, err]);
  const tryExec = async (sql, p = []) => { try { const r = await db.query(sql, p); return { ok: r.rows }; } catch (e) { return { err: e.message, code: e.code }; } };
  const one = async (sql) => { await su(); return (await db.query(sql)).rows[0]; };
  const count = async (where = 'true') => Number((await one(`select count(*)::int c from ${T} where ${where}`)).c);
  const wipe = async () => { await su(); await db.exec(`delete from ${T}; delete from net.stub_calls; update net.stub_mode set fail = false;`); };
  const calls = async () => { await su(); return (await db.query('select * from net.stub_calls order by n')).rows; };
  const ins = async (cols) => {
    await su();
    const keys = Object.keys(cols);
    const extraCols = keys.map((k) => `, ${k}`).join('');
    const extraVals = keys.map((_, i) => `, $${i + 1}`).join('');
    const r = await db.query(`insert into ${T} (contact_email, message${extraCols}) values ('seed@example.com', 'seed'${extraVals}) returning id`, keys.map((k) => cols[k]));
    return r.rows[0].id;
  };
  const catalog = async (m = db) => {
    if (m === db) await su();
    const q = async (s) => JSON.stringify((await m.query(s)).rows);
    return [
      await q(`select c.relname, c.relkind, c.relrowsecurity, c.relacl::text from pg_class c where c.relnamespace='mazer'::regnamespace order by 1`),
      await q(`select attrelid::regclass::text t, attname, atttypid::regtype::text ty, attnotnull, atthasdef, attacl::text from pg_attribute where attrelid in (select oid from pg_class where relnamespace='mazer'::regnamespace) and attnum > 0 and not attisdropped order by 1,2`),
      await q(`select p.proname, pg_get_function_identity_arguments(p.oid) a, p.proacl::text, p.prosecdef, p.proconfig::text, md5(p.prosrc) from pg_proc p where p.pronamespace='mazer'::regnamespace order by 1,2`),
      await q(`select conname, pg_get_constraintdef(oid) from pg_constraint where connamespace='mazer'::regnamespace order by 1`),
      await q(`select indexrelid::regclass::text from pg_index where indrelid='${T}'::regclass order by 1`),
      await q(`select tgname from pg_trigger where tgrelid='${T}'::regclass and not tgisinternal order by 1`),
      await q(`select jobname, schedule, command from cron.job order by 1`),
      await q(`select polname from pg_policy order by 1`)
    ].join('\n');
  };
  const fresh = async (setup, sql) => {
    const m = newDb();
    await setupPreimage(m);
    const out = await m.exec(setup + sql).then(() => 'applied', (e) => e.message);
    await m.exec('rollback').catch(() => {});
    await m.close();
    return out;
  };

  // ---- 0. preflight aborts (each in a fresh database built like the live preimage)
  const preCatalog = await catalog();
  const pf = [
    ['the live v1 body changed', `create or replace function mazer.mazer_submit_help_request_v1(p_email text, p_message text, p_build_id text default null, p_player_level integer default null, p_game_mode text default null) returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;\n`, 'V1_CHANGED'],
    ['a same-name function of any signature exists', `create function mazer.mazer_claim_help_notification_v1(integer) returns integer language sql as 'select 1';\n`, 'FUNCTION_EXISTS'],
    ['a new column name is already taken', `alter table ${T} add column ref_code text;\n`, 'COLUMN_EXISTS'],
    ['a trigger already exists on the table', `create function public.t() returns trigger language plpgsql as 'begin return null; end'; create trigger t after insert on ${T} for each row execute function public.t();\n`, 'TRIGGER_EXISTS'],
    ['pg_net is missing', `drop function net.http_post(text, jsonb, jsonb, jsonb, integer);\n`, 'MISSING_PG_NET'],
    ['vault is missing', `drop view vault.decrypted_secrets;\n`, 'MISSING_VAULT'],
    ['pgcrypto is missing (no extensions.hmac)', `drop extension pgcrypto;\n`, 'MISSING_HMAC'],
    ['pgcrypto sits in another schema (no extensions.hmac)', `alter extension pgcrypto set schema public;\n`, 'MISSING_HMAC']
  ];
  for (const [name, setup, code] of pf) {
    const out = await fresh(setup, apply);
    check(`preflight aborts when ${name} (PREIMAGE_${code})`, new RegExp(`MAZER_HELP_NOTIFY_PREIMAGE_${code}`).test(out), out);
  }
  const trigEarly = await fresh(`${apply}\ninsert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}');\n`, applyTrigger);
  check('apply-trigger.sql runs straight after apply.sql when the secret exists (sanity)', trigEarly === 'applied', trigEarly);
  const trigNoApply = await fresh('', applyTrigger);
  check('apply-trigger.sql before apply.sql aborts (TRIGGER_NEEDS_APPLY_SQL)', /MAZER_HELP_NOTIFY_TRIGGER_NEEDS_APPLY_SQL/.test(trigNoApply), trigNoApply);

  // ---- 1. apply
  await db.exec(apply);
  const postCatalog = await catalog();
  check('apply.sql runs clean and changes the catalog', postCatalog !== preCatalog);
  check('apply.sql creates no trigger and no cron job (step 2 does)', (await count()) === 0 && (await one(`select count(*)::int c from pg_trigger where tgrelid='${T}'::regclass and not tgisinternal`)).c === 0 && (await one('select count(*)::int c from cron.job')).c === 0);

  // ---- 2. privileges (independent of the post-image block)
  await su();
  const fp = async (role, fn) => (await db.query(`select has_function_privilege($1, $2, 'execute') x`, [role, fn])).rows[0].x;
  const helpers = ['mazer.mazer_new_help_ref()', 'mazer.mazer_help_notify_post_v1(uuid)', 'mazer.mazer_help_notify_on_insert_v1()', 'mazer.mazer_help_notify_sweep_v1()'];
  check('v2: anon and authenticated may execute; public and service_role may not', (await fp('anon', V2)) && (await fp('authenticated', V2)) && !(await fp('public', V2)) && !(await fp('service_role', V2)));
  check('claim and finish: service_role only', (await fp('service_role', CLAIM)) && (await fp('service_role', FINISH)) && !(await fp('anon', CLAIM)) && !(await fp('authenticated', CLAIM)) && !(await fp('public', FINISH)) && !(await fp('authenticated', FINISH)));
  let helperOk = true;
  for (const h of helpers) for (const r of ['public', 'anon', 'authenticated', 'service_role']) if (await fp(r, h)) helperOk = false;
  check('helpers (ref generator, post, trigger body, sweep): nobody but the owner', helperOk);
  await as('authenticated', U(1));
  const anonClaim = await tryExec(`select mazer.mazer_claim_help_notification_v1('${U(1)}'::uuid)`);
  const anonSweep = await tryExec('select mazer.mazer_help_notify_sweep_v1()');
  const anonPost = await tryExec(`select mazer.mazer_help_notify_post_v1('${U(1)}'::uuid)`);
  check('a signed-in player calling claim / sweep / post is refused (permission denied)', [anonClaim, anonSweep, anonPost].every((r) => /permission denied/.test(r.err ?? '')), JSON.stringify([anonClaim, anonSweep, anonPost]));
  await as('service_role', null);
  const srvV2 = await tryExec(`select mazer.mazer_submit_help_request_v2('a@b.co', 'x')`);
  const srvUpd = await tryExec(`update ${T} set notify_status = 'sent', notified_at = now()`);
  check('service_role cannot call v2 nor write the delivery columns directly', /permission denied/.test(srvV2.err ?? '') && /permission denied/.test(srvUpd.err ?? ''), JSON.stringify([srvV2, srvUpd]));

  // ---- 3. v1 still works, rows get a ref code and start pending
  await as('anon', null);
  const r1 = await v1('v1guest@example.com', 'v1 still works');
  const row1 = await one(`select * from ${T}`);
  check('v1 unchanged: returns exactly {"status":"saved"}', JSON.stringify(r1) === '{"status":"saved"}', JSON.stringify(r1));
  check('a v1 row gets a ref code (MZ- + 6 from the 31-letter alphabet), notify pending, 0 attempts', REF_RE.test(row1.ref_code) && row1.notify_status === 'pending' && row1.notify_attempts === 0 && row1.notified_at === null && row1.notify_claimed_at === null, JSON.stringify(row1));

  // ---- 4. v2 guest happy path
  await wipe();
  await as('anon', null);
  const g = await v2({ email: ' Guest@Example.com ', message: ' Map froze \n on level 12 ', category: ' Bug ', build: 'abc1234', level: 12, mode: 'endless', platform: 'IOS', standalone: true, viewport: '390x844' });
  const grow = await one(`select * from ${T}`);
  check('v2 guest -> {"status":"saved","ref":<the row ref_code>} and nothing else', g.status === 'saved' && g.ref === grow.ref_code && REF_RE.test(g.ref) && Object.keys(g).sort().join() === 'ref,status', JSON.stringify(g));
  check('v2 guest row: user NULL, email/message trimmed, category and platform lower-cased, standalone, viewport, context', grow.user_id === null && grow.contact_email === 'Guest@Example.com' && grow.message === 'Map froze \n on level 12' && grow.category === 'bug' && grow.platform === 'ios' && grow.standalone === true && grow.viewport === '390x844' && grow.build_id === 'abc1234' && grow.player_level === 12 && grow.game_mode === 'endless' && grow.notify_status === 'pending', JSON.stringify(grow));
  await v2({ email: 'ctx@example.com', message: 'bad context', category: 'complaint', platform: 'windows phone', viewport: '390 x 844', build: 'bad id!', level: -1, mode: 'DROP', standalone: null });
  const crow = await one(`select * from ${T} where contact_email = 'ctx@example.com'`);
  check('v2: unusable category / platform / viewport / build / level / mode become NULL, the message still saves', crow.category === null && crow.platform === null && crow.viewport === null && crow.build_id === null && crow.player_level === null && crow.game_mode === null && crow.standalone === null, JSON.stringify(crow));
  for (const [vp, ok] of [['1x844', false], ['390x844', true], ['99999x10', true], ['100000x10', false], ['390x844\n', false]]) {
    await wipe(); await as('anon', null);
    await v2({ email: `vp${Math.random().toString(36).slice(2, 7)}@example.com`, message: 'vp', viewport: vp });
    const vr = await one(`select viewport from ${T}`);
    check(`viewport ${JSON.stringify(vp)} -> ${ok ? 'kept' : 'NULL'}`, ok ? vr.viewport === vp : vr.viewport === null, JSON.stringify(vr));
  }
  await wipe(); await as('anon', null);
  const minimal = await v2({ email: 'min@example.com', message: 'two args only' });
  check('v2 with only email + message (every context parameter defaulted) saves', minimal.status === 'saved');
  const named = (await db.query(`select mazer.mazer_submit_help_request_v2(p_email => 'named@example.com', p_message => 'named', p_platform => 'android') r`)).rows[0].r;
  check('v2 by named arguments (PostgREST style) saves', named.status === 'saved' && (await count(`platform = 'android'`)) === 1);

  // ---- 5. v2 signed in, email from the account
  await wipe();
  await as('authenticated', U(1));
  const s1 = await v2({ email: null, message: 'signed in, no email typed', category: 'question' });
  const srow = await one(`select * from ${T}`);
  check('signed in + NULL email -> saved with the account email, user id from auth.uid()', s1.status === 'saved' && srow.contact_email === 'player1@example.com' && srow.user_id === U(1), JSON.stringify(srow));
  check('the account email is never echoed in the response', !JSON.stringify(s1).includes('player1'), JSON.stringify(s1));
  await as('authenticated', U(2));
  await v2({ email: '   ', message: 'blank email typed' });
  check('signed in + blank email -> account email', (await count(`user_id = '${U(2)}' and contact_email = 'player2@example.com'`)) === 1);
  await as('authenticated', U(3));
  await v2({ email: 'typed@example.com', message: 'typed email wins' });
  check('signed in + typed email -> the typed email is stored', (await count(`user_id = '${U(3)}' and contact_email = 'typed@example.com'`)) === 1);
  for (const [label, role, uid] of [['guest + NULL email', 'anon', null], ['signed-in account whose email fails the shape (no dot)', 'authenticated', U(7)], ['signed-in account with NULL email', 'authenticated', U(8)], ['token for a user that does not exist', 'authenticated', U(999)], ['authenticated role without a uid', 'authenticated', null]]) {
    await as(role, uid);
    const r = await tryV2({ email: null, message: 'x' });
    check(`${label} -> MAZER_HELP_BAD_EMAIL 22023, nothing stored, account email not echoed`, r.err === 'MAZER_HELP_BAD_EMAIL' && r.code === '22023' && !/localhost|@/.test(`${r.err} ${r.detail}`), JSON.stringify(r));
  }
  check('refused calls stored nothing (3 rows from this block)', (await count()) === 3);

  // ---- 6. v2 validation and codes are v1's
  await wipe(); await as('anon', null);
  const codes = [
    [{ email: 'bad', message: 'x' }, 'MAZER_HELP_BAD_EMAIL', '22023'],
    [{ email: 'a b@c.de', message: 'x' }, 'MAZER_HELP_BAD_EMAIL', '22023'],
    [{ email: 'x'.repeat(250) + '@b.co', message: 'x' }, 'MAZER_HELP_BAD_EMAIL', '22023'],
    [{ email: 'leak-probe@example.com', message: ' \n\t ' }, 'MAZER_HELP_MESSAGE_EMPTY', '22023'],
    [{ email: 'leak-probe@example.com', message: null }, 'MAZER_HELP_MESSAGE_EMPTY', '22023'],
    [{ email: 'leak-probe@example.com', message: 'L'.repeat(2001) }, 'MAZER_HELP_MESSAGE_TOO_LONG', '22001']
  ];
  for (const [a, code, state] of codes) {
    const r = await tryV2(a);
    check(`v2 ${code} (${state}) for ${JSON.stringify(a).slice(0, 50)}, bare code, input not echoed`, r.err === code && r.code === state && !/leak|LLLL|a b@/.test(`${r.err} ${r.detail}`), JSON.stringify(r).slice(0, 120));
  }
  check('v2: 2000 characters (emoji) accepted, 254-character email accepted', (await v2({ email: 'x'.repeat(249) + '@b.co', message: '\u{1F600}'.repeat(2000) })).status === 'saved');

  // ---- 7. rate limits are v1's and SHARED with v1
  await wipe(); await as('anon', null);
  const mix = [await v1('Same@Mail.io', 'v1 one'), await v1('same@mail.io', 'v1 two'), await v2({ email: 'SAME@mail.io', message: 'v2 three' }), await v2({ email: 'same@MAIL.io', message: 'v2 four' })];
  check('per email 3/hour counted across v1 AND v2 (case-insensitive): 4th is rate_limited', mix.slice(0, 3).every((o) => o.status === 'saved') && mix[3].status === 'rate_limited' && mix[3].retry_after_seconds > 0 && mix[3].retry_after_seconds <= 3600, JSON.stringify(mix));
  await wipe(); await as('authenticated', U(4));
  const um = [await v1('u4a@example.com', 'a'), await v1('u4b@example.com', 'b'), await v2({ email: null, message: 'c' }), await v2({ email: 'u4d@example.com', message: 'd' })];
  check('per user 3/hour counted across v1 and v2 (null-email path included)', um.slice(0, 3).every((o) => o.status === 'saved') && um[3].status === 'rate_limited', JSON.stringify(um));
  await wipe();
  for (let i = 0; i < 10; i++) await ins({ user_id: U(5), created_at: new Date(Date.now() - (61 + i * 60) * 60000).toISOString() });
  await as('authenticated', U(5));
  const ud = await v2({ email: null, message: 'eleventh' });
  check('per user 10/24h: 11th refused with a wait over an hour', ud.status === 'rate_limited' && ud.retry_after_seconds > 3600, JSON.stringify(ud));
  await wipe();
  for (let i = 0; i < 29; i++) await db.exec(`insert into ${T} (contact_email, message, created_at) values ('g${i}@x.io', 'guest', now() - make_interval(secs => ${3500 - i * 60}))`);
  await as('anon', null);
  check('guest pool 30/hour: the 30th guest message (via v2) is saved', (await v2({ email: 'g29@x.io', message: 'thirtieth' })).status === 'saved');
  check('guest pool: the 31st guest message via v1 is refused (pool shared)', (await v1('g30@x.io', 'thirty-first')).status === 'rate_limited');
  await as('authenticated', U(6));
  check('guest pool full: a signed-in player can still send via v2', (await v2({ email: null, message: 'player' })).status === 'saved');
  await wipe();
  for (let i = 0; i < 90; i++) await db.exec(`insert into ${T} (user_id, contact_email, message, created_at) values (null, 'gl${i}@x.io', 'x', now() - make_interval(secs => ${3540 - i * 39}))`);
  await as('authenticated', U(6));
  check('global 90/hour applies to v2 too', (await v2({ email: null, message: 'ninety-first' })).status === 'rate_limited');
  {
    const lockKey = async (sql) => {
      await db.exec('begin');
      await db.query(sql);
      const r = (await db.query(`select objid::bigint, classid::bigint from pg_catalog.pg_locks where locktype = 'advisory' and pid = pg_catalog.pg_backend_pid()`)).rows;
      await db.exec('rollback');
      return JSON.stringify(r);
    };
    await wipe(); await as('anon', null);
    const k1 = await lockKey(`select mazer.mazer_submit_help_request_v1('lk1@example.com', 'x')`);
    const k2 = await lockKey(`select mazer.mazer_submit_help_request_v2('lk2@example.com', 'x')`);
    check('v1 and v2 take the SAME advisory lock (one serialised budget)', k1 === k2 && k1 !== '[]', `${k1} vs ${k2}`);
  }
  await wipe(); await as('anon', null);
  for (let i = 0; i < 5; i++) await tryV2({ email: 'bad', message: 'x' });
  check('invalid v2 calls consume no budget', (await v2({ email: 'after@example.com', message: 'ok' })).status === 'saved' && (await count()) === 1);

  // ---- 8. ref codes
  await su();
  const refs = (await db.query(`select mazer.mazer_new_help_ref() r from generate_series(1, 3000)`)).rows.map((r) => r.r);
  const chars = new Set(refs.join('').replace(/MZ-/g, ''));
  check('3000 generated codes all match MZ-[31-letter alphabet]{6}; no 0, O, 1, I or L ever appears', refs.every((r) => REF_RE.test(r)) && ![...'0O1IL'].some((c) => chars.has(c)), [...chars].sort().join(''));
  check('the generator reaches all 31 characters (no stuck byte mapping)', chars.size === 31, String(chars.size));
  check('3000 codes are distinct (31^6 space)', new Set(refs).size === refs.length);
  const dupe = await tryExec(`insert into ${T} (contact_email, message, ref_code) select 'd@x.io', 'dupe', ref_code from ${T} limit 1`);
  check('the unique index refuses a duplicate ref code (backstop)', /mazer_help_requests_ref_code_key/.test(dupe.err ?? ''), JSON.stringify(dupe));
  const badRef = await tryExec(`insert into ${T} (contact_email, message, ref_code) values ('d@x.io', 'bad ref', 'MZ-00000O')`);
  check('the table refuses a malformed ref code', /ref_code_check/.test(badRef.err ?? ''), JSON.stringify(badRef));

  // ---- 9. claim / finish happy path
  await wipe();
  await as('authenticated', U(1));
  await v2({ email: null, message: 'claim me', category: 'idea', build: 'b1', level: 3, mode: 'endless', platform: 'desktop', standalone: false, viewport: '1280x720' });
  const id = (await one(`select id from ${T}`)).id;
  await as('service_role', null);
  const c1 = await claim(id);
  const keys = ['build_id', 'category', 'contact_email', 'created_at', 'game_mode', 'message', 'platform', 'player_level', 'ref_code', 'signed_in', 'standalone', 'user_id', 'viewport'];
  check('claim -> {"status":"claimed","row":{...}} with exactly the 13 contract keys', c1.status === 'claimed' && Object.keys(c1).sort().join() === 'row,status' && Object.keys(c1.row).sort().join() === keys.join(), JSON.stringify(Object.keys(c1.row ?? {})));
  check('claimed row values: email, message, signed_in true, user id, context', c1.row.contact_email === 'player1@example.com' && c1.row.message === 'claim me' && c1.row.signed_in === true && c1.row.user_id === U(1) && c1.row.category === 'idea' && c1.row.platform === 'desktop' && c1.row.standalone === false && c1.row.viewport === '1280x720' && c1.row.player_level === 3 && REF_RE.test(c1.row.ref_code), JSON.stringify(c1.row));
  const afterClaim = await one(`select notify_status, notify_attempts, notify_claimed_at, notified_at from ${T}`);
  check('claim sets sending, attempts 1, claimed_at; notified_at still NULL', afterClaim.notify_status === 'sending' && afterClaim.notify_attempts === 1 && afterClaim.notify_claimed_at !== null && afterClaim.notified_at === null, JSON.stringify(afterClaim));
  await as('service_role', null);
  const c2 = await claim(id);
  check('a second claim while the first is in flight -> skip in_progress (one winner)', c2.status === 'skip' && c2.reason === 'in_progress', JSON.stringify(c2));
  await finish(id, true, null);
  const sent = await one(`select notify_status, notified_at, notify_error from ${T}`);
  check('finish(ok) -> sent with notified_at', sent.notify_status === 'sent' && sent.notified_at !== null && sent.notify_error === null, JSON.stringify(sent));
  await as('service_role', null);
  check('claim after sent -> skip already_sent', JSON.stringify(await claim(id)) === '{"reason": "already_sent", "status": "skip"}' || (await claim(id)).reason === 'already_sent');
  await finish(id, false, 'LATE_FAILURE');
  check('a late finish(not ok) on a sent row changes nothing', (await one(`select notify_status from ${T}`)).notify_status === 'sent');
  await as('service_role', null);
  check('claim of an unknown id -> skip not_found; NULL id -> skip not_found', (await claim(U(4242))).reason === 'not_found' && (await claim(null)).reason === 'not_found');
  await as('anon', null);
  const gid = (await v2({ email: 'g@example.com', message: 'guest claim' })) && (await one(`select id from ${T} where contact_email = 'g@example.com'`)).id;
  await as('service_role', null);
  const gc = await claim(gid);
  check('guest row claim: signed_in false, user_id null', gc.status === 'claimed' && gc.row.signed_in === false && gc.row.user_id === null, JSON.stringify(gc.row));

  // ---- 10. finish(not ok): error codes normalised
  for (const [given, stored] of [['RESEND_429', 'RESEND_429'], ['TIMEOUT', 'TIMEOUT'], ['bad text with spaces and an@email.com', 'UNKNOWN'], [null, 'UNKNOWN'], ['', 'UNKNOWN'], ['A'.repeat(65), 'UNKNOWN'], ['A'.repeat(64), 'A'.repeat(64)], ['lower_case', 'UNKNOWN'], ['OK\n', 'UNKNOWN']]) {
    await wipe();
    const fid = await ins({ notify_status: 'sending', notify_attempts: 1, notify_claimed_at: new Date().toISOString() });
    await as('service_role', null);
    await finish(fid, false, given);
    const fr = await one(`select notify_status, notify_error, notified_at from ${T}`);
    check(`finish(not ok, ${JSON.stringify(given)?.slice(0, 20)}) -> failed / ${stored.slice(0, 12)}`, fr.notify_status === 'failed' && fr.notify_error === stored && fr.notified_at === null, JSON.stringify(fr));
  }
  await wipe();
  const pid = await ins({});
  await as('service_role', null);
  await finish(pid, true, null);
  check('finish on a pending (never claimed) row changes nothing', (await one(`select notify_status from ${T}`)).notify_status === 'pending');
  await finish(pid, null, null);
  check('finish with p_ok NULL on a pending row changes nothing', (await one(`select notify_status from ${T}`)).notify_status === 'pending');

  // ---- 11. retries, stuck sending, attempts exhausted
  await wipe();
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const failed = await ins({ notify_status: 'failed', notify_attempts: 2, notify_error: 'TIMEOUT', notify_claimed_at: ago(20) });
  const stuck = await ins({ notify_status: 'sending', notify_attempts: 2, notify_claimed_at: ago(11) });
  const fresh9 = await ins({ notify_status: 'sending', notify_attempts: 1, notify_claimed_at: ago(9) });
  const spent = await ins({ notify_status: 'failed', notify_attempts: 5, notify_error: 'TIMEOUT', notify_claimed_at: ago(30) });
  const stuckLast = await ins({ notify_status: 'sending', notify_attempts: 5, notify_claimed_at: ago(15) });
  const skipped = await ins({ notify_status: 'skipped' });
  await as('service_role', null);
  const cf = await claim(failed);
  check('a failed row is claimed again (attempts 3)', cf.status === 'claimed' && (await one(`select notify_attempts a from ${T} where id='${failed}'`)).a === 3);
  await as('service_role', null);
  check('sending for 11 minutes -> reclaimed (attempts 3)', (await claim(stuck)).status === 'claimed' && (await one(`select notify_attempts a from ${T} where id='${stuck}'`)).a === 3);
  await as('service_role', null);
  check('sending for 9 minutes -> skip in_progress', (await claim(fresh9)).reason === 'in_progress');
  await as('service_role', null);
  check('failed with 5 attempts -> skip attempts_exhausted, row unchanged', (await claim(spent)).reason === 'attempts_exhausted' && (await one(`select notify_attempts a, notify_status s from ${T} where id='${spent}'`)).a === 5);
  await as('service_role', null);
  const sl = await claim(stuckLast);
  const slr = await one(`select notify_status s, notify_error e, notify_attempts a from ${T} where id='${stuckLast}'`);
  check('sending (stale) on the 5th attempt -> attempts_exhausted and closed as failed / STUCK_SENDING', sl.reason === 'attempts_exhausted' && slr.s === 'failed' && slr.e === 'STUCK_SENDING' && slr.a === 5, JSON.stringify([sl, slr]));
  await as('service_role', null);
  check("a 'skipped' row -> skip skipped (owner closed it)", (await claim(skipped)).reason === 'skipped');
  {
    await wipe();
    const loop = await ins({});
    let attempts = 0;
    for (let i = 0; i < 7; i++) {
      await as('service_role', null);
      const r = await claim(loop);
      if (r.status === 'claimed') { attempts++; await finish(loop, false, 'RESEND_500'); }
    }
    check('a row that always fails is attempted exactly 5 times, then attempts_exhausted', attempts === 5 && (await one(`select notify_attempts a from ${T}`)).a === 5);
  }

  // ---- 12. caps: 10 per rolling hour, 30 per rolling 24 hours
  const capCase = async (rows) => { await wipe(); for (const r of rows) await ins(r); const t = await ins({}); await as('service_role', null); const r = await claim(t); const after = await one(`select notify_status s, notify_attempts a from ${T} where id='${t}'`); return { r, after }; };
  const sentAt = (min) => ({ notify_status: 'sent', notify_attempts: 1, notified_at: ago(min), notify_claimed_at: ago(min + 0.1) });
  const nine = Array.from({ length: 9 }, (_, i) => sentAt(5 + i * 5));
  const ten = Array.from({ length: 10 }, (_, i) => sentAt(5 + i * 5));
  let cc = await capCase(nine);
  check('9 sent in the last hour -> the 10th is claimed (boundary)', cc.r.status === 'claimed', JSON.stringify(cc.r));
  cc = await capCase(ten);
  check('10 sent in the last hour -> capped, retry in (0, 3600], row left pending with 0 attempts', cc.r.status === 'capped' && cc.r.retry_after_seconds > 0 && cc.r.retry_after_seconds <= 3600 && cc.after.s === 'pending' && cc.after.a === 0, JSON.stringify(cc));
  check('capped retry = until the OLDEST send in the hour ages out (oldest 50 min ago -> 540..660 s)', cc.r.retry_after_seconds >= 540 && cc.r.retry_after_seconds <= 660, String(cc.r.retry_after_seconds));
  cc = await capCase([...nine, { notify_status: 'sending', notify_attempts: 1, notify_claimed_at: ago(1) }]);
  check('9 sent + 1 in flight (sending) -> capped (an in-flight email uses a slot)', cc.r.status === 'capped', JSON.stringify(cc.r));
  cc = await capCase([...nine, { notify_status: 'failed', notify_attempts: 1, notify_error: 'TIMEOUT', notify_claimed_at: ago(2) }]);
  check('9 sent + 1 failed attempt in the hour -> capped (a failed attempt may still have been delivered)', cc.r.status === 'capped');
  cc = await capCase(Array.from({ length: 10 }, (_, i) => sentAt(61 + i)));
  check('10 sent but all over an hour ago -> claimed', cc.r.status === 'claimed');
  const day29 = Array.from({ length: 29 }, (_, i) => sentAt(70 + i * 40));
  const day30 = Array.from({ length: 30 }, (_, i) => sentAt(70 + i * 40));
  cc = await capCase(day29);
  check('29 sent in 24 h (none in the last hour) -> claimed (boundary)', cc.r.status === 'claimed', JSON.stringify(cc.r));
  cc = await capCase(day30);
  check('30 sent in 24 h -> capped with a wait over an hour (oldest ~20.5 h ago -> ~3.5 h)', cc.r.status === 'capped' && cc.r.retry_after_seconds > 3600 && cc.r.retry_after_seconds <= 4 * 3600, JSON.stringify(cc.r));
  cc = await capCase(Array.from({ length: 30 }, (_, i) => sentAt(25 * 60 + i)));
  check('30 sent 25 h ago -> claimed (outside the day window)', cc.r.status === 'claimed');
  {
    await wipe();
    for (const r of nine) await ins(r);
    const re = await ins({ notify_status: 'failed', notify_attempts: 1, notify_error: 'TIMEOUT', notify_claimed_at: ago(3) });
    await as('service_role', null);
    check('the row being re-claimed is not counted against itself (9 sent + this failed row -> claimed)', (await claim(re)).status === 'claimed');
  }
  {
    // MUTANT: count only 'sent' rows (as a literal reading of the contract would). 9 sent + 1 in flight then
    // lets an 11th email out within the hour; the proposal's counting refuses it (above).
    const mutant = apply.replace("h.notify_status in ('sending', 'failed') and h.notify_claimed_at", "h.notify_status in ('failed') and h.notify_claimed_at");
    const m = newDb();
    await setupPreimage(m);
    await m.exec(mutant);
    for (const r of nine) await m.query(`insert into ${T} (contact_email, message, notify_status, notify_attempts, notified_at, notify_claimed_at) values ('s@x.io', 's', $1, $2, $3, $4)`, [r.notify_status, r.notify_attempts, r.notified_at, r.notify_claimed_at]);
    await m.query(`insert into ${T} (contact_email, message, notify_status, notify_attempts, notify_claimed_at) values ('s@x.io', 'inflight', 'sending', 1, now())`);
    const t = (await m.query(`insert into ${T} (contact_email, message) values ('t@x.io', 't') returning id`)).rows[0].id;
    const mr = (await m.query('select mazer.mazer_claim_help_notification_v1($1::uuid) r', [t])).rows[0].r;
    await m.close();
    check('MUTANT: counting only sent rows lets the 11th email of the hour out (the in-flight case above bites)', mutant !== apply && mr.status === 'claimed', JSON.stringify(mr));
  }
  {
    // MUTANT: drop "h.id <> p_id": a failed row re-claimed with 9 sent would count itself and be capped.
    const mutant = apply.replace('where h.id <> p_id\n      and ((h.notify_status', 'where true\n      and ((h.notify_status');
    const m = newDb();
    await setupPreimage(m);
    await m.exec(mutant);
    for (const r of nine) await m.query(`insert into ${T} (contact_email, message, notify_status, notify_attempts, notified_at, notify_claimed_at) values ('s@x.io', 's', $1, $2, $3, $4)`, [r.notify_status, r.notify_attempts, r.notified_at, r.notify_claimed_at]);
    const t = (await m.query(`insert into ${T} (contact_email, message, notify_status, notify_attempts, notify_error, notify_claimed_at) values ('t@x.io', 't', 'failed', 1, 'TIMEOUT', now() - interval '3 minutes') returning id`)).rows[0].id;
    const mr = (await m.query('select mazer.mazer_claim_help_notification_v1($1::uuid) r', [t])).rows[0].r;
    await m.close();
    check('MUTANT: without "id <> p_id" a retry counts itself and is capped (the self-exclusion case above bites)', mutant !== apply && mr.status === 'capped', JSON.stringify(mr));
  }
  {
    // Claim holds the notify advisory lock and the row lock until commit.
    await wipe();
    const lid = await ins({});
    await as('service_role', null);
    await db.exec('begin');
    await claim(lid);
    const locks = (await db.query(`select locktype, mode from pg_catalog.pg_locks where pid = pg_catalog.pg_backend_pid() and (locktype = 'advisory' or (locktype = 'relation' and relation = '${T}'::regclass))`)).rows;
    await db.exec('rollback');
    check('claim takes the notify advisory lock (exclusive) and a ROW SHARE+ lock on the table for FOR UPDATE', locks.some((l) => l.locktype === 'advisory' && l.mode === 'ExclusiveLock') && locks.some((l) => l.locktype === 'relation' && /RowShare|RowExclusive/.test(l.mode)), JSON.stringify(locks));
  }

  // ---- 13. step 2: trigger + cron
  await wipe();
  const noSecret = await db.exec(applyTrigger).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('apply-trigger.sql without the Vault secret aborts (TRIGGER_MISSING_SECRET) and creates nothing', /MAZER_HELP_NOTIFY_TRIGGER_MISSING_SECRET/.test(noSecret) && (await catalog()) === postCatalog, noSecret);
  await su(); await db.exec(`insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '')`);
  const emptySecret = await db.exec(applyTrigger).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('apply-trigger.sql with an EMPTY secret aborts too', /MAZER_HELP_NOTIFY_TRIGGER_MISSING_SECRET/.test(emptySecret), emptySecret);
  await su(); await db.exec(`update vault.secrets set secret = '${SECRET}' where name = 'mazer_help_notify_secret'`);
  await db.exec(applyTrigger);
  await db.exec(applyTrigger);
  const job = (await one(`select count(*)::int c, max(schedule) s, max(command) cmd from cron.job where jobname = 'mazer-help-notify-sweep'`));
  check('apply-trigger.sql twice -> exactly one trigger and one job (*/5, the sweep call, no secret in the command)', (await one(`select count(*)::int c from pg_trigger where tgrelid='${T}'::regclass and not tgisinternal`)).c === 1 && job.c === 1 && job.s === '*/5 * * * *' && job.cmd === 'select mazer.mazer_help_notify_sweep_v1()' && !job.cmd.includes(SECRET), JSON.stringify(job));
  const triggerCatalog = await catalog();

  await as('anon', null);
  const t1 = await v2({ email: 'trig@example.com', message: 'PRIVATE MESSAGE TEXT', category: 'bug' });
  const trow = await one(`select id from ${T}`);
  const tc = await calls();
  check('a v2 insert queues exactly one http_post', t1.status === 'saved' && tc.length === 1, JSON.stringify(tc));
  check('the call: function URL, body exactly {"id":"<row uuid>"}, timeout 10 s', tc[0].c_url === URL && JSON.stringify(tc[0].c_body) === JSON.stringify({ id: trow.id }) && tc[0].c_timeout === 10000, JSON.stringify(tc[0]));
  check('the call headers: exactly Content-Type json, x-mazer-notify-ts (10-digit unix seconds, now) and x-mazer-notify-sig (64 lowercase hex)', JSON.stringify(Object.keys(tc[0].c_headers).sort()) === '["Content-Type","x-mazer-notify-sig","x-mazer-notify-ts"]' && /^[0-9]{10}$/.test(tc[0].c_headers['x-mazer-notify-ts']) && Math.abs(Math.floor(Date.now() / 1000) - Number(tc[0].c_headers['x-mazer-notify-ts'])) <= 60 && /^[0-9a-f]{64}$/.test(tc[0].c_headers['x-mazer-notify-sig']), JSON.stringify(tc[0].c_headers));
  check('the signature verifies against an INDEPENDENT node:crypto HMAC-SHA256(secret, "<body id>.<ts>")', tc[0].c_headers['x-mazer-notify-sig'] === hmacHex(SECRET, tc[0].c_body.id, tc[0].c_headers['x-mazer-notify-ts']) && signedOk(tc[0], SECRET));
  check('a wrong key or a different id gives a different signature (the check is not vacuous)', tc[0].c_headers['x-mazer-notify-sig'] !== hmacHex(SECRET + 'x', tc[0].c_body.id, tc[0].c_headers['x-mazer-notify-ts']) && tc[0].c_headers['x-mazer-notify-sig'] !== hmacHex(SECRET, U(1), tc[0].c_headers['x-mazer-notify-ts']));
  check('the raw secret appears NOWHERE in the queued request (url, body, params, headers), and no x-mazer-notify-secret header', !JSON.stringify(tc[0]).includes(SECRET) && !JSON.stringify(tc[0]).includes('x-mazer-notify-secret'), JSON.stringify(tc[0]));
  check('no email, message or ref code anywhere in the queued request', !/trig@example|PRIVATE MESSAGE|MZ-/.test(JSON.stringify(tc[0])));
  await as('anon', null);
  await v1('trigv1@example.com', 'v1 path');
  const tc2 = await calls();
  check('a v1 insert also queues a call (the trigger is on the table), signed for its own id', tc2.length === 2 && tc2[1].c_body.id !== tc2[0].c_body.id && signedOk(tc2[1], SECRET));
  {
    // ts comes from clock_timestamp(): two posts inside ONE transaction (as in one sweep run) a second apart
    // carry different timestamps and signatures. MUTANT with now() instead: same ts in the transaction.
    await su(); await db.exec('delete from net.stub_calls');
    const pid1 = (await one(`select id from ${T} limit 1`)).id;
    await db.exec(`begin; select mazer.mazer_help_notify_post_v1('${pid1}'); select pg_sleep(1.1); select mazer.mazer_help_notify_post_v1('${pid1}'); commit;`);
    const two = await calls();
    check('two posts of one id in one transaction 1.1 s apart: ts differ, sigs differ, both verify', two.length === 2 && Number(two[1].c_headers['x-mazer-notify-ts']) > Number(two[0].c_headers['x-mazer-notify-ts']) && two[0].c_headers['x-mazer-notify-sig'] !== two[1].c_headers['x-mazer-notify-sig'] && two.every((c) => signedOk(c, SECRET)), JSON.stringify(two.map((c) => c.c_headers['x-mazer-notify-ts'])));
    const mutant = apply.replace('extract(epoch from pg_catalog.clock_timestamp())', 'extract(epoch from pg_catalog.now())');
    const m = newDb();
    await setupPreimage(m);
    await m.exec(mutant);
    await m.exec(`insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}')`);
    const mid = (await m.query(`insert into ${T} (contact_email, message) values ('m@x.io', 'm') returning id`)).rows[0].id;
    await m.exec(`begin; select mazer.mazer_help_notify_post_v1('${mid}'); select pg_sleep(1.1); select mazer.mazer_help_notify_post_v1('${mid}'); commit;`);
    const mts = (await m.query('select c_headers->>\'x-mazer-notify-ts\' ts from net.stub_calls order by n')).rows.map((r) => r.ts);
    await m.close();
    check('MUTANT: ts from now() repeats inside one transaction (the clock_timestamp case above bites)', mutant !== apply && mts.length === 2 && mts[0] === mts[1], JSON.stringify(mts));
  }

  // pg_net failure / missing secret never fail or roll back the insert
  await wipe();
  await su(); await db.exec('update net.stub_mode set fail = true; set client_min_messages = log;');
  logs.length = 0;
  await as('anon', null);
  const down = await v2({ email: 'down@example.com', message: 'net is down SECRETIVE TEXT' });
  check('http_post raising an error: the v2 submit is still saved, row pending, no call recorded', down.status === 'saved' && (await count(`contact_email = 'down@example.com' and notify_status = 'pending'`)) === 1 && (await calls()).length === 0);
  check('the swallowed error is logged with its SQLSTATE only (no email, message, id or secret)', logs.some((l) => /^LOG: MAZER_HELP_NOTIFY_ENQUEUE_FAILED sqlstate=P0001$/.test(l)) && !logs.some((l) => /down@|SECRETIVE|net is down|scratch-test-value|NET_STUB_DOWN/.test(l)), JSON.stringify(logs));
  await su(); await db.exec('reset client_min_messages; update net.stub_mode set fail = false;');
  await as('anon', null);
  check('v1 is also unaffected by a failing http_post', (await v1('down1@example.com', 'v1 while down')).status === 'saved');
  await su(); await db.exec(`delete from net.stub_calls; update vault.secrets set name = 'parked' where name = 'mazer_help_notify_secret'`);
  await as('anon', null);
  const nos = await v2({ email: 'nosecret@example.com', message: 'no secret' });
  check('secret missing: the submit is saved and NO call is made', nos.status === 'saved' && (await calls()).length === 0);
  await su();
  await db.exec(`update ${T} set created_at = now() - interval '5 minutes'`);
  check('secret missing: post_v1 returns NULL and the sweep posts nothing (no unsigned call)', (await one(`select mazer.mazer_help_notify_post_v1(id) is null x from ${T} limit 1`)).x === true && (await one('select mazer.mazer_help_notify_sweep_v1() n')).n === 0 && (await calls()).length === 0);
  await db.exec(`insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '')`);
  await as('anon', null);
  const emp = await v2({ email: 'emptysecret@example.com', message: 'empty secret' });
  check('secret EMPTY: the submit is saved, post_v1 returns NULL, NO call is made', emp.status === 'saved' && (await one(`select mazer.mazer_help_notify_post_v1(id) is null x from ${T} limit 1`)).x === true && (await calls()).length === 0);
  await su(); await db.exec(`delete from vault.secrets where name = 'mazer_help_notify_secret'; update vault.secrets set name = 'mazer_help_notify_secret' where name = 'parked'`);
  {
    // MUTANT: the trigger body without its exception handler -> a pg_net failure fails the player's submit.
    const mutant = apply.replace("  begin\n    perform mazer.mazer_help_notify_post_v1(new.id);\n  exception when others then\n    raise log 'MAZER_HELP_NOTIFY_ENQUEUE_FAILED sqlstate=%', sqlstate;\n  end;\n", '  perform mazer.mazer_help_notify_post_v1(new.id);\n');
    const m = newDb();
    await setupPreimage(m);
    await m.exec(mutant);
    await m.exec(`insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}')`);
    await m.exec(applyTrigger);
    await m.exec('update net.stub_mode set fail = true');
    const out = await m.query(`select mazer.mazer_submit_help_request_v2('m@example.com', 'x') r`).then(() => 'saved', (e) => e.message);
    await m.close();
    check('MUTANT: without the exception handler a pg_net failure fails the submit (the case above bites)', mutant !== apply && /NET_STUB_DOWN/.test(out), out);
  }

  // ---- 14. sweep selection
  await wipe();
  await su();
  const sweepIds = {};
  const mk = async (name, cols) => { sweepIds[name] = await ins(cols); };
  await mk('pendingOld', { created_at: ago(60) });
  await mk('failedOld', { created_at: ago(50), notify_status: 'failed', notify_attempts: 1, notify_error: 'TIMEOUT', notify_claimed_at: ago(40) });
  await mk('stuck', { created_at: ago(40), notify_status: 'sending', notify_attempts: 1, notify_claimed_at: ago(11) });
  await mk('pendingFresh', { created_at: ago(1) });
  await mk('sendingFresh', { created_at: ago(30), notify_status: 'sending', notify_attempts: 1, notify_claimed_at: ago(5) });
  await mk('tooOld', { created_at: ago(4 * 24 * 60) });
  await mk('spent', { created_at: ago(20), notify_status: 'failed', notify_attempts: 5, notify_error: 'TIMEOUT', notify_claimed_at: ago(15) });
  await mk('sent', { created_at: ago(20), notify_status: 'sent', notify_attempts: 1, notified_at: ago(19), notify_claimed_at: ago(19) });
  await mk('skipped', { created_at: ago(20), notify_status: 'skipped' });
  await mk('stuckLast', { created_at: ago(35), notify_status: 'sending', notify_attempts: 5, notify_claimed_at: ago(15) });
  await mk('sendingFresh5', { created_at: ago(25), notify_status: 'sending', notify_attempts: 5, notify_claimed_at: ago(5) });
  await db.exec('delete from net.stub_calls');
  const swept = (await db.query('select mazer.mazer_help_notify_sweep_v1() n')).rows[0].n;
  const sweepCalls1 = await calls();
  const sweptIds = sweepCalls1.map((c) => c.c_body.id);
  check('sweep posts pending/failed rows (< 5 attempts) and sending rows older than 10 min at ANY attempt count (incl. the 5th), oldest first', swept === 4 && JSON.stringify(sweptIds) === JSON.stringify([sweepIds.pendingOld, sweepIds.failedOld, sweepIds.stuck, sweepIds.stuckLast]), JSON.stringify({ swept, sweptIds, sweepIds }));
  check('sweep skips: created < 2 min ago, sending < 10 min (also at 5 attempts), older than 3 days, failed at 5 attempts, sent, skipped', !['pendingFresh', 'sendingFresh', 'sendingFresh5', 'tooOld', 'spent', 'sent', 'skipped'].some((k) => sweptIds.includes(sweepIds[k])));
  check('every swept call is signed for its own id (independent node:crypto check), no secret in any call', sweepCalls1.length === 4 && sweepCalls1.every((c) => signedOk(c, SECRET)));
  check('sweep does not change any row (the Edge Function claims)', (await count(`notify_status = 'pending'`)) === 3 && (await count(`notify_status = 'sending' and notify_attempts = 5`)) === 2);
  {
    // The sweep recomputes ts and sig on every post: a later run posts the same rows with a newer ts.
    await new Promise((r) => setTimeout(r, 1100));
    await su(); await db.exec('delete from net.stub_calls');
    await db.query('select mazer.mazer_help_notify_sweep_v1()');
    const sweepCalls2 = await calls();
    const fresher = sweepCalls2.length === 4 && sweepCalls2.every((c, i) => c.c_body.id === sweepCalls1[i].c_body.id && Number(c.c_headers['x-mazer-notify-ts']) > Number(sweepCalls1[i].c_headers['x-mazer-notify-ts']) && c.c_headers['x-mazer-notify-sig'] !== sweepCalls1[i].c_headers['x-mazer-notify-sig'] && signedOk(c, SECRET));
    check('a second sweep 1.1 s later re-signs every post: newer ts, new sig, still verifies', fresher, JSON.stringify(sweepCalls2.map((c) => c.c_headers)));
    // Finding 3: the posted stuck-at-5 row is closed by the claim, then never swept again.
    await as('service_role', null);
    const sl5 = await claim(sweepIds.stuckLast);
    const sl5r = await one(`select notify_status s, notify_error e, notify_attempts a from ${T} where id = '${sweepIds.stuckLast}'`);
    check('the swept stuck-at-5 row: claim answers attempts_exhausted and closes it failed / STUCK_SENDING', sl5.reason === 'attempts_exhausted' && sl5r.s === 'failed' && sl5r.e === 'STUCK_SENDING' && sl5r.a === 5, JSON.stringify([sl5, sl5r]));
    await su(); await db.exec('delete from net.stub_calls');
    await db.query('select mazer.mazer_help_notify_sweep_v1()');
    check('after that the closed row (failed, 5 attempts) is never swept again', !(await calls()).some((c) => c.c_body.id === sweepIds.stuckLast));
    // MUTANT: the old filter (attempts < 5 for every status) never posts the stuck-at-5 row, so it stays
    // 'sending' forever unless something else claims it.
    const oldWhere = "    where h.notify_attempts < 5\n      and h.created_at > pg_catalog.now() - interval '3 days'\n      and h.created_at < pg_catalog.now() - interval '2 minutes'\n      and (h.notify_status in ('pending', 'failed')\n        or (h.notify_status = 'sending' and h.notify_claimed_at < pg_catalog.now() - interval '10 minutes'))\n";
    const newWhere = "    where h.created_at > pg_catalog.now() - interval '3 days'\n      and h.created_at < pg_catalog.now() - interval '2 minutes'\n      and ((h.notify_status in ('pending', 'failed') and h.notify_attempts < 5)\n        or (h.notify_status = 'sending' and h.notify_claimed_at < pg_catalog.now() - interval '10 minutes'))\n";
    const mutant = apply.includes(newWhere) ? apply.replace(newWhere, () => oldWhere) : apply;
    const m = newDb();
    await setupPreimage(m);
    await m.exec(mutant);
    await m.exec(`insert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}')`);
    await m.query(`insert into ${T} (contact_email, message, created_at, notify_status, notify_attempts, notify_claimed_at) values ('s5@x.io', 's5', now() - interval '35 minutes', 'sending', 5, now() - interval '15 minutes')`);
    const mn = (await m.query('select mazer.mazer_help_notify_sweep_v1() n')).rows[0].n;
    await m.close();
    check('MUTANT: with the old "attempts < 5" filter the stuck-at-5 row is never posted (the case above bites)', mutant !== apply && mn === 0, String(mn));
  }
  await wipe();
  for (let i = 0; i < 8; i++) await ins({ created_at: ago(100 - i) });
  const oldest5 = (await db.query(`select id from ${T} order by created_at limit 5`)).rows.map((r) => r.id);
  await db.exec('delete from net.stub_calls');
  await db.query('select mazer.mazer_help_notify_sweep_v1()');
  check('sweep takes at most 5 per run, the 5 oldest', JSON.stringify((await calls()).map((c) => c.c_body.id)) === JSON.stringify(oldest5));
  await db.exec('delete from net.stub_calls; update net.stub_mode set fail = true;');
  const sweepDown = await tryExec('select mazer.mazer_help_notify_sweep_v1() n');
  check('sweep with pg_net failing: returns 0, raises nothing', Array.isArray(sweepDown.ok) && sweepDown.ok[0].n === 0, JSON.stringify(sweepDown));
  await db.exec('update net.stub_mode set fail = false');

  // ---- 15. kill switch
  await wipe();
  await db.exec(rollbackTrigger);
  check('rollback-trigger.sql removes the trigger and the job, keeps every function', (await one(`select count(*)::int c from pg_trigger where tgrelid='${T}'::regclass and not tgisinternal`)).c === 0 && (await one('select count(*)::int c from cron.job')).c === 0 && (await catalog()) === postCatalog);
  await as('anon', null);
  check('after the kill switch, submits still save and make no call', (await v2({ email: 'k@example.com', message: 'k' })).status === 'saved' && (await calls()).length === 0);
  await su();
  check('rollback-trigger.sql twice is harmless', await db.exec(rollbackTrigger).then(() => true, () => false));
  await db.exec(applyTrigger);
  check('apply-trigger.sql after the kill switch restores the same catalog', (await catalog()) === triggerCatalog);

  // ---- 16. PII never in an error, notice or log line; no raise carries a variable other than sqlstate / a count
  const raises = apply.split('\n').filter((l) => /\braise\b/.test(l));
  check('every raise in apply.sql is a bare code or logs only sqlstate', raises.every((l) => /raise exception '[A-Z0-9_]+'( using errcode = '\d+')?;/.test(l.trim()) || /raise log '[A-Z0-9_]+ sqlstate=%', sqlstate;/.test(l.trim())), raises.filter((l) => !/raise exception '[A-Z0-9_]+'/.test(l)).join(' | '));
  const rbRaises = rollback.split('\n').filter((l) => /\braise\b/.test(l));
  check('rollback.sql raises only bare codes', rbRaises.length > 0 && rbRaises.every((l) => /^raise exception '[A-Z0-9_]+';$/.test(l.trim())), rbRaises.join(' | '));
  const clRaises = cleanup.split('\n').filter((l) => /\braise\b/.test(l));
  check('rollback-v2-cleanup.sql raises only codes and a row count', clRaises.length > 0 && clRaises.every((l) => /^raise (exception '[A-Z0-9_]+'|notice 'MAZER_HELP_NOTIFY_CLEANUP_KEPT_COLUMNS rows=%', v_rows);$/.test(l.trim())), clRaises.join(' | '));
  {
    // The secret variable feeds only the HMAC key: never a header, the body, the url or the params.
    const post = apply.slice(apply.indexOf('create function mazer.mazer_help_notify_post_v1'), apply.indexOf('revoke all on function mazer.mazer_help_notify_post_v1'));
    const httpCall = post.slice(post.indexOf('net.http_post('));
    const secretUses = post.split('\n').filter((l) => /v_secret/.test(l)).map((l) => l.trim());
    check('apply.sql: no x-mazer-notify-secret anywhere; v_secret only read from Vault, tested, and used as the HMAC key; not in the http_post call', !apply.includes('x-mazer-notify-secret') && !httpCall.includes('v_secret') && JSON.stringify(secretUses) === JSON.stringify(['v_secret text;', 'select s.decrypted_secret into v_secret', "if v_secret is null or v_secret = '' then", "pg_catalog.convert_to(v_secret, 'UTF8'),"]) && (apply.match(/mazer_help_notify_secret/g) ?? []).length === 2, JSON.stringify(secretUses));
  }

  // ---- 17. re-apply refused
  const reRun = await db.exec(apply).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('a second apply.sql aborts (PREIMAGE_FUNCTION_EXISTS) and changes nothing', /MAZER_HELP_NOTIFY_PREIMAGE_FUNCTION_EXISTS/.test(reRun) && (await catalog()) === triggerCatalog, reRun);

  // ---- 18. rollback.sql, empty table: notify machinery gone, v2 KEPT and still saving (cached clients);
  //          rollback-v2-cleanup.sql afterwards -> exact preimage; apply again -> same post-image
  const NOTIFY_FNS = "('mazer_claim_help_notification_v1','mazer_finish_help_notification_v1','mazer_help_notify_post_v1','mazer_help_notify_on_insert_v1','mazer_help_notify_sweep_v1')";
  const notifyGone = async () => (await one(`select count(*)::int c from pg_proc where pronamespace='mazer'::regnamespace and proname in ${NOTIFY_FNS}`)).c === 0
    && (await one(`select count(*)::int c from pg_trigger where tgrelid='${T}'::regclass and not tgisinternal`)).c === 0
    && (await one('select count(*)::int c from cron.job')).c === 0;
  const v2Kept = async () => (await one(`select (to_regprocedure('${V2}') is not null and to_regprocedure('mazer.mazer_new_help_ref()') is not null and has_function_privilege('anon', '${V2}', 'execute') and has_function_privilege('authenticated', '${V2}', 'execute') and (select count(*) from pg_attribute where attrelid='${T}'::regclass and attname in ('ref_code','category','platform','standalone','viewport','notify_status','notified_at','notify_attempts','notify_error','notify_claimed_at') and not attisdropped) = 10) x`)).x === true;
  await wipe();
  logs.length = 0;
  await db.exec(rollback, opts);
  check('rollback.sql (trigger + job present, 0 rows): the 5 notify functions, the trigger and the job are gone; v2 (anon + authenticated execute), its generator and the 10 columns are KEPT; no notice', (await notifyGone()) && (await v2Kept()) && logs.length === 0, JSON.stringify(logs));
  const rbCatalog = await catalog();
  await as('anon', null);
  const v2After = await v2({ email: 'after-rb@example.com', message: 'v2 after rollback', category: 'bug' });
  check('after rollback.sql a guest v2 call (a cached client) still SAVES with an MZ- ref, and no call is queued', v2After.status === 'saved' && REF_RE.test(v2After.ref) && (await calls()).length === 0, JSON.stringify(v2After));
  await as('authenticated', U(1));
  const v2AuthAfter = await v2({ message: 'signed in after rollback' });
  check('after rollback.sql a signed-in v2 call with NULL email still saves (account email used)', v2AuthAfter.status === 'saved' && (await one(`select contact_email e from ${T} where message = 'signed in after rollback'`)).e === 'player1@example.com', JSON.stringify(v2AuthAfter));
  await as('anon', null);
  check('v1 works after rollback.sql', JSON.stringify(await v1('after-rb1@example.com', 'v1 after rollback')) === '{"status":"saved"}');
  check('rows saved after rollback.sql simply stay pending (nothing can send or claim)', (await count()) === 3 && (await count(`notify_status = 'pending' and notify_attempts = 0`)) === 3);
  await wipe();
  const rb2 = await db.exec(rollback).then(() => 'ran', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('rollback.sql a second time is refused (ROLLBACK_NOT_APPLIED) and changes nothing', /MAZER_HELP_NOTIFY_ROLLBACK_NOT_APPLIED/.test(rb2) && (await catalog()) === rbCatalog, rb2);
  const reRb = await db.exec(apply).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('apply.sql after rollback.sql (v2 kept) is refused (PREIMAGE_FUNCTION_EXISTS or COLUMN_EXISTS) and changes nothing', /MAZER_HELP_NOTIFY_PREIMAGE_(FUNCTION|COLUMN)_EXISTS/.test(reRb) && (await catalog()) === rbCatalog, reRb);
  logs.length = 0;
  await su();
  await db.exec(cleanup, opts);
  check('rollback-v2-cleanup.sql (0 rows) -> catalog equals the preimage exactly, no KEPT notice', (await catalog()) === preCatalog && logs.length === 0, JSON.stringify(logs));
  await as('anon', null);
  check('v1 works after the cleanup', JSON.stringify(await v1('after-cl@example.com', 'v1 after cleanup')) === '{"status":"saved"}');
  await wipe();
  const cl2 = await db.exec(cleanup).then(() => 'ran', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('rollback-v2-cleanup.sql a second time is refused (CLEANUP_NOT_APPLIED) and changes nothing', /MAZER_HELP_NOTIFY_CLEANUP_NOT_APPLIED/.test(cl2) && (await catalog()) === preCatalog, cl2);
  await db.exec(apply);
  check('apply.sql after rollback + cleanup -> the same post-image', (await catalog()) === postCatalog);
  const clEarly = await db.exec(cleanup).then(() => 'ran', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('rollback-v2-cleanup.sql BEFORE rollback.sql is refused (CLEANUP_NEEDS_ROLLBACK) and changes nothing', /MAZER_HELP_NOTIFY_CLEANUP_NEEDS_ROLLBACK/.test(clEarly) && (await catalog()) === postCatalog, clEarly);
  await wipe();
  await db.exec(rollback);
  check('rollback.sql with only step 1 applied (no trigger, no job) -> the same kept state as with the trigger', (await catalog()) === rbCatalog);
  await db.exec(cleanup);
  check('... and the cleanup after it -> preimage', (await catalog()) === preCatalog);

  // ---- 19. rollback with rows: data kept, v2 keeps saving; the later cleanup with rows keeps the columns
  await db.exec(apply);
  await db.exec(applyTrigger);
  await as('anon', null);
  await v2({ email: 'keep@example.com', message: 'keep me', category: 'bug' });
  const keepRef = (await one(`select ref_code from ${T}`)).ref_code;
  logs.length = 0;
  await su();
  await db.exec(rollback, opts);
  const kept = await one(`select count(*)::int c, max(ref_code) r, max(category) k from ${T}`);
  check('rollback with rows: the row, its ref code and category are KEPT', kept.c === 1 && kept.r === keepRef && kept.k === 'bug', JSON.stringify(kept));
  check('rollback with rows: no notice (rollback.sql never touches columns or rows)', logs.length === 0, JSON.stringify(logs));
  check('rollback with rows: claim, finish, post, trigger body, sweep, trigger and job are gone; v2, generator and columns kept', (await notifyGone()) && (await v2Kept()));
  await su(); await db.exec('delete from net.stub_calls');
  await as('anon', null);
  const v2Rows = await v2({ email: 'keep3@example.com', message: 'v2 after rollback with rows', platform: 'ios' });
  check('rollback with rows: v2 still saves (cached clients) with a new MZ- ref, no outbound call', v2Rows.status === 'saved' && REF_RE.test(v2Rows.ref) && v2Rows.ref !== keepRef && (await calls()).length === 0, JSON.stringify(v2Rows));
  await as('anon', null);
  const afterKeep = await v1('keep2@example.com', 'v1 after rollback with rows');
  check('rollback with rows: v1 still saves (ref_code default kept with its generator)', afterKeep.status === 'saved' && REF_RE.test((await one(`select ref_code from ${T} where contact_email = 'keep2@example.com'`)).ref_code));
  await as('anon', null);
  check('kept table still unreadable by clients', /permission denied/.test((await tryExec(`select * from ${T}`)).err ?? ''));
  const reAfterKeep = await db.exec(apply).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('apply.sql after a rollback with rows is refused (PREIMAGE_COLUMN_EXISTS or FUNCTION_EXISTS)', /MAZER_HELP_NOTIFY_PREIMAGE_(COLUMN|FUNCTION)_EXISTS/.test(reAfterKeep), reAfterKeep);
  logs.length = 0;
  await su();
  await db.exec(cleanup, opts);
  const clKept = await one(`select to_regprocedure('${V2}') is null v2gone, to_regprocedure('mazer.mazer_new_help_ref()') is not null gen, (select count(*)::int from ${T}) n, (select ref_code from ${T} where contact_email = 'keep@example.com') r`);
  check('cleanup with rows: notice MAZER_HELP_NOTIFY_CLEANUP_KEPT_COLUMNS rows=3 (a count, no row data); v2 dropped; generator, columns and rows kept', logs.some((l) => l === 'NOTICE: MAZER_HELP_NOTIFY_CLEANUP_KEPT_COLUMNS rows=3') && clKept.v2gone === true && clKept.gen === true && clKept.n === 3 && clKept.r === keepRef, JSON.stringify([logs, clKept]));
  await as('anon', null);
  const afterCl = await v1('keep4@example.com', 'v1 after cleanup with rows');
  check('cleanup with rows: v1 still saves with a ref code', afterCl.status === 'saved' && REF_RE.test((await one(`select ref_code from ${T} where contact_email = 'keep4@example.com'`)).ref_code));
  await as('anon', null);
  const lateV2 = await tryV2({ email: 'late@example.com', message: 'late client' });
  check('cleanup with rows: a v2 call now fails (function does not exist), the documented cache-horizon cost', /does not exist/.test(lateV2.err ?? ''), JSON.stringify(lateV2));
  const reAfterCl = await db.exec(apply).then(() => 'applied', (e) => e.message);
  await db.exec('rollback').catch(() => {});
  check('apply.sql after a cleanup that kept columns is refused (PREIMAGE_COLUMN_EXISTS or FUNCTION_EXISTS)', /MAZER_HELP_NOTIFY_PREIMAGE_(COLUMN|FUNCTION)_EXISTS/.test(reAfterCl), reAfterCl);

  // ---- 20. timeouts in force; post-image assertions bite
  const probe = (txt) => txt.replace(/commit;\s*$/, "do $p$ begin if current_setting('lock_timeout') <> '3s' or current_setting('statement_timeout') <> '15s' then raise exception 'TIMEOUTS_NOT_SET'; end if; end $p$;\ncommit;\n");
  for (const [name, setup, file] of [['apply.sql', '', apply], ['apply-trigger.sql', `${apply}\ninsert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}');\n`, applyTrigger], ['rollback-trigger.sql', '', rollbackTrigger], ['rollback.sql', `${apply}\n`, rollback], ['rollback-v2-cleanup.sql', `${apply}\n${rollback}\n`, cleanup]]) {
    const out = await fresh(setup, probe(file));
    check(`${name}: lock_timeout 3s and statement_timeout 15s in force at commit`, out === 'applied', out);
  }
  const V2SIG = 'mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text)';
  const rbMutants = [
    ['rollback.sql also drops v2', rollback, 'do $postimage$', () => `drop function ${V2SIG};\n\ndo $postimage$`, `${apply}\n`, 'ROLLBACK_V2_NOT_CALLABLE'],
    ['rollback.sql revokes v2 from anon', rollback, 'do $postimage$', () => `revoke execute on function ${V2SIG} from anon;\n\ndo $postimage$`, `${apply}\n`, 'ROLLBACK_V2_NOT_CALLABLE'],
    ['rollback.sql leaves the claim function', rollback, 'drop function mazer.mazer_claim_help_notification_v1(uuid);\n', () => '', `${apply}\n`, 'ROLLBACK_INCOMPLETE'],
    // (the trigger body must stay too, or its DROP FUNCTION fails on the dependency before the assertion runs)
    ['rollback.sql leaves the trigger (and its body)', rollback.replace('drop function mazer.mazer_help_notify_on_insert_v1();\n', ''), 'drop trigger if exists mazer_help_requests_notify_after_insert on mazer.mazer_help_requests;\n', () => '', `${apply}\ninsert into vault.secrets (name, secret) values ('mazer_help_notify_secret', '${SECRET}');\n${applyTrigger}\n`, 'ROLLBACK_INCOMPLETE'],
    ['cleanup leaves v2', cleanup, `drop function ${V2SIG};\n`, () => '', `${apply}\n${rollback}\n`, 'CLEANUP_INCOMPLETE']
  ];
  for (const [name, file, from, to, setup, code] of rbMutants) {
    const out = file.includes(from) ? await fresh(setup, file.replace(from, to)) : 'MUTANT-TEXT-NOT-FOUND';
    check(`MUTANT: ${name} aborts (${code})`, new RegExp(`MAZER_HELP_NOTIFY_${code}`).test(out), out);
  }
  const mutants = [
    ['claim also granted to authenticated', 'grant execute on function mazer.mazer_claim_help_notification_v1(uuid) to service_role;', 'grant execute on function mazer.mazer_claim_help_notification_v1(uuid) to service_role, authenticated;', 'WORKER_ACL'],
    ['finish not granted to service_role', 'grant execute on function mazer.mazer_finish_help_notification_v1(uuid, boolean, text) to service_role;', '', 'WORKER_ACL'],
    ['v2 left executable by public', 'revoke all on function mazer.mazer_submit_help_request_v2(text, text, text, text, integer, text, text, boolean, text) from public, anon, authenticated, service_role;', '', 'V2_ACL'],
    ['post helper left executable by public', 'revoke all on function mazer.mazer_help_notify_post_v1(uuid) from public, anon, authenticated, service_role;', '', 'HELPER_ACL'],
    ['sweep granted to service_role', 'revoke all on function mazer.mazer_help_notify_sweep_v1() from public, anon, authenticated, service_role;', 'revoke all on function mazer.mazer_help_notify_sweep_v1() from public, anon, authenticated; grant execute on function mazer.mazer_help_notify_sweep_v1() to service_role;', 'HELPER_ACL'],
    ['v2 SECURITY INVOKER', "returns jsonb\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nset lock_timeout = '3s'\nvolatile\nas $$\ndeclare\n  v_uid uuid := auth.uid();", "returns jsonb\nlanguage plpgsql\nsecurity invoker\nset search_path = ''\nset lock_timeout = '3s'\nvolatile\nas $$\ndeclare\n  v_uid uuid := auth.uid();", 'FUNCTION_SHAPE'],
    ['claim without lock_timeout', "create function mazer.mazer_claim_help_notification_v1(p_id uuid)\nreturns jsonb\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nset lock_timeout = '3s'\n", "create function mazer.mazer_claim_help_notification_v1(p_id uuid)\nreturns jsonb\nlanguage plpgsql\nsecurity definer\nset search_path = ''\n", 'FUNCTION_SHAPE'],
    ['trigger body without an empty search_path', "returns trigger\nlanguage plpgsql\nsecurity definer\nset search_path = ''\n", 'returns trigger\nlanguage plpgsql\nsecurity definer\n', 'FUNCTION_SHAPE'],
    ['ref_code without its default', '  alter column ref_code set default mazer.mazer_new_help_ref(),\n', '', 'COLUMNS'],
    ['service_role given UPDATE on the delivery state', '-- Post-image assertions', 'grant update (notify_status) on mazer.mazer_help_requests to service_role;\n-- Post-image assertions', 'SERVICE_ROLE_PRIVILEGE']
  ];
  for (const [name, from, to, code] of mutants) {
    const out = apply.includes(from) ? await fresh('', apply.replace(from, () => to)) : 'MUTANT-TEXT-NOT-FOUND';
    check(`MUTANT: ${name} aborts the apply (POSTIMAGE_${code})`, new RegExp(`MAZER_HELP_NOTIFY_POSTIMAGE_${code}`).test(out), out);
  }

  await su();
  console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
