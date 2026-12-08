import type { AudioCue, Phase, ShowClient, ShowSettings } from '../../shared/model';

export type SoundEvent = 'start' | 'join' | 'open' | 'buzz' | 'correct' | 'wrong' | 'score' | 'ability' | 'round' | 'golden' | 'countdown' | 'winner';
type Channel = 'music' | 'effects' | 'ambience' | 'transitions' | 'finale';
interface AudioSegment { buffer: AudioBuffer; offset: number; sourceDuration: number; bytes: number }
const volumeKey: Record<Channel, keyof ShowSettings> = { music: 'musicVolume', effects: 'effectsVolume', ambience: 'ambienceVolume', transitions: 'transitionsVolume', finale: 'finaleVolume' };
const notes: Record<SoundEvent, number[]> = {
  start: [261.63, 392, 523.25], join: [523.25, 659.25], open: [659.25], buzz: [392, 783.99],
  correct: [523.25, 659.25, 783.99], wrong: [311.13, 261.63], score: [783.99], ability: [392, 587.33, 783.99],
  round: [261.63, 392, 587.33], golden: [523.25, 659.25, 783.99, 1046.5], countdown: [523.25], winner: [261.63, 392, 523.25, 659.25, 783.99],
};

/** A bounded TV-only audio owner. Pause invalidates pending playback before it can create a source. */
export class TVAudioEngine {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private channels = new Map<Channel, GainNode>();
  private source: AudioBufferSourceNode | null = null;
  private sourceGain: GainNode | null = null;
  private buffers = new Map<string, AudioSegment>();
  private inFlight = new Map<string, Promise<AudioSegment>>();
  private decodeQueue: Promise<void> = Promise.resolve();
  private requests = new Set<AbortController>();
  private effects = new Map<AudioScheduledSourceNode, GainNode>();
  private ambientNodes: OscillatorNode[] = [];
  private ambientEnvelope: GainNode | null = null;
  private activeCue: string | null = null;
  private sequence = 0;
  private loadedBytes = 0;
  private destroyed = false;
  private paused = false;
  private phase: Phase = 'intro';
  private onEnded: (() => void) | null = null;
  private settings: Pick<ShowSettings, 'musicVolume' | 'effectsVolume' | 'ambienceVolume' | 'transitionsVolume' | 'finaleVolume'> = { musicVolume: .8, effectsVolume: .45, ambienceVolume: .2, transitionsVolume: .55, finaleVolume: .65 };
  private readonly maxBufferBytes = 96 * 1024 * 1024;
  private readonly maxBuffers = 4;
  constructor(private client: ShowClient) {}
  get activated() { return this.context !== null && this.context.state !== 'closed'; }
  get running() { return this.source !== null && this.context?.state === 'running'; }
  get cueId() { return this.activeCue; }
  async unlock() {
    if (this.destroyed) throw new Error('Аудиодвижок уже закрыт. Откройте экран заново.');
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.analyser = this.context.createAnalyser(); this.analyser.fftSize = 256; this.analyser.smoothingTimeConstant = .76;
      this.limiter = this.context.createDynamicsCompressor(); this.limiter.threshold.value = -6; this.limiter.knee.value = 12; this.limiter.ratio.value = 8; this.limiter.attack.value = .003; this.limiter.release.value = .12; this.limiter.connect(this.context.destination);
      for (const name of Object.keys(volumeKey) as Channel[]) {
        const gain = this.context.createGain();
        gain.gain.value = this.settings[volumeKey[name] as keyof typeof this.settings];
        gain.connect(name === 'music' ? this.analyser : this.limiter);
        this.channels.set(name, gain);
      }
      this.analyser.connect(this.limiter);
      this.ambientEnvelope = this.context.createGain(); this.ambientEnvelope.gain.value = 0;
      this.ambientEnvelope.connect(this.channels.get('ambience')!);
      for (const [frequency, level] of [[130.81, .025], [196, .018], [261.63, .009]]) {
        const oscillator = this.context.createOscillator(); const gain = this.context.createGain();
        oscillator.type = 'sine'; oscillator.frequency.value = frequency; gain.gain.value = level;
        oscillator.connect(gain); gain.connect(this.ambientEnvelope); oscillator.start();
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
        this.ambientNodes.push(oscillator);
      }
    }
    this.paused = false; await this.context.resume();
    const silent = this.context.createBufferSource(); silent.buffer = this.context.createBuffer(1, 1, this.context.sampleRate);
    silent.connect(this.context.destination); silent.onended = () => silent.disconnect(); silent.start();
    this.updateAmbience();
  }
  setVolumes(music: number | Partial<ShowSettings>, effects?: number) {
    if (typeof music === 'number') { this.settings.musicVolume = music; if (effects !== undefined) this.settings.effectsVolume = effects; }
    else for (const key of Object.values(volumeKey) as (keyof typeof this.settings)[]) if (typeof music[key] === 'number') this.settings[key] = music[key]!;
    const now = this.context?.currentTime ?? 0;
    for (const [name, gain] of this.channels) gain.gain.setTargetAtTime(Math.max(0, Math.min(1, this.settings[volumeKey[name] as keyof typeof this.settings])), now, .03);
  }
  setScene(phase: Phase) { this.phase = phase; this.updateAmbience(); }
  private updateAmbience() {
    if (!this.context || !this.ambientEnvelope) return;
    const allowed = ['intro', 'lobby', 'break', 'round-results', 'results'].includes(this.phase);
    this.ambientEnvelope.gain.setTargetAtTime(!this.paused && allowed && !this.source ? 1 : 0, this.context.currentTime, .35);
  }
  private validate(cue: AudioCue, sourceDuration: number) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.duration) || !Number.isFinite(cue.playbackRate) || cue.start < 0 || cue.start >= sourceDuration || cue.duration <= 0 || cue.playbackRate <= 0 || cue.start + cue.duration * cue.playbackRate > sourceDuration + .02) throw new Error('Выбранный фрагмент выходит за границы записи. Исправьте старт в аудиоредакторе.');
  }
  private async buffer(cue: AudioCue): Promise<AudioSegment> {
    if (!this.context || this.destroyed) throw new Error('Сначала включите звук на телевизоре.');
    // One cached window serves all five hints and the answer reveal.
    const windowSeconds = Math.max(18, cue.duration) * cue.playbackRate;
    const key = JSON.stringify([cue.mediaId, cue.testFrequency, cue.start, windowSeconds]);
    const cached = this.buffers.get(key);
    if (cached) { this.validate(cue, cached.sourceDuration); this.buffers.delete(key); this.buffers.set(key, cached); return cached; }
    const pending = this.inFlight.get(key); if (pending) return pending;
    const context = this.context;
    const preceding = this.decodeQueue; let release!: () => void;
    this.decodeQueue = new Promise<void>(resolve => { release = resolve; });
    const request = (async () => {
      await preceding;
      try {
        if (this.destroyed || context.state === 'closed') throw new Error('Аудиодвижок закрыт.');
        let buffer: AudioBuffer; let offset: number; let sourceDuration: number;
        if (cue.testFrequency) {
          sourceDuration = Math.max(20, cue.start + windowSeconds + 1); this.validate(cue, sourceDuration);
          offset = Math.floor(cue.start * context.sampleRate) / context.sampleRate;
          buffer = context.createBuffer(1, Math.ceil(context.sampleRate * windowSeconds) + 2, context.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < data.length; i++) {
            const time = offset + i / context.sampleRate; const pulse = .38 + .62 * Math.pow(Math.sin(time * Math.PI * 2), 2);
            data[i] = Math.sin(time * 2 * Math.PI * cue.testFrequency) * .16 * pulse + Math.sin(time * 2 * Math.PI * cue.testFrequency * 1.5) * .035;
          }
        } else {
          if (!cue.mediaId) throw new Error('У задания нет аудиофайла.');
          const controller = new AbortController(); this.requests.add(controller);
          try {
            const response = await fetch(this.client.mediaUrl(cue.mediaId), { headers: this.client.getToken() ? { Authorization: `Bearer ${this.client.getToken()}` } : {}, signal: controller.signal });
            if (!response.ok) throw new Error(response.status === 401 ? 'Доступ к звуку истёк. Подключите телевизор заново.' : 'Аудиофайл не загрузился. Ведущий может заменить его или пропустить задание.');
            const encoded = await response.arrayBuffer();
            if (encoded.byteLength > 96 * 1024 * 1024) throw new Error('Аудиофайл слишком большой. Загрузите более короткую запись.');
            let decoded: AudioBuffer;
            try { decoded = await context.decodeAudioData(encoded); }
            catch { throw new Error('Браузер не смог прочитать аудиофайл. Замените его в медиатеке.'); }
            sourceDuration = decoded.duration; this.validate(cue, sourceDuration);
            const first = Math.floor(cue.start * decoded.sampleRate);
            const last = Math.min(decoded.length, Math.ceil((cue.start + windowSeconds) * decoded.sampleRate) + 2);
            const bytes = (last - first) * decoded.numberOfChannels * 4;
            if (bytes > this.maxBufferBytes) throw new Error('Выбранный фрагмент слишком большой для телевизионного буфера. Сократите его длительность в аудиоредакторе.');
            offset = first / decoded.sampleRate;
            buffer = context.createBuffer(decoded.numberOfChannels, last - first, decoded.sampleRate);
            for (let channel = 0; channel < decoded.numberOfChannels; channel++) buffer.copyToChannel(decoded.getChannelData(channel).subarray(first, last), channel);
            // No reference to the complete decoded track escapes this block.
          } finally { this.requests.delete(controller); }
        }
        if (this.destroyed || this.context !== context) throw new Error('Аудиодвижок закрыт.');
        const bytes = buffer.length * buffer.numberOfChannels * 4;
        while (this.buffers.size && (this.buffers.size >= this.maxBuffers || this.loadedBytes + bytes > this.maxBufferBytes)) {
          const first = this.buffers.keys().next().value as string; const old = this.buffers.get(first)!;
          this.loadedBytes -= old.bytes; this.buffers.delete(first);
        }
        const segment = { buffer, offset, sourceDuration, bytes };
        this.buffers.set(key, segment); this.loadedBytes += bytes; return segment;
      } finally { release(); }
    })();
    this.inFlight.set(key, request); try { return await request; } finally { this.inFlight.delete(key); }
  }
  async prepare(cue: AudioCue) { const segment = await this.buffer(cue); this.validate(cue, segment.sourceDuration); }
  private stopEffects() {
    for (const [node, envelope] of this.effects) { node.onended = null; try { node.stop(); } catch {} node.disconnect(); envelope.disconnect(); }
    this.effects.clear();
  }
  async play(cue: AudioCue, onEnded: () => void) {
    if (this.paused || this.destroyed) return false;
    const generation = ++this.sequence; const segment = await this.buffer(cue);
    if (!this.context || generation !== this.sequence || this.paused || this.destroyed) return false;
    this.stop(false); await this.context.resume();
    if (generation !== this.sequence || this.paused || this.destroyed) { if (this.paused) await this.context.suspend(); return false; }
    this.validate(cue, segment.sourceDuration);
    this.stopEffects();
    const source = this.context.createBufferSource(); const trim = this.context.createGain();
    source.buffer = segment.buffer; source.playbackRate.value = cue.playbackRate; trim.gain.value = Math.max(0, Math.min(2, cue.volume));
    source.connect(trim); trim.connect(this.channels.get('music')!);
    this.source = source; this.sourceGain = trim; this.activeCue = cue.id; this.onEnded = onEnded; this.updateAmbience();
    source.onended = () => { source.disconnect(); trim.disconnect(); if (this.source !== source) return; this.source = null; this.sourceGain = null; this.activeCue = null; const notify = this.onEnded; this.onEnded = null; this.updateAmbience(); notify?.(); };
    const now = this.context.currentTime; source.start(now, cue.start - segment.offset, cue.duration * cue.playbackRate); source.stop(now + cue.duration);
    return true;
  }
  stop(invalidate = true) {
    if (invalidate) this.sequence++;
    const source = this.source; const gain = this.sourceGain;
    this.source = null; this.sourceGain = null; this.activeCue = null; this.onEnded = null;
    if (source) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); }
    gain?.disconnect(); this.updateAmbience();
  }
  async pause() { this.paused = true; this.sequence++; this.updateAmbience(); if (this.context?.state === 'running') await this.context.suspend(); }
  async resume() { this.paused = false; const context = this.context; if (context?.state === 'suspended') await context.resume(); if (this.paused && context?.state === 'running') await context.suspend(); this.updateAmbience(); }
  spectrum(target: Uint8Array<ArrayBuffer>) { if (!this.analyser || !this.running) { target.fill(0); return; } this.analyser.getByteFrequencyData(target); }
  signal(event: SoundEvent, volume = 1) {
    if (!this.context || this.context.state !== 'running' || this.paused || this.source) return;
    const channel: Channel = event === 'winner' ? 'finale' : ['start', 'round', 'golden'].includes(event) ? 'transitions' : 'effects';
    const now = this.context.currentTime;
    notes[event].forEach((frequency, index) => {
      if (!this.context) return;
      const oscillator = this.context.createOscillator(); const envelope = this.context.createGain(); const start = now + index * .085;
      oscillator.type = 'sine'; oscillator.frequency.value = frequency; envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(.035 * Math.max(.01, Math.min(1, volume)), start + .012); envelope.gain.exponentialRampToValueAtTime(.0001, start + .3);
      oscillator.connect(envelope); envelope.connect(this.channels.get(channel)!); this.effects.set(oscillator, envelope);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); this.effects.delete(oscillator); };
      oscillator.start(start); oscillator.stop(start + .32);
    });
  }
  async destroy() {
    this.destroyed = true; this.paused = true; this.stop(); for (const controller of this.requests) controller.abort(); this.requests.clear();
    this.stopEffects();
    for (const oscillator of this.ambientNodes) { try { oscillator.stop(); } catch {} } this.ambientNodes = [];
    this.ambientEnvelope?.disconnect(); for (const gain of this.channels.values()) gain.disconnect(); this.channels.clear();
    this.analyser?.disconnect(); this.limiter?.disconnect(); this.buffers.clear(); this.inFlight.clear(); this.loadedBytes = 0;
    if (this.context && this.context.state !== 'closed') await this.context.close(); this.context = null;
  }
}
