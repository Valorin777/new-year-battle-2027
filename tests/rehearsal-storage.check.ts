// Run with: npx tsx tests/rehearsal-storage.check.ts
// Real IndexedDB and BroadcastChannel checks, isolated from the user's browser.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'storage-check-page', configureServer(server) { server.middlewares.use('/__storage-check', (_req, res) => { res.setHeader('Content-Type','text/html'); res.end('<!doctype html><title>Storage check</title>'); }); } }] });
await vite.listen(); const address = vite.httpServer!.address(); assert(address && typeof address !== 'string');
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext(); const page = await context.newPage(); await page.addInitScript('window.__name = (fn) => fn'); await page.goto(`http://127.0.0.1:${address.port}/__storage-check`);
  const result = await page.evaluate(async () => {
    const moduleUrl = '/app/lib/rehearsal.ts'; const { LocalShowClient } = await import(moduleUrl) as typeof import('../app/lib/rehearsal');
    const zipUrl = '/node_modules/.vite/deps/jszip.js'; const { default: JSZip } = await import(zipUrl) as { default: typeof import('jszip') };
    let checks = 0; const check = (condition: unknown, text: string) => { checks++; if (!condition) throw new Error(text); };
    const a = await LocalShowClient.create(); const b = await LocalShowClient.create();
    const post = <T>(client: typeof a, path: string, value: unknown) => client.request<T>(path, { method: 'POST', body: JSON.stringify(value) });
    const must = async (command: Parameters<typeof a.command>[0]) => { const r = await a.command(command); check(r.ok, r.error || command.type); };
    const rejected = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };
    const snapshot = () => a.request<{ schemaVersion: 1; state: import('../shared/model').GameState; scenario: import('../shared/model').Scenario }>('/api/admin/snapshot');
    await Promise.all([a.command({ type: 'adjustScore', teamId: 'polar', delta: 7 }), b.command({ type: 'adjustScore', teamId: 'polar', delta: 11 })]);
    const c = await LocalShowClient.create(); check(c.getView().teams[0].score === 18, 'Concurrent IndexedDB mutations lost a score'); c.disconnect();
    const copy = await post<{ id: string }>(a, '/api/admin/backup', {}); await must({ type: 'adjustScore', teamId: 'polar', delta: 3 });
    await post(a, '/api/admin/revoke', { memberId: 'virtual-polar' }); await post(a, '/api/admin/restore', copy);
    check(a.getView().phase === 'technical-pause' && a.getView().teams[0].score === 18, 'Backup restoration failed');
    check(a.getView().teams[0].captainId === null && a.getView().teams[0].ready === false, 'Backup restored revoked authority');
    check(!(await a.command({ type: 'undo' })).ok, 'Undo crossed a backup restoration');
    const original = await snapshot(); const changed = structuredClone(original); changed.state.phase = 'paused'; changed.state.resumePhase = 'answering'; changed.state.capturedTeamId = 'citrus'; changed.state.deadline = 5000; changed.state.settings.answerSeconds = 12;
    await post(a, '/api/admin/snapshot', { snapshot: changed }); await must({ type: 'resume' });
    check(a.getView().phase === 'answering' && a.getView().deadline! > Date.now() + 10_000, 'Snapshot lost the answer countdown');
    const settings = await a.request<import('../shared/model').Scenario>('/api/admin/export'); check(settings.settings.answerSeconds === 12, 'State settings were not exported');
    await must({ type: 'pause' }); const revision = a.getView().revision;
    check(await rejected(() => post(a, '/api/admin/snapshot', { snapshot: original, expectedRevision: revision - 1 })), 'Stale snapshot overwrote newer data');
    check(await rejected(() => a.request('/api/admin/scenario', { method: 'PUT', body: JSON.stringify({ scenario: settings, expectedRevision: revision - 1 }) })), 'Stale scenario overwrote newer data');
    const wav = new Uint8Array(64); wav.set(new TextEncoder().encode('RIFF'),0); wav.set(new TextEncoder().encode('WAVE'),8); const upload = new FormData(); upload.set('file', new File([wav], 'Оригинальный тест.wav', { type:'audio/wav' }));
    const media = await a.request<import('../shared/model').MediaRecord>('/api/admin/media', { method:'POST', body:upload });
    await a.request('/api/admin/media/'+media.id, { method:'PATCH', body:JSON.stringify({ duration:60, peaks:Array(16).fill(.2), valid:true }) });
    check(await rejected(() => a.request('/api/admin/media/'+media.id, { method:'PATCH', body:JSON.stringify({ id:'forged', duration:60, peaks:Array(16).fill(.2), valid:true }) })), 'Metadata changed the media identity');
    const packScenario = await a.request<import('../shared/model').Scenario>('/api/admin/scenario'); packScenario.rounds[0].questions[0].mediaId = media.id;
    await a.request('/api/admin/scenario', { method:'PUT', body:JSON.stringify({ scenario:packScenario }) }); const source = await snapshot();
    const blob = await a.request<Blob>('/api/admin/package'); const packageBody = new FormData(); packageBody.set('file', new File([blob], 'show.zip'));
    const imported = await a.request<{ scenario: import('../shared/model').Scenario }>('/api/admin/package', { method:'POST', body:packageBody }); const mapped = imported.scenario.rounds[0].questions[0].mediaId!;
    check(mapped !== media.id, 'ZIP overwrote an existing media ID'); check(a.getView().teams[0].score === 18, 'ZIP reset the current scores');
    await post(a, '/api/admin/snapshot', { snapshot:source }); const after = await snapshot(); check(after.scenario.rounds[0].questions[0].mediaId === mapped, 'Snapshot did not resolve ZIP media aliases'); check(await (await fetch(a.mediaUrl(mapped))).arrayBuffer().then(x=>x.byteLength) === 64, 'Mapped media lost its bytes');
    const beforeCount = (await a.request<unknown[]>('/api/admin/media')).length;
    const invalid = new JSZip(); invalid.file('manifest.json', JSON.stringify({ scenario:packScenario, media:[{...media,id:'bad'}] })); invalid.file('media/bad','not media'); const invalidForm = new FormData(); invalidForm.set('file',new File([await invalid.generateAsync({type:'blob'})],'bad.zip'));
    check(await rejected(() => a.request('/api/admin/package', { method:'POST', body:invalidForm })), 'ZIP accepted an invalid media signature');
    check((await a.request<unknown[]>('/api/admin/media')).length === beforeCount, 'Rejected ZIP left partial media');
    await a.request('/api/admin/media/'+mapped, { method:'DELETE' }); check((await a.request<unknown[]>('/api/admin/media-trash')).length === 1, 'Deleted media was not recoverable');
    await a.request('/api/admin/media/'+mapped+'/restore',{method:'POST'}); check((await a.request<unknown[]>('/api/admin/media-trash')).length === 0, 'Media recovery failed');
    const raw = await new Promise<IDBDatabase>((resolve,reject) => { const r=indexedDB.open('polar-signal-rehearsal-v1',1); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
    const legacyId='legacy-recovery'; await new Promise<void>((resolve,reject)=>{ const tx=raw.transaction('data','readwrite'); tx.objectStore('data').put({record:{...media,id:legacyId},blob:new Blob([wav])},'trash-media-'+legacyId); tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); }); raw.close();
    const migrated=await LocalShowClient.create(); check((await migrated.request<unknown[]>('/api/admin/media-trash')).length===1,'Legacy recovery was not migrated'); check((await(await fetch(migrated.mediaUrl(legacyId))).arrayBuffer()).byteLength===64,'Legacy recovery lost its Blob'); migrated.disconnect();
    for (let i=0;i<55;i++) await post(a,'/api/admin/backup',{}); check((await a.request<unknown[]>('/api/admin/backups')).length === 50, 'Backups grew without a bound');
    await post(a, '/api/rehearsal/simulate', {action:'reset'}); check(!(await a.command({type:'undo'})).ok, 'Reset retained incompatible undo states');
    await post(a, '/api/rehearsal/simulate', {action:'full'}); check(a.getView().phase === 'results', 'Full local simulation failed'); const historyCount = (await a.request<unknown[]>('/api/admin/history')).length; await must({type:'adjustScore',teamId:'polar',delta:1}); check((await a.request<unknown[]>('/api/admin/history')).length === historyCount, 'A result correction duplicated history');
    const finalRevision = a.getView().revision; a.disconnect(); b.disconnect(); const reopened = await LocalShowClient.create(); check(reopened.getView().revision === finalRevision && reopened.getView().phase === 'results', 'Reopening lost persisted state'); reopened.disconnect();
    return { checks, mediaFiles: beforeCount, backups: 50, historyCount, phase:'results' };
  });
  console.log(JSON.stringify(result)); await context.close();
} finally { await browser.close(); await vite.close(); }
