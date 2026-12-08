-- Seed run by scratch-pg.mjs pair after the clone, before the apply: auth users with emails (one fails the
-- email shape like the one live account in preimage/c_help_notify_net.json).
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'player.c1@example.com'),
  ('00000000-0000-0000-0000-0000000000c2', 'no-dot@localhost');
