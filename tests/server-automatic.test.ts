import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { createShowServer } from '../server/index';
import { recycle } from '../server/recycle';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { validateSnapshot } from '../shared/schema';
import type { AuthSession, CommandEnvelope, CommandResult, GameCommand, GameState, GameView } from '../shared/model';

it('checks automatic answers over real HTTP and sockets with stale revisions, retries and private pending receipts', async () => {
  const scenario = structuredClone(rehearsalScenario);
  Object.assign(scenario.settings, { answerMode: 'automatic', autopilot: false, golden: false });
  scenario.rounds = [{ ...scenario.rounds[0]!, questions: [{ ...scenario.rounds[0]!.questions[0]!, id: 'http-figure', kind: 'film', image: 'assets/figures/figure-01.webp', answer: 'HTTP_PRIVATE_FILM', alternatives: [], mediaId: null, durations: [3, 5] }] }];
  const dataDir = resolve('.verification', 'server-automatic-' + randomUUID());
  const show = createShowServer({ dataDir, quiet: true, port: 0, scenario, tickMs: 100000, adminPassword: 'automatic-test-admin', hostPassword: 'automatic-test-host', tvPassword: 'automatic-test-tv', joinCode: 'AUTO2027' });
  const sockets: Socket[] = [];
  try {
    const { url } = await show.start(0, '127.0.0.1');
    async function api<T = any>(method: string, route: string, session?: AuthSession, body?: unknown) {
      const response = await fetch(url + route, { method, headers: { Connection: 'close', ...(session ? { Authorization: 'Bearer ' + session.token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, data: await response.json() as T };
    }
    const admin = (await api<AuthSession>('POST', '/api/login', undefined, { role: 'admin', password: 'automatic-test-admin' })).data;
    const captains = await Promise.all(['polar', 'citrus', 'midnight'].map(async teamId => (await api<AuthSession>('POST', '/api/join', undefined, { code: 'AUTO2027', name: teamId, teamId })).data));
    const spectator = (await api<AuthSession>('POST', '/api/join', undefined, { code: 'AUTO2027', name: 'Зритель', teamId: 'polar', captain: false })).data;
    const host = (await api<AuthSession>('POST', '/api/login', undefined, { role: 'host', password: 'automatic-test-host' })).data;
    const beforeMaterials = structuredClone(show.games.get(admin.gameId));
    expect((await api('GET', '/api/tour/scenario')).status).toBe(401);
    expect((await api('GET', '/api/tour/scenario', captains[0])).status).toBe(403);
    expect((await api('GET', '/api/tour/scenario', spectator)).status).toBe(403);
    expect((await api('GET', '/api/tour/scenario', admin)).data).toEqual(scenario);
    expect((await api('GET', '/api/tour/scenario', host)).data).toEqual(scenario);
    expect(show.games.get(admin.gameId)).toEqual(beforeMaterials);
    async function socket(session: AuthSession) {
      const client = io(url, { autoConnect: false, auth: { token: session.token }, transports: ['websocket'], reconnection: false }); sockets.push(client);
      await new Promise<void>((ready, reject) => { client.once('view', () => ready()); client.once('connect_error', reject); client.connect(); });
      return client;
    }
    const clients = await Promise.all(captains.map(socket));
    async function command(session: AuthSession, command: GameCommand, options: { socket?: Socket; id?: string; expectedRevision?: number } = {}) {
      const packet: CommandEnvelope = { id: options.id || randomUUID(), command, ...(options.expectedRevision === undefined ? {} : { expectedRevision: options.expectedRevision }) };
      return options.socket ? await options.socket.timeout(2000).emitWithAck('command', packet) as CommandResult : (await api<CommandResult>('POST', '/api/command', session, packet)).data;
    }
    const view = async (session = admin) => (await api<GameView>('GET', '/api/view', session)).data;
    expect((await command(admin, { type: 'skipIntro' })).ok).toBe(true);
    for (const teamId of ['polar', 'citrus', 'midnight']) expect((await command(admin, { type: 'ready', teamId })).ok).toBe(true);
    expect((await command(admin, { type: 'start', enabled: false })).ok).toBe(true);
    for (let i = 0; i < 3; i++) expect((await command(admin, { type: 'next' })).ok).toBe(true);
    expect((await view()).question?.mediaReady).toBe(true);
    expect((await command(admin, { type: 'play' })).ok).toBe(true);
    const revision = (await view()).revision;
    expect((await command(spectator, { type: 'reaction', reaction: 'applause' })).ok).toBe(true);
    const correct: GameCommand = { type: 'submitAnswer', questionId: 'http-figure', hintIndex: 0, text: 'HTTP_PRIVATE_FILM' };
    const first = await command(captains[0], correct, { expectedRevision: revision });
    expect(first.ok).toBe(true); expect(first.view?.answerStatus?.ownAnswer?.correct).toBe(true);
    const pending = await view(captains[1]);
    for (const secret of ['HTTP_PRIVATE_FILM', 'answerSubmissions', 'automaticScores', 'answerOpenedAt']) expect(JSON.stringify(pending)).not.toContain(secret);
    expect(pending.answerStatus?.results).toBeUndefined(); expect(pending.teams.every(team => team.score === 0)).toBe(true);
    expect((await command(spectator, correct)).code).toBe('CAPTAIN_REQUIRED');
    expect((await command(captains[1], { ...correct, teamId: 'midnight' })).code).toBe('FORBIDDEN');
    expect((await command(captains[1], { ...correct, questionId: 'old-question' })).code).toBe('STALE_QUESTION');
    expect((await command(captains[1], { ...correct, hintIndex: 1 })).code).toBe('STALE_HINT');
    const invalid = await api<CommandResult>('POST', '/api/command', captains[1], { id: randomUUID(), command: { type: 'submitAnswer', text: 'film' } });
    expect(invalid.data.code).toBe('INVALID_INPUT');
    const raced = await Promise.all([
      command(captains[1], { ...correct, text: 'HTTP_PRIVATE_WRONG_GUESS' }, { expectedRevision: revision }),
      command(captains[2], correct, { socket: clients[2], expectedRevision: revision }),
    ]);
    expect(raced.every(result => result.ok)).toBe(true);
    const nextClue = await view(); expect(nextClue.phase).toBe('question-ready'); expect(nextClue.hintIndex).toBe(1);
    const snapshot = await api('GET', '/api/admin/snapshot', admin);
    expect(snapshot.data.exportedAt).toBeGreaterThan(0);
    expect(validateSnapshot(snapshot.data).state.answerSubmissions).toHaveLength(3);
    const backup = (await api('POST', '/api/admin/backup', admin, {})).data;
    expect(show.store.restore(admin.gameId, backup.id)?.at).toBe(backup.at);
    expect((await api('GET', '/api/admin/snapshot', captains[1])).status).toBe(403);
    expect((await command(admin, { type: 'play' })).ok).toBe(true);
    expect((await command(captains[1], correct, { socket: clients[1], expectedRevision: revision })).code).toBe('STALE_HINT');
    const id = randomUUID(); const last = { ...correct, hintIndex: 1 };
    const duplicates = await Promise.all([
      command(captains[1], last, { socket: clients[1], id, expectedRevision: revision }),
      command(captains[1], last, { id, expectedRevision: revision }),
    ]);
    expect(duplicates.every(result => result.ok)).toBe(true); expect(duplicates.filter(result => result.duplicate)).toHaveLength(1);
    const complete = await view(); expect(complete.phase).toBe('reveal'); expect(complete.resolved).toBe(true);
    expect(complete.teams.map(team => team.score)).toEqual([5, 2, 4]);
    expect(complete.teams.map(team => team.correctAnswers)).toEqual([1, 1, 1]);
    expect(complete.answerStatus?.results?.map(result => result.teamId)).toEqual(['polar', 'midnight', 'citrus']);
    expect(complete.answerStatus?.results?.every(result => result.correct && result.elapsedMs >= 0)).toBe(true);
    const finalSnapshot = validateSnapshot((await api('GET', '/api/admin/snapshot', admin)).data);
    expect(finalSnapshot.state.answerSubmissions).toHaveLength(4); expect(finalSnapshot.state.automaticScores?.['http-figure']).toHaveLength(3);

    const age = 600000;
    function ageRecord(state: GameState) {
      if (state.answerOpenedAt != null) state.answerOpenedAt -= age;
      if (state.answerPausedAt != null) state.answerPausedAt -= age;
      for (const receipt of state.answerSubmissions ?? []) receipt.receivedAt -= age;
    }
    async function resumeRestoredQuestion() {
      expect((await view()).phase).toBe('technical-pause');
      expect((await command(admin, { type: 'resume', enabled: false })).ok).toBe(true);
      expect((await command(admin, { type: 'play' })).ok).toBe(true);
      const answer = await command(captains[1], { ...correct, hintIndex: 1 });
      expect(answer.ok).toBe(true); expect(answer.view?.answerStatus?.ownAnswer?.elapsedMs).toBeLessThan(1000);
      expect((await view()).teams.map(team => team.score)).toEqual([5, 2, 4]);
    }
    const oldSnapshot = structuredClone(snapshot.data); oldSnapshot.exportedAt -= age; ageRecord(oldSnapshot.state);
    expect((await api('POST', '/api/admin/snapshot', admin, { snapshot: oldSnapshot })).status).toBe(200);
    await resumeRestoredQuestion();
    const row = show.store.db.prepare('SELECT state,at FROM backups WHERE id=? AND gameId=?').get(backup.id, admin.gameId) as { state: string; at: number };
    const oldBackup = JSON.parse(row.state) as GameState; ageRecord(oldBackup);
    show.store.db.prepare('UPDATE backups SET state=?,at=? WHERE id=? AND gameId=?').run(JSON.stringify(oldBackup), row.at - age, backup.id, admin.gameId);
    expect((await api('POST', '/api/admin/restore', admin, { id: backup.id })).status).toBe(200);
    await resumeRestoredQuestion();
  } finally {
    sockets.forEach(client => client.disconnect()); show.server.closeIdleConnections(); await show.close(); recycle(dataDir, resolve('.verification'));
  }
});
