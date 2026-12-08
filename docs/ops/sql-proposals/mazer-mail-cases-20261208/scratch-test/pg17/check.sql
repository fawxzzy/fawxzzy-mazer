-- Post-apply check run by scratch-pg.mjs pair as the runner role (postgres, non-superuser, owner of the new
-- objects). Any exception fails the run. It ends with both tables EMPTY so the pair's rollback drops them and the
-- catalog comparison is exact (the rollback-with-rows case is rollback-with-rows.ps1; the race is race-test.mjs).
do $check$
declare
  r jsonb;
  n integer;
  v_no text;
  v_map jsonb;
  v_b1 constant uuid := '00000000-0000-0000-0000-0000000000b1';
  v_b2 constant uuid := '00000000-0000-0000-0000-0000000000b2';
begin
  -- guest (no auth.uid()): needs the one-time contact, stored trimmed with case kept, user_id NULL
  perform set_config('request.jwt.claim.sub', '', false);
  r := mazer.mazer_mail_submit_case_v1('help', E'\n  My progress vanished.  \n', 'pg17-guest-key-000001', 5000, null, '  Guest@Example.COM ', 'build-1', 12, 'endless', null);
  if r->>'status' is distinct from 'saved' or r->>'case_no' !~ '^H-[0-9A-HJKMNP-TV-Z]{6}$' then raise exception 'CHECK_FAILED guest submit: %', r; end if;
  v_no := r->>'case_no';
  select count(*) into n from mazer.mazer_mail_cases
   where case_no = v_no and user_id is null and contact_email = 'Guest@Example.COM' and status = 'received' and closed_at is null;
  if n <> 1 then raise exception 'CHECK_FAILED guest row %', n; end if;
  select count(*) into n from mazer.mazer_mail_messages m join mazer.mazer_mail_cases c on c.id = m.case_id
   where c.case_no = v_no and m.sender = 'player' and m.body = 'My progress vanished.';
  if n <> 1 then raise exception 'CHECK_FAILED guest message %', n; end if;
  r := mazer.mazer_mail_submit_case_v1('help', 'My progress vanished.', 'pg17-guest-key-000001', 5000, null, '  Guest@Example.COM ');
  if r->>'duplicate' is distinct from 'true' or r->>'case_no' <> v_no then raise exception 'CHECK_FAILED guest double submit: %', r; end if;

  -- validation codes, never echoing the input
  begin
    perform mazer.mazer_mail_submit_case_v1('help', 'x', 'pg17-guest-key-000002', 5000, null, null);
    raise exception 'CHECK_FAILED guest without email accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_MAIL_BAD_EMAIL' then raise exception 'CHECK_FAILED bad email message %', sqlerrm; end if;
  end;
  begin
    perform mazer.mazer_mail_submit_case_v1('help', 'x', 'pg17-guest-key-000003', 5000, 'http://spam.example', 'a@b.co');
    raise exception 'CHECK_FAILED honeypot accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_MAIL_REJECTED' then raise exception 'CHECK_FAILED honeypot message %', sqlerrm; end if;
  end;
  begin
    perform mazer.mazer_mail_submit_case_v1('help', 'x', 'pg17-guest-key-000004', 1999, null, 'a@b.co');
    raise exception 'CHECK_FAILED too-fast accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_MAIL_TOO_FAST' then raise exception 'CHECK_FAILED too-fast message %', sqlerrm; end if;
  end;
  begin
    perform mazer.mazer_mail_submit_case_v1('help', repeat('m', 601), 'pg17-guest-key-000005', 5000, null, 'a@b.co');
    raise exception 'CHECK_FAILED long body accepted';
  exception when sqlstate '22001' then
    if sqlerrm <> 'MAZER_MAIL_BODY_TOO_LONG' then raise exception 'CHECK_FAILED long body message %', sqlerrm; end if;
  end;
  begin
    perform mazer.mazer_mail_submit_case_v1('help', E'​‮  ', 'pg17-guest-key-000006', 5000, null, 'a@b.co');
    raise exception 'CHECK_FAILED invisible-only body accepted';
  exception when sqlstate '22023' then null;
  end;
  r := mazer.mazer_mail_submit_case_v1('help', repeat('m', 600), 'pg17-guest-key-000007', 5000, null, 'len@b.co');
  if r->>'status' is distinct from 'saved' then raise exception 'CHECK_FAILED 600-character body: %', r; end if;

  -- signed in: user id from auth.uid(); an email parameter is never stored; per-user hourly cap 3
  perform set_config('request.jwt.claim.sub', v_b1::text, false);
  r := mazer.mazer_mail_submit_case_v1('feedback', 'Love it', 'pg17-b1-key-00000001', 5000, null, 'secret.kid@example.com');
  if r->>'status' is distinct from 'saved' or r->>'case_no' !~ '^F-' then raise exception 'CHECK_FAILED signed-in submit: %', r; end if;
  v_no := r->>'case_no';
  select count(*) into n from mazer.mazer_mail_cases where case_no = v_no and user_id = v_b1 and contact_email is null;
  if n <> 1 then raise exception 'CHECK_FAILED signed-in row holds an email or wrong owner'; end if;
  for i in 2..3 loop
    r := mazer.mazer_mail_submit_case_v1('help', 'question ' || i, 'pg17-b1-key-0000000' || i, 5000);
    if r->>'status' is distinct from 'saved' then raise exception 'CHECK_FAILED signed-in submit %: %', i, r; end if;
  end loop;
  r := mazer.mazer_mail_submit_case_v1('help', 'question 4', 'pg17-b1-key-00000004', 5000);
  if r->>'status' is distinct from 'rate_limited' or (r->>'retry_after_seconds')::int not between 1 and 3600 then
    raise exception 'CHECK_FAILED expected rate_limited: %', r;
  end if;
  select count(*) into n from mazer.mazer_mail_cases where user_id = v_b1;
  if n <> 3 then raise exception 'CHECK_FAILED signed-in rows %', n; end if;

  -- inbox shows only the caller's own cases; another player cannot follow up on them (same error as unknown)
  r := mazer.mazer_mail_inbox_v1(20);
  if jsonb_array_length(r->'cases') <> 3 or r::text ilike '%guest%' or r::text ilike '%secret.kid%' then raise exception 'CHECK_FAILED inbox: %', r; end if;
  perform set_config('request.jwt.claim.sub', v_b2::text, false);
  r := mazer.mazer_mail_inbox_v1(20);
  if jsonb_array_length(r->'cases') <> 0 then raise exception 'CHECK_FAILED other player inbox: %', r; end if;
  begin
    perform mazer.mazer_mail_follow_up_v1(v_no, 'not mine', 'pg17-b2-key-00000001');
    raise exception 'CHECK_FAILED foreign follow-up accepted';
  exception when sqlstate 'P0002' then
    if sqlerrm <> 'MAZER_MAIL_CASE_NOT_FOUND' then raise exception 'CHECK_FAILED foreign follow-up message %', sqlerrm; end if;
  end;

  -- player Clear: another player cannot clear it (same error as unknown); Clear all hides own cases only
  begin
    perform mazer.mazer_mail_clear_case_v1(v_no, 0);
    raise exception 'CHECK_FAILED foreign clear accepted';
  exception when sqlstate 'P0002' then
    if sqlerrm <> 'MAZER_MAIL_CASE_NOT_FOUND' then raise exception 'CHECK_FAILED foreign clear message %', sqlerrm; end if;
  end;
  r := mazer.mazer_mail_clear_all_v1('{}'::jsonb);
  if (r->>'cleared')::int <> 0 then raise exception 'CHECK_FAILED other player clear all touched rows: %', r; end if;
  perform set_config('request.jwt.claim.sub', v_b1::text, false);
  begin
    perform mazer.mazer_mail_clear_all_v1(null);
    raise exception 'CHECK_FAILED clear all accepted a null cursor map';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_MAIL_BAD_CURSOR' then raise exception 'CHECK_FAILED null cursor message %', sqlerrm; end if;
  end;
  r := mazer.mazer_mail_inbox_v1(20);
  select jsonb_object_agg(x->>'case_no', x->'team_seq') into v_map from jsonb_array_elements(r->'cases') x;
  r := mazer.mazer_mail_clear_all_v1(v_map);
  if r->>'status' is distinct from 'cleared' or (r->>'cleared')::int <> 3 then raise exception 'CHECK_FAILED clear all: %', r; end if;
  r := mazer.mazer_mail_inbox_v1(20);
  if jsonb_array_length(r->'cases') <> 0 then raise exception 'CHECK_FAILED inbox after clear all: %', r; end if;
  r := mazer.mazer_mail_summary_v1();
  if (r->>'case_count')::int <> 0 then raise exception 'CHECK_FAILED summary after clear all: %', r; end if;
  select count(*) into n from mazer.mazer_mail_cases where user_id = v_b1 and player_hidden_at is not null;
  if n <> 3 then raise exception 'CHECK_FAILED hide did not keep the rows: %', n; end if;
  r := mazer.mazer_mail_clear_all_v1(v_map);
  if (r->>'cleared')::int <> 0 then raise exception 'CHECK_FAILED clear all not idempotent: %', r; end if;

  -- a team message added after the player's read keeps the case: Clear with the old cursor does not hide it
  select c.case_no into v_no from mazer.mazer_mail_cases c where c.user_id = v_b1 order by c.case_no limit 1;
  perform set_config('request.jwt.claim.sub', '', false);
  perform mazer.mazer_mail_owner_reply_v1(v_no, 'Seen after the read.', 'replied');
  perform set_config('request.jwt.claim.sub', v_b1::text, false);
  r := mazer.mazer_mail_clear_case_v1(v_no, (v_map->>v_no)::bigint);
  if r->>'status' is distinct from 'newer_message' then raise exception 'CHECK_FAILED stale clear: %', r; end if;
  r := mazer.mazer_mail_inbox_v1(20);
  if jsonb_array_length(r->'cases') <> 1 or (r->'cases'->0->>'team_seq')::int <> 1 then raise exception 'CHECK_FAILED stale clear left the case hidden: %', r; end if;
  r := mazer.mazer_mail_clear_case_v1(v_no, 1);
  if r->>'status' is distinct from 'cleared' then raise exception 'CHECK_FAILED current clear: %', r; end if;
  perform set_config('request.jwt.claim.sub', '', false);

  -- owner resolves; the player's follow-up reopens the case; a guest case loses its one-time email on resolve
  r := mazer.mazer_mail_owner_reply_v1(v_no, 'Thanks, noted.', 'noted');
  if r->>'status' is distinct from 'noted' then raise exception 'CHECK_FAILED owner noted: %', r; end if;
  select count(*) into n from mazer.mazer_mail_cases where case_no = v_no and status = 'noted' and closed_at is not null;
  if n <> 1 then raise exception 'CHECK_FAILED noted closed_at'; end if;
  perform set_config('request.jwt.claim.sub', v_b1::text, false);
  r := mazer.mazer_mail_follow_up_v1(lower(v_no), 'one more thought', 'pg17-b1-follow-00000001');
  if r->>'status' is distinct from 'saved' or r->>'case_status' <> 'received' or r->>'reopened' <> 'true' then raise exception 'CHECK_FAILED follow-up reopen: %', r; end if;
  select count(*) into n from mazer.mazer_mail_cases where case_no = v_no and status = 'received' and closed_at is null;
  if n <> 1 then raise exception 'CHECK_FAILED reopened row'; end if;
  -- the team message and the reply brought exactly this one case back; the other two stay cleared
  r := mazer.mazer_mail_inbox_v1(20);
  if jsonb_array_length(r->'cases') <> 1 or r->'cases'->0->>'case_no' <> v_no then raise exception 'CHECK_FAILED cleared case did not come back / others did: %', r; end if;
  perform set_config('request.jwt.claim.sub', '', false);
  select c.case_no into v_no from mazer.mazer_mail_cases c where c.contact_email = 'Guest@Example.COM';
  r := mazer.mazer_mail_owner_reply_v1(v_no, null, 'resolved');
  if r->>'contact_email_cleared' is distinct from 'true' then raise exception 'CHECK_FAILED guest resolve: %', r; end if;
  select count(*) into n from mazer.mazer_mail_cases where contact_email is not null and status in ('resolved', 'noted');
  if n <> 0 then raise exception 'CHECK_FAILED closed case still holds an email'; end if;

  -- retention: a 31-day-old open guest contact is cleared, a case closed over 180 days ago is deleted
  update mazer.mazer_mail_cases set created_at = now() - interval '31 days' where contact_email = 'len@b.co';
  update mazer.mazer_mail_cases set closed_at = now() - interval '181 days', updated_at = now() - interval '181 days' where status = 'resolved';
  r := mazer.mazer_mail_owner_scrub_v1(500);
  if (r->>'contacts_cleared')::int <> 1 or (r->>'cases_deleted')::int <> 1 then raise exception 'CHECK_FAILED scrub: %', r; end if;
  select count(*) into n from mazer.mazer_mail_cases where contact_email is not null;
  if n <> 0 then raise exception 'CHECK_FAILED emails left after scrub: %', n; end if;

  -- cascade: deleting the auth user deletes that player's cases and messages; guests' stay
  select count(*) into n from mazer.mazer_mail_cases where user_id is null;
  delete from auth.users where id = v_b1;
  select count(*) into n from mazer.mazer_mail_cases where user_id = v_b1;
  if n <> 0 then raise exception 'CHECK_FAILED cascade left % cases', n; end if;
  select count(*) into n from mazer.mazer_mail_messages m where not exists (select 1 from mazer.mazer_mail_cases c where c.id = m.case_id);
  if n <> 0 then raise exception 'CHECK_FAILED orphan messages %', n; end if;
  select count(*) into n from mazer.mazer_mail_cases where user_id is null;
  if n <> 1 then raise exception 'CHECK_FAILED guest case after cascade %', n; end if;

  -- leave both tables empty for the pair's rollback/catalog comparison (messages go with their cases)
  delete from mazer.mazer_mail_cases;
  select count(*) into n from mazer.mazer_mail_messages;
  if n <> 0 then raise exception 'CHECK_FAILED messages left after case delete %', n; end if;
  perform set_config('request.jwt.claim.sub', '', false);
