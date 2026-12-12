-- Seed run by scratch-pg.mjs pair after the clone, before the apply.
--   A (..a1): reached level 10.  B (..b2): reached level 3.  C (..c3): no progression row (never synced a level).
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000c3');
insert into mazer.mazer_progression_states (user_id, player_level, player_completed_cycles) values
  ('00000000-0000-0000-0000-0000000000a1', 10, 9),
  ('00000000-0000-0000-0000-0000000000b2', 3, 2);
