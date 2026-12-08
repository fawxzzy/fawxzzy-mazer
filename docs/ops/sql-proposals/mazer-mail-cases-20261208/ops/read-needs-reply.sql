-- Owner read: Mail cases waiting for a team reply (status Received: nothing from the team since the player's newest
-- message, which includes a player follow-up that reopened a closed case), longest wait first. READ-ONLY, one statement,
-- passes the read-only wrapper screen. Counts and ids only: NO email, NO message text, NO username.
--   powershell -NoProfile -File <skills>\atlas-supabase\sb-query.ps1 -SqlFile <this file> -OutFile <scratch>\mail-needs-reply.json
-- This is the interim owner alert for cases until a case-aware email alert exists (README, "Owner alert"): run it from the
-- existing daily check. Open the case itself with read-case-thread.sql.
select
  c.case_no,
  c.kind,
  c.status,
  (c.user_id is not null) as signed_in,
  w.waiting_since,
  extract(epoch from (now() - w.waiting_since))::integer as waiting_seconds,
  count(*) over () as needs_reply_total
from mazer.mazer_mail_cases c
cross join lateral (
  select max(m.created_at) as waiting_since
  from mazer.mazer_mail_messages m
  where m.case_id = c.id and m.sender = 'player'
) w
where c.status = 'received'
order by w.waiting_since
limit 50;
