/** Live PCM verification: node scripts/verify-audio.mjs [--quick] [--webkit]. */
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';
import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises';
import { resolve, basename, join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';

const quick = process.argv.includes('--quick');
const browserName = process.argv.includes('--webkit') ? 'webkit' : 'chromium';
const output = resolve('.local/audio-verification');
await mkdir(output, { recursive: true });
const cacheDirectory = await mkdtemp(resolve(output, '.vite-cache-'));
const sampleRate = 48_000, seconds = 40, frames = sampleRate * seconds;
const fixture = Buffer.alloc(44 + frames * 2);
fixture.write('RIFF', 0); fixture.writeUInt32LE(fixture.length - 8, 4); fixture.write('WAVEfmt ', 8);
fixture.writeUInt32LE(16, 16); fixture.writeUInt16LE(1, 20); fixture.writeUInt16LE(1, 22);
fixture.writeUInt32LE(sampleRate, 24); fixture.writeUInt32LE(sampleRate * 2, 28);
fixture.writeUInt16LE(2, 32); fixture.writeUInt16LE(16, 34); fixture.write('data', 36); fixture.writeUInt32LE(frames * 2, 40);
for (let index = 0; index < frames; index++) {
  const time = index / sampleRate, phase = time % .25;
  const frequency = time < 2 ? 301 : 997;
  const tone = .065 * Math.sin(time * Math.PI * 2 * frequency);
  const click = phase < .006 ? .34 * Math.exp(-phase / .0018) * Math.cos(phase * Math.PI * 2 * 4500) : 0;
  fixture.writeInt16LE(Math.round(Math.max(-1, Math.min(1, tone + click)) * 32767), 44 + index * 2);
}
const vite = await createServer({
  configFile: false, cacheDir: cacheDirectory, root: resolve('.'), server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'audio-verification-page', configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url !== '/__audio_diagnostic__') return next();
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html lang="ru"><title>Проверка аудио</title><button id="unlock">Включить звук</button><button id="play">Проиграть</button></html>');
    });
  } }],
});
await vite.listen();
const address = `http://127.0.0.1:${vite.httpServer.address().port}`;
const browser = await (browserName === 'webkit' ? webkit : chromium).launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const report = { browser: browserName, quick, at: new Date().toISOString(), measurement: 'Live master PCM through MediaStream and an independent AudioWorklet clock; hardware speakers/Bluetooth are outside this measurement.', cases: [], jsErrors: [], requests: 0 };
page.on('pageerror', error => report.jsErrors.push(error.message));
await page.route('**/__test_pcm.wav', async route => { report.requests++; await route.fulfill({ contentType: 'audio/wav', body: fixture }); });

