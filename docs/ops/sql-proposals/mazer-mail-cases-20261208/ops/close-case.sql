-- Owner write (template): close ONE case. status 'resolved' (any case) or 'noted' (feedback that needs no answer). Same
-- rules as reply-to-case.sql: -Write, -ApprovedSha256 of the edited file, one statement. The body is optional here
-- (null = close without a message). CLOSING CLEARS THE GUEST CONTACT EMAIL in the same statement (the table also refuses
-- a closed case that holds one); the receipt says contact_email_cleared. A player follow-up in Mail reopens the case.
-- The case is deleted 180 days after closing by scrub-retention.sql.
-- The output column is deliberately named with a write word so the read-only wrapper REFUSES this file; it only runs with -Write.
select mazer.mazer_mail_owner_reply_v1('H-000000', null, 'resolved') as "update";
