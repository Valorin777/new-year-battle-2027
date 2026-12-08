-- Run as the project owner. No game data or credentials are included here.
create table if not exists public.nyb_games (
  id text primary key check (id = 'live'),
  state jsonb not null,
  scenario jsonb not null,
  revision bigint not null check (revision >= 0),
  undo jsonb not null default '[]',
  history jsonb not null default '[]',
  backups jsonb not null default '[]',
  tv_client text,
  tv_actor text,
  tv_seen_at bigint,
  updated_at timestamptz not null default now(),
  check ((state->>'revision')::bigint = revision)
);
create table if not exists public.nyb_sessions (
  token_hash text primary key,
  actor jsonb not null,
  game_id text not null references public.nyb_games(id),
  expires_at bigint not null,
  revoked boolean not null default false
);
create table if not exists public.nyb_presence (
  game_id text not null references public.nyb_games(id),
  client_id text not null,
  actor_id text not null,
  role text not null,
  preview boolean not null default false,
  seen_at bigint not null,
  primary key (game_id,client_id)
);
create table if not exists public.nyb_media (
  game_id text not null references public.nyb_games(id),
  id text not null,
  record jsonb not null,
  source jsonb not null,
  deleted_at bigint,
  primary key (game_id,id)
);
create table if not exists public.nyb_commands (
  game_id text not null references public.nyb_games(id),
  actor_id text not null,
  event_id text not null,
  result jsonb not null,
  at bigint not null,
  primary key (game_id,actor_id,event_id)
);
create table if not exists public.nyb_limits (
  id text primary key,
  started_at bigint not null,
  count integer not null
);
create index if not exists nyb_sessions_game_id_idx on public.nyb_sessions(game_id);
alter table public.nyb_games enable row level security;
alter table public.nyb_sessions enable row level security;
alter table public.nyb_presence enable row level security;
alter table public.nyb_media enable row level security;
alter table public.nyb_commands enable row level security;
alter table public.nyb_limits enable row level security;
revoke all on public.nyb_games,public.nyb_sessions,public.nyb_presence,public.nyb_media,public.nyb_commands,public.nyb_limits from public,anon,authenticated;
grant all on public.nyb_games,public.nyb_sessions,public.nyb_presence,public.nyb_media,public.nyb_commands,public.nyb_limits to service_role;

