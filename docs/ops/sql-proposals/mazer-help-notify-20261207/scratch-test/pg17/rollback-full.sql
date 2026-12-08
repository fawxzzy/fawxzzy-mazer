-- PG17 scratch only: the FULL rollback for the scratch-pg.mjs pair round trip (`pair --rollback <this file>`).
-- Runs the two real files in order, verbatim: rollback.sql (removes the notify machinery, keeps v2 for cached
-- clients) and then rollback-v2-cleanup.sql (the later step after the cache horizon; with the pair's emptied
-- table it drops v2, the columns and the generator). The pair then compares the catalog with the preimage.
-- In production the two files are separate runs days apart (README, Rollback); never run this file there.
\ir ../../rollback.sql
\ir ../../rollback-v2-cleanup.sql