try {
  await page.goto(address + '/__audio_diagnostic__');
  await page.evaluate(async () => {
    const { TVAudioEngine } = await import('/app/lib/audio.ts');
    const engine = new TVAudioEngine({ mediaUrl: () => location.origin + '/__test_pcm.wav', getToken: () => 'pcm-test' });
    window.audioDiagnostic = { engine };
    document.querySelector('#unlock').onclick = async () => { await engine.unlock(); window.audioDiagnostic.unlocked = true; };
  });
  await page.locator('#unlock').click();
  await page.waitForFunction(() => window.audioDiagnostic.unlocked);
  await page.evaluate(async () => {
    const diagnostic = window.audioDiagnostic, { engine } = diagnostic;
    engine.setScene('question-ready'); engine.setVolumes({ musicVolume: 1, effectsVolume: 0, ambienceVolume: 0, transitionsVolume: 0, finaleVolume: 0 });
    const inputContext = engine.context;
    const stream = inputContext.createMediaStreamDestination(); engine.limiter.connect(stream);
    const captureContext = new AudioContext({ sampleRate: inputContext.sampleRate }); await captureContext.resume();
    const source = captureContext.createMediaStreamSource(stream.stream);
    const worklet = `class Capture extends AudioWorkletProcessor {
      constructor() { super(); this.active=false; this.blocks=[]; this.port.onmessage=event=>{
        if(event.data==='start'){this.blocks=[];this.first=currentFrame;this.active=true;this.port.postMessage({type:'armed',frame:currentFrame});}
        if(event.data==='stop'){this.active=false;const length=this.blocks.reduce((n,b)=>n+b.length,0);const samples=new Float32Array(length);let offset=0;for(const b of this.blocks){samples.set(b,offset);offset+=b.length;}this.blocks=[];this.port.postMessage({type:'data',frame:this.first,samples},[samples.buffer]);}
      }; }
      process(inputs,outputs){const output=outputs[0]?.[0];if(output)output.fill(0);if(this.active){const input=inputs[0]?.[0];this.blocks.push(input?new Float32Array(input):new Float32Array(output?.length||128));}return true;}
    } registerProcessor('pcm-capture',Capture);`;
    const moduleURL = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
    await captureContext.audioWorklet.addModule(moduleURL); URL.revokeObjectURL(moduleURL);
    const recorder = new AudioWorkletNode(captureContext, 'pcm-capture'); source.connect(recorder); recorder.connect(captureContext.destination);
    diagnostic.captureContext = captureContext; diagnostic.stream = stream; diagnostic.recorder = recorder;
    diagnostic.wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    diagnostic.record = command => new Promise(resolve => { recorder.port.onmessage = event => resolve(event.data); recorder.port.postMessage(command); });
    document.querySelector('#play').onclick = async () => {
      const { cue } = diagnostic; diagnostic.commandPerformance = performance.now(); diagnostic.commandCaptureTime = captureContext.currentTime;
      diagnostic.started = await engine.play(cue, () => { diagnostic.endedPerformance = performance.now(); diagnostic.endResolve?.(); });
    };
  });
  const cases = [
    ...[.5, .75, 1, 1.5, 2].map(rate => ({ id: `rate-${rate}`, rate, duration: 1 })),
    ...(quick ? [.5, 3] : [.5, 2, 3, 4, 5, 8, 12, 18]).map(duration => ({ id: `wall-${duration}`, rate: 1, duration, save: duration === 18 })),
    { id: 'start-zero', rate: 1, duration: .5, start: 0 },
    { id: 'repeat', rate: 1, duration: 1 },
    { id: 'pause-resume', rate: 1, duration: 2, pause: true, save: true },
    { id: 'existing-stinger', rate: 1, duration: .5, stinger: true, save: true },
  ];
  for (const test of cases) {
    await page.evaluate(async test => {
      const d = window.audioDiagnostic; d.test = test; d.cue = { id: test.id, mediaId: 'original-pcm', start: test.start ?? 2.125, duration: test.duration, playbackRate: test.rate, volume: 1 };
      d.endedPerformance = null; d.pause = null;
      const preparation = performance.now(); await d.engine.prepare(d.cue); d.preparationMs = performance.now() - preparation;
      d.engine.setVolumes({ musicVolume: 1, transitionsVolume: test.stinger ? 1 : 0 });
      await d.record('start'); await d.wait(100);
      if (test.stinger) d.engine.signal('start');
      d.ended = new Promise(resolve => { d.endResolve = resolve; });
    }, test);
    await page.locator('#play').click();
    if (test.pause) {
      await page.waitForTimeout(350);
      await page.evaluate(async () => {
        const d = window.audioDiagnostic; await d.engine.pause(); const begin = performance.now(), clock = d.engine.context.currentTime;
        await d.wait(450); const beforeResume = d.engine.context.currentTime; await d.engine.resume();
        d.pause = { gapMs: performance.now() - begin, contextAdvancedSeconds: beforeResume - clock };
      });
    }
    const result = await page.evaluate(async () => {
      const d = window.audioDiagnostic;
      await Promise.race([d.ended, d.wait((d.cue.duration + 3) * 1000).then(() => { throw new Error('Audio did not finish'); })]);
      await d.wait(150); const recorded = await d.record('stop'), samples = recorded.samples, sr = d.captureContext.sampleRate;
      let first = -1, last = -1, maximum = 0;
      for (let i = 0; i < samples.length; i++) { const value = Math.abs(samples[i]); maximum = Math.max(maximum, value); if (value > .0007) { if (first < 0) first = i; last = i; } }
      const toneStart = Math.max(0, first + Math.round(.03 * sr)), toneEnd = Math.min(samples.length, toneStart + Math.round(.25 * sr));
      const power = frequency => { const omega = 2 * Math.PI * frequency / sr; let re = 0, im = 0; for (let i = toneStart; i < toneEnd; i++) { re += samples[i] * Math.cos(omega * (i-toneStart)); im += samples[i] * Math.sin(omega * (i-toneStart)); } return (re*re+im*im) / Math.max(1,(toneEnd-toneStart)**2); };
      const expected = (d.cue.start < 2 ? 301 : 997) * d.cue.playbackRate; let pitch = expected, best = -1;
      for (let f = expected - 8; f <= expected + 8; f += .2) { const p = power(f); if (p > best) { best=p; pitch=f; } }
      const clicks = []; let previous = -sr;
      for (let i = Math.max(0,first); i <= last; i++) if (Math.abs(samples[i]) > .14 && i-previous > .02*sr) { clicks.push(i); previous=i; }
      const intervals = clicks.slice(1).map((value,index) => (value-clicks[index])/sr*1000).sort((a,b)=>a-b);
      let longestSilence = 0, zeroStart = -1;
      for(let i=first;i<=last;i++){if(Math.abs(samples[i])<.0007){if(zeroStart<0)zeroStart=i;}else if(zeroStart>=0){longestSilence=Math.max(longestSilence,i-zeroStart);zeroStart=-1;}}
      const result = { id:d.test.id, rate:d.cue.playbackRate, duration:d.cue.duration, start:d.cue.start, sampleRate:sr,
        audibleMs:first<0?0:(last-first+1)/sr*1000, firstSoundAfterClickMs:first<0?null:((recorded.frame+first)/sr-d.commandCaptureTime)*1000,
        pitchHz:pitch, expectedPitchHz:expected, clickIntervalMs:intervals.length?intervals[Math.floor(intervals.length/2)]:null, expectedClickIntervalMs:250/d.cue.playbackRate,
        firstClickOffsetMs:clicks.length?(clicks[0]-first)/sr*1000:null, expectedFirstClickOffsetMs:((.25-d.cue.start%.25)%.25)/d.cue.playbackRate*1000,
        preparationMs:d.preparationMs, wallElapsedMs:d.endedPerformance-d.commandPerformance, maximum, longestSilenceMs:longestSilence/sr*1000, pause:d.pause,
        stingerBandRatio:Math.max(...[261.63,392,523.25].map(power))/Math.max(.0000001,power(expected)), sourceStarts:d.started };
      if(d.test.save){const bytes=new Uint8Array(44+samples.length*2),view=new DataView(bytes.buffer);const string=(at,text)=>[...text].forEach((c,i)=>view.setUint8(at+i,c.charCodeAt(0)));string(0,'RIFF');view.setUint32(4,bytes.length-8,true);string(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sr,true);view.setUint32(28,sr*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);string(36,'data');view.setUint32(40,samples.length*2,true);for(let i=0;i<samples.length;i++)view.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));result.wav=btoa(binary);}
      return result;
    });
    const expectedDuration = test.duration * 1000 + (result.pause?.gapMs || 0);
    result.failures = [];
    if (!result.sourceStarts || result.audibleMs === 0) result.failures.push('No rendered music');
    if (Math.abs(result.audibleMs - expectedDuration) > 65) result.failures.push('Audible duration differs from wall-clock contract');
    if (Math.abs(result.pitchHz - result.expectedPitchHz) > 3) result.failures.push('Wrong rendered playback rate');
    if (result.clickIntervalMs !== null && Math.abs(result.clickIntervalMs - result.expectedClickIntervalMs) > 8) result.failures.push('Wrong audible click tempo');
    if (!test.stinger && Math.abs(result.firstClickOffsetMs - result.expectedFirstClickOffsetMs) > 12) result.failures.push('Wrong source offset');
    if (result.firstSoundAfterClickMs > 120) result.failures.push('Prepared playback start latency exceeds 120ms');
    if (test.pause && (result.longestSilenceMs < 350 || result.pause.contextAdvancedSeconds > .01)) result.failures.push('Pause did not produce actual silence');
    if (test.stinger && result.stingerBandRatio > .005) result.failures.push('A previous stinger masks the music hint');
    if (result.wav) { result.recording = `${test.id}-${browserName}.wav`; await writeFile(resolve(output,result.recording), Buffer.from(result.wav,'base64'), { mode:0o600 }); delete result.wav; }
    report.cases.push(result); console.log(JSON.stringify(result));
  }
} catch (error) { report.error = String(error); console.error(String(error)); }
finally {
  await page.evaluate(async () => { const d=window.audioDiagnostic; if(d){ await d.engine.destroy(); d.stream?.stream.getTracks().forEach(track=>track.stop()); d.recorder?.disconnect(); await d.captureContext?.close(); } }).catch(()=>{});
  await context.close(); await browser.close(); await vite.close();
  if (process.platform === 'darwin') execFileSync('/usr/bin/trash', [cacheDirectory]);
  else {
    const trash = join(homedir(), '.local/share/Trash'); await mkdir(join(trash, 'files'), { recursive: true }); await mkdir(join(trash, 'info'), { recursive: true });
    const name = basename(cacheDirectory); await rename(cacheDirectory, join(trash, 'files', name));
    await writeFile(join(trash, 'info', name + '.trashinfo'), `[Trash Info]\nPath=${encodeURI(cacheDirectory)}\nDeletionDate=${new Date().toISOString().slice(0,19)}\n`);
  }
  report.pass = !report.error && report.jsErrors.length===0 && report.cases.every(test=>test.failures.length===0);
  await writeFile(resolve(output,`report-${browserName}${quick?'-quick':''}.json`), JSON.stringify(report,null,2), { mode:0o600 });
  console.log(JSON.stringify({pass:report.pass,browser:browserName,cases:report.cases.length,failed:report.cases.filter(test=>test.failures.length).map(test=>({id:test.id,failures:test.failures})),error:report.error}));
  if(!report.pass) process.exitCode=1;
}
