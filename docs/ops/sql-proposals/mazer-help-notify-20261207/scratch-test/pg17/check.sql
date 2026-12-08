-- Post-apply check run by scratch-pg.mjs pair as the runner role (postgres, non-superuser, owner of the new
-- objects). Any exception fails the run. It ends with the table EMPTY so the pair's rollback drops the new
-- columns and the catalog comparison is exact (rollback with rows and the trigger path: flow-test.mjs).
do $check$
declare
  r jsonb;
  n integer;
  v_id uuid;
  v_ref text;
  c_ref constant text := '^MZ-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$';
begin
  -- v1 unchanged: {"status":"saved"} and the row gets a ref code
  perform set_config('request.jwt.claim.sub', '', false);
  r := mazer.mazer_submit_help_request_v1('v1@example.com', 'v1 still works');
  if r::text <> '{"status": "saved"}' then raise exception 'CHECK_FAILED v1 response %', r; end if;
  select h.ref_code into v_ref from mazer.mazer_help_requests h where h.contact_email = 'v1@example.com';
  if v_ref !~ c_ref then raise exception 'CHECK_FAILED v1 row ref'; end if;

  -- v2 guest: saved with the row's ref, enums normalised, bad context NULL
  r := mazer.mazer_submit_help_request_v2(' g@example.com ', ' guest ', ' BUG ', 'b1', 4, 'endless', 'IOS', true, '390x844');
  select h.ref_code into v_ref from mazer.mazer_help_requests h where h.contact_email = 'g@example.com'
     and h.category = 'bug' and h.platform = 'ios' and h.standalone and h.viewport = '390x844' and h.message = 'guest';
  if r->>'status' <> 'saved' or r->>'ref' is distinct from v_ref then raise exception 'CHECK_FAILED v2 guest %', r; end if;
  r := mazer.mazer_submit_help_request_v2('ctx@example.com', 'ctx', 'praise', null, null, null, 'tv', null, '1x1');
  select count(*) into n from mazer.mazer_help_requests h where h.contact_email = 'ctx@example.com'
     and h.category is null and h.platform is null and h.viewport is null;
  if n <> 1 then raise exception 'CHECK_FAILED v2 bad context not NULL'; end if;

  -- guest without an email: BAD_EMAIL; signed in without an email: the account email
  begin
    perform mazer.mazer_submit_help_request_v2(null, 'no email');
    raise exception 'CHECK_FAILED guest null email accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_HELP_BAD_EMAIL' then raise exception 'CHECK_FAILED guest null email message %', sqlerrm; end if;
  end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
  r := mazer.mazer_submit_help_request_v2(null, 'signed in');
  select count(*) into n from mazer.mazer_help_requests h
   where h.user_id = '00000000-0000-0000-0000-0000000000c1' and h.contact_email = 'player.c1@example.com';
  if r->>'status' <> 'saved' or n <> 1 or r::text like '%player.c1%' then raise exception 'CHECK_FAILED signed-in null email'; end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', false);
  begin
    perform mazer.mazer_submit_help_request_v2('', 'account email fails the shape');
    raise exception 'CHECK_FAILED bad account email accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'MAZER_HELP_BAD_EMAIL' then raise exception 'CHECK_FAILED bad account email message %', sqlerrm; end if;
  end;

  -- shared rate limit: 2 v1 + 1 v2 for one address, the 4th (v2) is refused
  perform set_config('request.jwt.claim.sub', '', false);
  perform mazer.mazer_submit_help_request_v1('rl@example.com', '1');
  perform mazer.mazer_submit_help_request_v1('RL@example.com', '2');
  perform mazer.mazer_submit_help_request_v2('rl@EXAMPLE.com', '3');
  r := mazer.mazer_submit_help_request_v2('rl@example.com', '4');
  if r->>'status' <> 'rate_limited' then raise exception 'CHECK_FAILED shared limit %', r; end if;

  -- claim / finish
  select h.id into v_id from mazer.mazer_help_requests h where h.contact_email = 'g@example.com';
  r := mazer.mazer_claim_help_notification_v1(v_id);
  if r->>'status' <> 'claimed' or r->'row'->>'contact_email' <> 'g@example.com' or (r->'row'->>'signed_in')::boolean
     or (select count(*) from jsonb_object_keys(r->'row')) <> 13 then
    raise exception 'CHECK_FAILED claim shape';
  end if;
  r := mazer.mazer_claim_help_notification_v1(v_id);
  if r->>'reason' is distinct from 'in_progress' then raise exception 'CHECK_FAILED second claim %', r; end if;
  perform mazer.mazer_finish_help_notification_v1(v_id, false, 'provider said: <html>');
  select count(*) into n from mazer.mazer_help_requests h where h.id = v_id and h.notify_status = 'failed' and h.notify_error = 'UNKNOWN';
  if n <> 1 then raise exception 'CHECK_FAILED finish not ok'; end if;
  r := mazer.mazer_claim_help_notification_v1(v_id);
  perform mazer.mazer_finish_help_notification_v1(v_id, true, null);
  select count(*) into n from mazer.mazer_help_requests h
   where h.id = v_id and h.notify_status = 'sent' and h.notify_attempts = 2 and h.notified_at is not null and h.notify_error is null;
  if r->>'status' <> 'claimed' or n <> 1 then raise exception 'CHECK_FAILED retry then sent'; end if;
  r := mazer.mazer_claim_help_notification_v1(v_id);
  if r->>'reason' is distinct from 'already_sent' then raise exception 'CHECK_FAILED already_sent %', r; end if;

  -- hour cap: 1 sent above + 9 more sent in the hour -> the next claim is capped and the row is untouched
  insert into mazer.mazer_help_requests (contact_email, message, notify_status, notify_attempts, notified_at, notify_claimed_at)
  select 'cap' || i || '@example.com', 'cap', 'sent', 1, now() - make_interval(mins => i), now() - make_interval(mins => i)
  from generate_series(1, 9) i;
  select h.id into v_id from mazer.mazer_help_requests h where h.contact_email = 'ctx@example.com';
  r := mazer.mazer_claim_help_notification_v1(v_id);
  select count(*) into n from mazer.mazer_help_requests h where h.id = v_id and h.notify_status = 'pending' and h.notify_attempts = 0;
  if r->>'status' <> 'capped' or (r->>'retry_after_seconds')::int not between 1 and 3600 or n <> 1 then
    raise exception 'CHECK_FAILED hour cap %', r;
  end if;

  -- end EMPTY so the rollback drops the columns and the catalog comparison is exact
  delete from mazer.mazer_help_requests;
end;
$check$;