drop function if exists public.nyb_commit(text,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,text,text,jsonb,text,jsonb,text,boolean);
create or replace function public.nyb_commit(
 p_game_id text,p_expected_revision bigint,p_state jsonb,p_scenario jsonb,
 p_undo jsonb,p_history jsonb,p_backups jsonb,p_actor_id text,p_event_id text,p_result jsonb,
 p_token_hash text default null,p_new_session jsonb default null,p_revoke_actor text default null,p_clear_tv boolean default false,p_clear_tv_client text default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare g public.nyb_games; old_result jsonb; ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 select * into g from public.nyb_games where id=p_game_id for update;
 if not found then return jsonb_build_object('ok',false,'code','NOT_FOUND'); end if;
 if p_token_hash is not null and not exists(select 1 from public.nyb_sessions where token_hash=p_token_hash and game_id=p_game_id and not revoked and expires_at>ms) then
  return jsonb_build_object('ok',false,'code','AUTH_REQUIRED');
 end if;
 if p_event_id is not null then
  select result into old_result from public.nyb_commands where game_id=p_game_id and actor_id=p_actor_id and event_id=p_event_id;
  if found then return jsonb_build_object('ok',true,'duplicate',true); end if;
 end if;
 if g.revision<>p_expected_revision then return jsonb_build_object('ok',false,'code','CONFLICT'); end if;
 if (p_state->>'revision')::bigint not between p_expected_revision and p_expected_revision+1 or p_state->>'id'<>p_game_id or p_state->>'mode'<>'live' then
  return jsonb_build_object('ok',false,'code','INVALID_STATE');
 end if;
 update public.nyb_games set state=p_state,scenario=p_scenario,revision=(p_state->>'revision')::bigint,
  undo=coalesce(p_undo,undo),history=coalesce(p_history,history),backups=coalesce(p_backups,backups),
  tv_client=case when p_clear_tv and (p_clear_tv_client is null or tv_client=p_clear_tv_client) then null else tv_client end,
  tv_actor=case when p_clear_tv and (p_clear_tv_client is null or tv_client=p_clear_tv_client) then null else tv_actor end,
  tv_seen_at=case when p_clear_tv and (p_clear_tv_client is null or tv_client=p_clear_tv_client) then null else tv_seen_at end,updated_at=now() where id=p_game_id;
 if p_new_session is not null then
  insert into public.nyb_sessions(token_hash,actor,game_id,expires_at) values
   (p_new_session->>'token_hash',p_new_session->'actor',p_game_id,(p_new_session->>'expires_at')::bigint);
 end if;
 if p_revoke_actor is not null then update public.nyb_sessions set revoked=true where game_id=p_game_id and actor->>'id'=p_revoke_actor; end if;
 if p_event_id is not null then insert into public.nyb_commands values(p_game_id,p_actor_id,p_event_id,coalesce(p_result,'{"ok":true}'::jsonb),ms); end if;
 if (p_state->>'revision')::bigint<>g.revision then
  perform realtime.send(jsonb_build_object('revision',(p_state->>'revision')::bigint),'state','new-year-live',false);
 end if;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.nyb_touch(p_game_id text,p_client_id text,p_actor_id text,p_role text,p_preview boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into public.nyb_presence values(p_game_id,p_client_id,p_actor_id,p_role,p_preview,ms)
 on conflict(game_id,client_id) do update set actor_id=excluded.actor_id,role=excluded.role,preview=excluded.preview,seen_at=excluded.seen_at;
 update public.nyb_games set tv_seen_at=ms where id=p_game_id and tv_client=p_client_id and tv_actor=p_actor_id and tv_seen_at>ms-8000;
 delete from public.nyb_presence where seen_at<ms-86400000;
end $$;

create or replace function public.nyb_claim_tv(p_game_id text,p_client_id text,p_actor_id text,p_cue_id text,p_token_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare g public.nyb_games; ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 select * into g from public.nyb_games where id=p_game_id for update;
 if not exists(select 1 from public.nyb_sessions where token_hash=p_token_hash and game_id=p_game_id and actor->>'id'=p_actor_id and actor->>'role'='tv' and not revoked and expires_at>ms) then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;
 if g.state->>'audioCueId' is distinct from p_cue_id then return jsonb_build_object('ok',false,'code','STALE_CUE'); end if;
 if g.state->>'phase' not in ('question-ready','playing') and not(g.state->>'phase'='reveal' and g.state->>'resolved'='true') then return jsonb_build_object('ok',false,'code','INVALID_PHASE'); end if;
 if g.tv_client is not null and g.tv_seen_at>ms-8000 and (g.tv_client<>p_client_id or g.tv_actor<>p_actor_id) then return jsonb_build_object('ok',false,'code','TV_BUSY'); end if;
 update public.nyb_games set tv_client=p_client_id,tv_actor=p_actor_id,tv_seen_at=ms where id=p_game_id;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.nyb_rate(p_id text,p_limit integer,p_window integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint; n integer;
begin
 insert into public.nyb_limits values(p_id,ms,1) on conflict(id) do update set
 count=case when nyb_limits.started_at<=ms-p_window then 1 else nyb_limits.count+1 end,
 started_at=case when nyb_limits.started_at<=ms-p_window then ms else nyb_limits.started_at end returning count into n;
 delete from public.nyb_limits where started_at<ms-86400000;
 return n<=p_limit;
end $$;

revoke execute on function public.nyb_commit(text,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,text,text,jsonb,text,jsonb,text,boolean,text) from public,anon,authenticated;
revoke execute on function public.nyb_touch(text,text,text,text,boolean) from public,anon,authenticated;
revoke execute on function public.nyb_claim_tv(text,text,text,text,text) from public,anon,authenticated;
revoke execute on function public.nyb_rate(text,integer,integer) from public,anon,authenticated;
grant execute on function public.nyb_commit(text,bigint,jsonb,jsonb,jsonb,jsonb,jsonb,text,text,jsonb,text,jsonb,text,boolean,text) to service_role;
grant execute on function public.nyb_touch(text,text,text,text,boolean) to service_role;
grant execute on function public.nyb_claim_tv(text,text,text,text,text) to service_role;
grant execute on function public.nyb_rate(text,integer,integer) to service_role;

-- Private upload bucket; no anon/authenticated Storage policies.
insert into storage.buckets(id,name,public,file_size_limit) values('nyb-media','nyb-media',false,25165824)
on conflict(id) do nothing;

-- SEED FORMAT (operator only; never put the actual values in this file):
-- nyb_games: id='live', revision=state.revision, state=<createGame(scenario,'live','live')>,
--            scenario=<validated actual Scenario>; defaults cover undo/history/backups/lease.
-- nyb_sessions: token_hash=<SHA-256 hex of random 32-byte URL-safe token>,
--               actor={id:<random UUID>,role:'admin'|'host'|'tv',name:<Russian name>},
--               game_id='live',expires_at=<epoch milliseconds>,revoked=false.
-- nyb_media: game_id='live',id=<opaque media UUID>,record=<MediaRecord with same id>,
--            source={provider:'deezer',trackId:<positive integer>}
--            OR source={storagePath:'live/<opaque filename>'}; deleted_at=null.
-- Every question.mediaId references nyb_media.id. No secret is needed in a client.
