-- Additive index for an already provisioned database; no data is removed.
create index if not exists nyb_sessions_game_id_idx on public.nyb_sessions(game_id);
-- Also replace nyb_commit using its current definition in schema.sql: NULL
-- undo/history/backups mean preserve, allowing thin view/timer reads.
