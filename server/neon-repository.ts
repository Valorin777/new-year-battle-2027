import { neon } from '@neondatabase/serverless';
import type { CloudGame, CloudMedia, CloudPresence, CloudRepository, CloudSession, CommitOptions } from '../cloud/handler';

export type PostgresQuery = (text: string, parameters: unknown[]) => Promise<Record<string, unknown>[]>;
export interface PrivateObjectStorage {
  upload(path: string, blob: Blob): Promise<void>;
  signedURL(path: string): Promise<string>;
}
export interface NeonRepositoryOptions { broadcast?: (event: { revision: number }) => Promise<void> }
type CommitResult = { ok: boolean; duplicate?: boolean; code?: string };

/** SQL uses only parameter values. Connections and object credentials stay server-side. */
export function createPostgresRepository(query: PostgresQuery, objects: PrivateObjectStorage, options: NeonRepositoryOptions = {}): CloudRepository {
  const rows = async <T>(text: string, parameters: unknown[] = []): Promise<T[]> => {
    try { return await query(text, parameters) as T[]; }
    catch { throw Object.assign(new Error('Не удалось связаться с базой игры. Проверьте соединение.'), { code: 'DATABASE_UNAVAILABLE', status: 503 }); }
  };
  const rpc = async <T>(text: string, parameters: unknown[]): Promise<T> => {
    const result = (await rows<{ result: T | string }>(text, parameters))[0]?.result;
    if (result === undefined) throw new Error('База не вернула результат игрового действия.');
    return typeof result === 'string' ? JSON.parse(result) as T : result;
  };
  return {
    async load(details = false) {
      const columns = details ? '*' : 'id,state,scenario,revision,tv_client,tv_actor,tv_seen_at';
      const result = (await rows<CloudGame>('select '+columns+' from public.nyb_games where id=$1', ['live']))[0];
      if (!result) throw Object.assign(new Error('Сценарий игры ещё не загружен.'), { code: 'GAME_NOT_SEEDED', status: 503 });
      return { ...result, revision: Number(result.revision), tv_seen_at: result.tv_seen_at === null ? null : Number(result.tv_seen_at), ...(!details ? { undo: [], history: [], backups: [] } : {}), detailsLoaded: details };
    },
    async session(hash) {
      const result = (await rows<CloudSession>('select token_hash,actor,game_id,expires_at,revoked from public.nyb_sessions where token_hash=$1 limit 1', [hash]))[0];
      return result ? { ...result, expires_at: Number(result.expires_at) } : null;
    },
    async putSession(session) {
      await rows('insert into public.nyb_sessions(token_hash,actor,game_id,expires_at) values($1,$2::jsonb,$3,$4::bigint)', [session.token_hash, JSON.stringify(session.actor), 'live', session.expires_at]);
    },
    async touch(clientId, actor, preview) {
      await rows('select public.nyb_touch($1,$2,$3,$4,$5)', ['live', clientId, actor.id, actor.role, preview]);
    },
    async disconnect(clientId, actorId) {
      await rows('delete from public.nyb_presence where game_id=$1 and client_id=$2 and actor_id=$3', ['live', clientId, actorId]);
    },
    async presence() {
      const result = await rows<CloudPresence>('select client_id,actor_id,role,preview,seen_at from public.nyb_presence where game_id=$1', ['live']);
      return result.map(p => ({ ...p, seen_at: Number(p.seen_at) }));
    },
    async media(details = false) {
      const record = details ? 'record' : "record - 'peaks' as record";
      const result = await rows<CloudMedia>('select game_id,id,'+record+',source,deleted_at from public.nyb_media where game_id=$1', ['live']);
      // Keep MediaRecord structurally valid without transporting waveform arrays on heartbeats.
      return details ? result : result.map(item => ({ ...item, record: { ...item.record, peaks: [] } }));
    },
    async putMedia(media) {
      await rows('insert into public.nyb_media(game_id,id,record,source,deleted_at) values($1,$2,$3::jsonb,$4::jsonb,$5::bigint) on conflict(game_id,id) do update set record=excluded.record,source=excluded.source,deleted_at=excluded.deleted_at', ['live', media.id, JSON.stringify(media.record), JSON.stringify(media.source), media.deleted_at ?? null]);
    },
    async audit() {
      const result = await rows<{ actor_id: string; event_id: string; result: Record<string, unknown>; at: number }>('select actor_id,event_id,result,at from public.nyb_commands where game_id=$1 order by at desc limit 2000', ['live']);
      return result.map(row => ({ actorId: row.actor_id, eventId: row.event_id, at: Number(row.at), ...row.result }));
    },
    async command(actorId, eventId) {
      return (await rows('select event_id from public.nyb_commands where game_id=$1 and actor_id=$2 and event_id=$3 limit 1', ['live', actorId, eventId])).length > 0;
    },
    rate: (id, limit, window) => rpc<boolean>('select public.nyb_rate($1,$2::integer,$3::integer) as result', [id, limit, window]),
    async commit(revision: number, game: CloudGame, command: CommitOptions) {
      const parameters = ['live', revision, JSON.stringify(game.state), JSON.stringify(game.scenario), game.detailsLoaded ? JSON.stringify(game.undo) : null, game.detailsLoaded ? JSON.stringify(game.history) : null, game.detailsLoaded ? JSON.stringify(game.backups) : null, command.actorId, command.eventId ?? null, command.result === undefined ? null : JSON.stringify(command.result), command.tokenHash ?? null, command.newSession ? JSON.stringify(command.newSession) : null, command.revokeActor ?? null, command.clearTV ?? false, command.clearTVClient ?? null];
      const commitSQL = 'select public.nyb_commit($1::text,$2::bigint,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8::text,$9::text,$10::jsonb,$11::text,$12::jsonb,$13::text,$14::boolean,$15::text) as result';
      // Revoke only player sessions in the same statement as a successful first reset.
      const result = await rpc<CommitResult>(command.clearPlayers ? `
        with saved as materialized (${commitSQL}), revoked as (
          update public.nyb_sessions set revoked=true from saved
          where game_id=$1 and actor->>'teamId' is not null and not revoked
            and saved.result->>'ok'='true' and saved.result->>'duplicate' is distinct from 'true'
        ) select result from saved` : commitSQL, parameters);
      if (result.ok && !result.duplicate && game.state.revision !== revision && options.broadcast) {
        try { await options.broadcast({ revision: game.state.revision }); } catch { /* Polling remains authoritative if notification delivery fails. */ }
      }
      return result;
    },
    claim: (clientId, actorId, cueId, tokenHash) => rpc<CommitResult>('select public.nyb_claim_tv($1,$2,$3,$4,$5) as result', ['live', clientId, actorId, cueId, tokenHash]),
    upload: (path, blob) => objects.upload(path, blob),
    signedURL: path => objects.signedURL(path),
  };
}

/** Pinned driver: @neondatabase/serverless 1.2.2; HTTP RPC needs no open socket. */
export function createNeonRepository(databaseURL: string, objects: PrivateObjectStorage, options: NeonRepositoryOptions = {}): CloudRepository {
  const sql = neon(databaseURL);
  return createPostgresRepository(async (text, parameters) => await sql.query(text, parameters) as Record<string, unknown>[], objects, options);
}
