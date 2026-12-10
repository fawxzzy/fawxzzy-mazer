-- Owner read, ONE time, only when a signed-in player's case truly cannot be answered inside Mail: the account email for
-- one user id, looked up outside the case row (the case row never holds it). READ-ONLY, one statement, passes the
-- read-only wrapper screen. Edit the uuid below (user id of the case: take it from read-open-cases.sql's signed_in row
-- via the player's profile, never from a message body), run it, use the address once, delete the output file, and do not
-- copy the address into a case, a board event, a commit or any chat. Kids may be playing: prefer Mail; this is the last resort.
select u.id, u.email, u.created_at
from auth.users u
where u.id = '00000000-0000-0000-0000-000000000000'::uuid;
