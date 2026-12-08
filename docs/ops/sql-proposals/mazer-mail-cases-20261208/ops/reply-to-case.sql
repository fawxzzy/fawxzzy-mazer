-- Owner write (template): answer ONE case as the team, which marks it Replied. This is a production data write: it does
-- NOT pass the read-only wrapper and must run with sb-query.ps1 -Write -ApprovedSha256 <sha256 of the edited file>,
-- under the SQL change rules in docs/ops/MAZER-SQL-CHANGE-PROCESS.md. Edit the case id and the text below, hash the edited
-- file, then run it. One statement. The function cleans the text, stores it as a team message (max 600 characters),
-- sets status Replied and returns a receipt; the player sees it in Mail on their next inbox read. For a guest the reply
-- still has to be emailed by hand to the one-time contact address (read-open-cases.sql) before the case is closed.
-- Wrong id = the function raises MAZER_MAIL_CASE_NOT_FOUND and nothing changes.
-- The output column is deliberately named with a write word so the read-only wrapper REFUSES this file; it only runs with -Write.
select mazer.mazer_mail_owner_reply_v1('H-000000', 'Thanks for telling us. Please try updating the app and tell us if it still happens.', 'replied') as "update";