end;
$check$;

-- role-level facts: no client table privilege; the EXECUTE matrix is exactly the contract; service_role shape
do $acl$
declare
  t text;
begin
  foreach t in array array['mazer.mazer_mail_cases', 'mazer.mazer_mail_messages'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_table_privilege('authenticated', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('anon', t, 'select,insert,update,references')
       or has_any_column_privilege('authenticated', t, 'select,insert,update,references')
       or has_table_privilege('public', t, 'select,insert,update,delete') then
      raise exception 'CHECK_FAILED client table privilege on %', t;
    end if;
    if not has_table_privilege('service_role', t, 'select,delete')
       or has_table_privilege('service_role', t, 'insert,update,truncate,references,trigger')
       or has_any_column_privilege('service_role', t, 'insert,update') then
      raise exception 'CHECK_FAILED service_role privileges on %', t;
    end if;
    if not (select relrowsecurity and not relforcerowsecurity from pg_class where oid = t::regclass)
       or exists (select 1 from pg_policy where polrelid = t::regclass) then
      raise exception 'CHECK_FAILED RLS shape on %', t;
    end if;
  end loop;
  if (select count(*) from pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer\_mail\_%') <> 11
     or exists (select 1 from pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname like 'mazer\_mail\_%'
                  and (not p.prosecdef or p.proconfig is null or not (p.proconfig @> array['search_path=""', 'lock_timeout=3s'])
                       or has_function_privilege('public', p.oid, 'execute'))) then
    raise exception 'CHECK_FAILED function shape / public execute';
  end if;
  if not has_function_privilege('anon', 'mazer.mazer_mail_submit_case_v1(text,text,text,integer,text,text,text,integer,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'mazer.mazer_mail_submit_case_v1(text,text,text,integer,text,text,text,integer,text,text)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_mail_submit_case_v1(text,text,text,integer,text,text,text,integer,text,text)', 'execute') then
    raise exception 'CHECK_FAILED submit ACL';
  end if;
  if has_function_privilege('anon', 'mazer.mazer_mail_inbox_v1(integer)', 'execute') or not has_function_privilege('authenticated', 'mazer.mazer_mail_inbox_v1(integer)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_summary_v1()', 'execute') or not has_function_privilege('authenticated', 'mazer.mazer_mail_summary_v1()', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_follow_up_v1(text,text,text)', 'execute') or not has_function_privilege('authenticated', 'mazer.mazer_mail_follow_up_v1(text,text,text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_clear_case_v1(text,bigint)', 'execute') or not has_function_privilege('authenticated', 'mazer.mazer_mail_clear_case_v1(text,bigint)', 'execute') or has_function_privilege('service_role', 'mazer.mazer_mail_clear_case_v1(text,bigint)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_clear_all_v1(jsonb)', 'execute') or not has_function_privilege('authenticated', 'mazer.mazer_mail_clear_all_v1(jsonb)', 'execute') or has_function_privilege('service_role', 'mazer.mazer_mail_clear_all_v1(jsonb)', 'execute') then
    raise exception 'CHECK_FAILED player-function ACL';
  end if;
  if has_function_privilege('anon', 'mazer.mazer_mail_owner_reply_v1(text,text,text)', 'execute') or has_function_privilege('authenticated', 'mazer.mazer_mail_owner_reply_v1(text,text,text)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_mail_owner_reply_v1(text,text,text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_owner_scrub_v1(integer)', 'execute') or has_function_privilege('authenticated', 'mazer.mazer_mail_owner_scrub_v1(integer)', 'execute')
     or not has_function_privilege('service_role', 'mazer.mazer_mail_owner_scrub_v1(integer)', 'execute') then
    raise exception 'CHECK_FAILED owner-function ACL';
  end if;
  if has_function_privilege('anon', 'mazer.mazer_mail_clean_text_v1(text)', 'execute') or has_function_privilege('authenticated', 'mazer.mazer_mail_clean_text_v1(text)', 'execute') or has_function_privilege('service_role', 'mazer.mazer_mail_clean_text_v1(text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_new_case_no_v1(text)', 'execute') or has_function_privilege('authenticated', 'mazer.mazer_mail_new_case_no_v1(text)', 'execute') or has_function_privilege('service_role', 'mazer.mazer_mail_new_case_no_v1(text)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_mail_norm_case_no_v1(text)', 'execute') or has_function_privilege('authenticated', 'mazer.mazer_mail_norm_case_no_v1(text)', 'execute') or has_function_privilege('service_role', 'mazer.mazer_mail_norm_case_no_v1(text)', 'execute') then
    raise exception 'CHECK_FAILED helper ACL';
  end if;
  if (select pg_get_userbyid(relowner) from pg_class where oid = 'mazer.mazer_mail_cases'::regclass) <> 'postgres'
     or (select rolsuper from pg_roles where rolname = current_user) then
    raise exception 'CHECK_FAILED expected a non-superuser runner owning the tables';
  end if;
end;
$acl$;
