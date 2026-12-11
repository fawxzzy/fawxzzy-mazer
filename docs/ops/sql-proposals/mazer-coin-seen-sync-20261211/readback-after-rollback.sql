-- Read-only post-rollback read-back (one statement, passes the sb-query.ps1 screen). Run it after rollback.sql
-- instead of relying on the MAZER_COINSYNC_ROLLBACK_KEPT_TABLE notice, which the wrapper may not show.
-- Expected after a rollback of empty tables: f, null, f, null, 0. Tables kept with rows: t, <rows>, t, <rows>, 0.
select
  to_regclass('mazer.mazer_coin_events') is not null as coin_table,
  case when to_regclass('mazer.mazer_coin_events') is not null then
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_coin_events', false, true, '')))[1]::text::bigint
  end as coin_rows,
  to_regclass('mazer.mazer_seen_markers') is not null as seen_table,
  case when to_regclass('mazer.mazer_seen_markers') is not null then
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_seen_markers', false, true, '')))[1]::text::bigint
  end as seen_rows,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and p.proname in ('mazer_coin_sync_v1', 'mazer_coin_state_v1', 'mazer_seen_sync_v1')) as functions;
