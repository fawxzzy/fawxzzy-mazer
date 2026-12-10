-- Owner read: what the retention run (scrub-retention.sql) would act on right now. READ-ONLY, one statement, passes the
-- read-only wrapper screen. Counts only. Run it before the scrub and again after: both due counts should reach 0.
--   contacts_due : guest contact emails older than 30 days that are still stored
--   closed_due   : cases closed more than 180 days ago (their messages go with them)
--   emails_on_closed_cases : must always be 0 (closing clears the email; a nonzero value is a bug, tell Zac)
select
  count(*) filter (where c.contact_email is not null and c.created_at < now() - interval '30 days') as contacts_due,
  count(*) filter (where c.closed_at is not null and c.closed_at < now() - interval '180 days') as closed_due,
  count(*) filter (where c.closed_at is not null and c.contact_email is not null) as emails_on_closed_cases,
  count(*) filter (where c.contact_email is not null) as emails_stored_total,
  count(*) as cases_total
from mazer.mazer_mail_cases c;
