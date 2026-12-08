-- Owner write (template): the retention run. -Write, -ApprovedSha256 of this file, one statement. It clears guest
-- contact emails 30 days after the case was sent (open or closed) and deletes cases closed more than 180 days ago, one
-- batch of at most 500 per kind per call (the argument; 1..1000). Run read-retention-due.sql first and repeat this until
-- both due counts are 0. Suggested cadence: weekly. The returned counts are the evidence; no email or text is returned.
-- The output column is deliberately named with a write word so the read-only wrapper REFUSES this file; it only runs with -Write.
select mazer.mazer_mail_owner_scrub_v1(500) as "delete";
