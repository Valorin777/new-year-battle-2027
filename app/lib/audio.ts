import type { AudioCue, ShowClient } from '../../shared/model';

export type SoundEvent = 'start' | 'join' | 'open' | 'buzz' | 'correct' | 'wrong' | 'score' | 'ability' | 'round' | 'golden' | 'countdown' | 'winner';

/** One audio owner per TV. Buffers are private to the TV tab and bounded by an LRU. */
export class TVAudioEngine {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private music: GainNode | null = null;
  private effects: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private inFlight = new Map<string, Promise<AudioBuffer>>();
  private destroyed = false;
  private onEnded: (() => void) | null = null;
  private activeCue: string | null = null;
  private sequence = 0;
  private loadedBytes = 0;
  private effectNodes = new Set<AudioScheduledSourceNode>();
  private maxBufferBytes = 96 * 1024 * 1024;
  private maxBuffers = 4;
  constructor(private client: ShowClient) {}

  get activated() { return this.context !== null && this.context.state !== 'closed'; }
  get running() { return this.source !== null && this.context?.state === 'running'; }
  get cueId() { return this.activeCue; }
  async unlock() {
    if (this.destroyed) throw new Error('Аудиодвижок уже закрыт');
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = .76;
      this.music = this.context.createGain();
      this.effects = this.context.createGain();
      this.music.connect(this.analyser);
      this.analyser.connect(this.context.destination);
      this.effects.connect(this.context.destination);
    }
    await this.context.resume();
    // A silent, bounded buffer unlocks Web Audio on iOS without audible decoration.
    const silent = this.context.createBufferSource();
    silent.buffer = this.context.createBuffer(1, 1, this.context.sampleRate);
    silent.connect(this.context.destination); silent.start();
    silent.onended = () => silent.disconnect();
  }
  setVolumes(music: number, effects: number) {
    const now = this.context?.currentTime ?? 0;
    this.music?.gain.setTargetAtTime(Math.max(0, Math.min(1, music)), now, .025);
    this.effects?.gain.setTargetAtTime(Math.max(0, Math.min(1, effects)), now, .025);
  }
  private async buffer(cue: AudioCue): Promise<AudioBuffer> {
    if (!this.context) throw new Error('Сначала включите звук на телевизоре');
    const key = cue.mediaId ?? `test:${cue.testFrequency ?? 440}`;
    const cached = this.buffers.get(key);
    if (cached) { this.buffers.delete(key); this.buffers.set(key, cached); return cached; }
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const context = this.context;
    const request = (async () => {
      let buffer: AudioBuffer;
      if (cue.testFrequency) {
        const duration = Math.max(12, cue.start + cue.duration * cue.playbackRate + 1);
        buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          const time = i / context.sampleRate;
          const pulse = .38 + .62 * Math.pow(Math.sin(time * Math.PI * 2), 2);
          data[i] = Math.sin(time * 2 * Math.PI * cue.testFrequency) * .16 * pulse + Math.sin(time * 2 * Math.PI * cue.testFrequency * 1.5) * .035;
        }
      } else {
        if (!cue.mediaId) throw new Error('У задания нет аудиофайла');
        const response = await fetch(this.client.mediaUrl(cue.mediaId), { headers: this.client.getToken() ? { Authorization: `Bearer ${this.client.getToken()}` } : {} });
        if (!response.ok) throw new Error(response.status === 401 ? 'Доступ к звуку истёк. Подключите телевизор заново.' : 'Аудиофайл не загрузился. Ведущий может заменить его или пропустить задание.');
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 120 * 1024 * 1024) throw new Error('Аудиофайл слишком большой для безопасного воспроизведения');
        try { buffer = await context.decodeAudioData(bytes); }
        catch { throw new Error('Браузер не смог прочитать аудиофайл. Замените его в медиатеке.'); }
      }
      if (this.destroyed || context.state === 'closed') throw new Error('Аудиодвижок закрыт');
      const bytes = buffer.length * buffer.numberOfChannels * 4;
      while (this.buffers.size && (this.buffers.size >= this.maxBuffers || this.loadedBytes + bytes > this.maxBufferBytes)) {
        const first = this.buffers.keys().next().value as string;
        const old = this.buffers.get(first)!;
        this.loadedBytes -= old.length * old.numberOfChannels * 4;
        this.buffers.delete(first);
      }
      this.buffers.set(key, buffer); this.loadedBytes += bytes;
      return buffer;
    })();
    this.inFlight.set(key, request);
    try { return await request; } finally { this.inFlight.delete(key); }
  }
  async prepare(cue: AudioCue) {
    const buffer = await this.buffer(cue);
    if (cue.start < 0 || cue.start >= buffer.duration || cue.duration <= 0 || cue.start + cue.duration * cue.playbackRate > buffer.duration + .02) throw new Error('Выбранный фрагмент выходит за границы записи. Исправьте старт в аудиоредакторе.');
  }
  async play(cue: AudioCue, onEnded: () => void) {
    const generation = ++this.sequence;
    const buffer = await this.buffer(cue);
    if (!this.context || !this.music || generation !== this.sequence || this.destroyed) return false;
    this.stop(false);
    await this.context.resume();
    if (generation !== this.sequence || this.destroyed) return false;
    if (cue.start + cue.duration * cue.playbackRate > buffer.duration + .02) throw new Error('Запись короче выбранного фрагмента');
    const source = this.context.createBufferSource();
    const trim = this.context.createGain();
    source.buffer = buffer; source.playbackRate.value = cue.playbackRate;
    trim.gain.value = Math.max(0, Math.min(1, cue.volume));
    source.connect(trim); trim.connect(this.music);
    this.source = source; this.activeCue = cue.id; this.onEnded = onEnded;
    source.onended = () => {
      source.disconnect(); trim.disconnect();
      if (this.source !== source) return;
      this.source = null; this.activeCue = null;
      const notify = this.onEnded; this.onEnded = null; notify?.();
    };
    const now = this.context.currentTime;
    source.start(now, cue.start, cue.duration * cue.playbackRate);
    source.stop(now + cue.duration);
    return true;
  }
  stop(invalidate = true) {
    if (invalidate) this.sequence++;
    const source = this.source; this.source = null; this.activeCue = null; this.onEnded = null;
    if (source) { source.onended = () => source.disconnect(); try { source.stop(); } catch { source.disconnect(); } }
  }
  async pause() { if (this.context?.state === 'running') await this.context.suspend(); }
  async resume() { if (this.context?.state === 'suspended') await this.context.resume(); }
  spectrum(target: Uint8Array<ArrayBuffer>) {
    if (!this.analyser || !this.running) { target.fill(0); return; }
    this.analyser.getByteFrequencyData(target);
  }
  signal(event: SoundEvent, volume = 1) {
    if (!this.context || !this.effects || this.context.state !== 'running' || this.source) return;
    const notes: Record<SoundEvent, number[]> = {
      start: [261.63, 392, 523.25], join: [523.25, 659.25], open: [659.25], buzz: [392, 783.99],
      correct: [523.25, 659.25, 783.99], wrong: [311.13, 261.63], score: [783.99], ability: [392, 587.33, 783.99],
      round: [261.63, 392, 587.33], golden: [523.25, 659.25, 783.99, 1046.5], countdown: [523.25], winner: [261.63, 392, 523.25, 659.25, 783.99],
    };
    const now = this.context.currentTime;
    notes[event].forEach((frequency, index) => {
      if (!this.context || !this.effects) return;
      const oscillator = this.context.createOscillator();
      const envelope = this.context.createGain();
      const start = now + index * .085;
      oscillator.type = 'sine'; oscillator.frequency.value = frequency;
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(.035 * Math.max(.01, Math.min(1, volume)), start + .012);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + .3);
      oscillator.connect(envelope); envelope.connect(this.effects);
      this.effectNodes.add(oscillator);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); this.effectNodes.delete(oscillator); };
      oscillator.start(start); oscillator.stop(start + .32);
    });
  }
  async destroy() {
    this.destroyed = true; this.stop();
    for (const node of this.effectNodes) { try { node.stop(); } catch {} node.disconnect(); }
    this.effectNodes.clear(); this.buffers.clear(); this.inFlight.clear(); this.loadedBytes = 0;
    this.music?.disconnect(); this.effects?.disconnect(); this.analyser?.disconnect();
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.context = null;
  }
}
