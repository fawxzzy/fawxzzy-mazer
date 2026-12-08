-- Owner read: ONE case and its whole thread, oldest message first. READ-ONLY, one statement, passes the read-only
-- wrapper screen. Edit the case id below (H-/F- + 6 characters), then run it like read-open-cases.sql.
-- Same handling rules as read-open-cases.sql: PII and untrusted text, scratchpad only, delete the output afterwards.
select
  c.case_no, c.kind, c.status, c.created_at, c.closed_at, c.player_hidden_at, c.contact_email,
  (c.user_id is not null) as signed_in,
  m.created_at as message_at,
  m.sender,
  m.body
from mazer.mazer_mail_cases c
join mazer.mazer_mail_messages m on m.case_id = c.id
where c.case_no = 'H-000000'
order by m.created_at, m.id;
