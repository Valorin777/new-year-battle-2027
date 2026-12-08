import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaRecord, Question, ShowClient } from "../../shared/model";
import { counted, formatNumber } from "../lib/russian";

interface Props {
  client: ShowClient;
  media: MediaRecord;
  question?: Question | null;
  onSave: (question: Question) => Promise<void>;
  onMetadata?: (record: MediaRecord) => void;
}
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
const time = (n: number) =>
  `${Math.floor(n / 60)}:${(n % 60).toFixed(2).padStart(5, "0").replace(".", ",")}`;

export default function AudioEditor({
  client,
  media,
  question,
  onSave,
  onMetadata,
}: Props) {
  const [status, setStatus] = useState("Декодирование записи…");
  const [duration, setDuration] = useState(media.duration || 0);
  const [start, setStart] = useState(question?.start || 0);
  const [length, setLength] = useState(question?.durations[0] || 3);
  const [rate, setRate] = useState(question?.playbackRate || 1);
  const [volume, setVolume] = useState(question?.volume ?? 1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [meter, setMeter] = useState(0);
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const buffer = useRef<AudioBuffer | null>(null);
  const context = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const previewGain = useRef<GainNode | null>(null);
  const nodes = useRef<AudioNode[]>([]);
  const frame = useRef(0);
  const peaks = useRef<number[]>([]);
  const drag = useRef<{
    pointer: number;
    x: number;
    start: number;
    length: number;
    mode: "move" | "end";
  } | null>(null);
  const origin = useRef<{ at: number; offset: number; rate: number } | null>(
    null,
  );
  const mounted = useRef(true);
  const generation = useRef(0);
  const sourcePeak = useRef(0);
  const drawRef = useRef<() => void>(() => {});
  const span = duration / zoom || 1;
  const windowStart = clamp(
    pan ?? start - span * 0.28,
    0,
    Math.max(0, duration - span),
  );

  const stop = useCallback(() => {
    generation.current++;
    cancelAnimationFrame(frame.current);
    if (source.current) {
      source.current.onended = null;
      try {
        source.current.stop();
      } catch {
        /* Already stopped. */
      }
      source.current.disconnect();
      source.current = null;
    }
    nodes.current.forEach((node) => node.disconnect());
    nodes.current = [];
    previewGain.current = null;
    origin.current = null;
    if (mounted.current) {
      setPlaying(false);
      setMeter(0);
    }
  }, []);

  useEffect(() => {
    stop();
    setStart(question?.start || 0);
    setLength(question?.durations[0] || 3);
    setRate(question?.playbackRate || 1);
    setVolume(question?.volume ?? 1);
    setPan(null);
  }, [question?.id, question?.mediaId, stop]);

  useEffect(() => {
    mounted.current = true;
    const abort = new AbortController();
    let active = true;
    setReady(false);
    setStatus("Декодирование записи…");
    const decode = async () => {
      try {
        const headers = client.getToken()
          ? { Authorization: `Bearer ${client.getToken()}` }
          : undefined;
        const response = await fetch(client.mediaUrl(media.id), {
          headers,
          signal: abort.signal,
        });
        if (!response.ok)
          throw new Error("Файл недоступен. Загрузите его заново.");
        if (
          Number(response.headers.get("Content-Length") || 0) >
          96 * 1024 * 1024
        )
          throw new Error("Для редактора нужен файл меньше 96 МБ.");
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 96 * 1024 * 1024)
          throw new Error("Для редактора нужен файл меньше 96 МБ.");
        context.current ??= new AudioContext();
        const decoded = await context.current.decodeAudioData(bytes);
        if (!active) return;
        if (decoded.length * decoded.numberOfChannels * 4 > 192 * 1024 * 1024)
          throw new Error(
            "Запись слишком длинная для редактора. Подготовьте более короткий исходный файл.",
          );
        buffer.current = decoded;
        const channels = Array.from(
          { length: decoded.numberOfChannels },
          (_, i) => decoded.getChannelData(i),
        );
        const data = channels[0];
        const count = Math.min(1400, data.length);
        sourcePeak.current = 0;
        peaks.current = Array.from({ length: count }, (_, index) => {
          let peak = 0;
          for (
            let i = Math.floor((index * data.length) / count);
            i < Math.floor(((index + 1) * data.length) / count);
            i++
          )
            for (const channel of channels)
              peak = Math.max(peak, Math.abs(channel[i]));
          sourcePeak.current = Math.max(sourcePeak.current, peak);
          return Math.min(1, peak);
        });
        setDuration(decoded.duration);
        setStart((value) =>
          clamp(value, 0, Math.max(0, decoded.duration - 0.01)),
        );
        setReady(true);
        setStatus(
          `${counted(decoded.numberOfChannels, "канал", "канала", "каналов")} · ${formatNumber(decoded.sampleRate / 1000)} кГц · оригинал сохранён`,
        );
        try {
          const updated = await client.request<MediaRecord>(
            `/api/admin/media/${encodeURIComponent(media.id)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                duration: decoded.duration,
                peaks: peaks.current,
                valid: true,
              }),
            },
          );
          if (active) onMetadata?.(updated);
        } catch {
          if (active)
            setStatus(
              "Запись декодирована. Метаданные не сохранены — проверьте соединение.",
            );
        }
      } catch (error) {
        if (active && !abort.signal.aborted) {
          setStatus(
            error instanceof Error
              ? error.message
              : "Браузер не поддерживает эту запись. Используйте MP3 или WAV.",
          );
          setReady(false);
        }
      }
    };
    void decode();
    return () => {
      active = false;
      mounted.current = false;
      abort.abort();
      stop();
      buffer.current = null;
      void context.current?.close();
      context.current = null;
    };
  }, [client, media.id, stop]);

  const draw = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    if (
      element.width !== Math.round(width * dpr) ||
      element.height !== Math.round(height * dpr)
    ) {
      element.width = Math.round(width * dpr);
      element.height = Math.round(height * dpr);
    }
    const ctx = element.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#123e34";
    ctx.fillRect(0, 0, width, height);
    const selectedX = ((start - windowStart) / span) * width;
    const selectedWidth = Math.max(2, ((length * rate) / span) * width);
    ctx.fillStyle = "#f347242e";
    ctx.fillRect(selectedX, 0, selectedWidth, height);
    ctx.strokeStyle = "#ffffff10";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo((width / 8) * i, 0);
      ctx.lineTo((width / 8) * i, height);
      ctx.stroke();
    }
    const data = peaks.current;
    ctx.fillStyle = "#b7cad1";
    for (let x = 0; x < width; x += 2) {
      const sampleTime = windowStart + (x / width) * span;
      const index = Math.floor(
        (sampleTime / Math.max(0.001, duration)) * data.length,
      );
      const peak = data[index] || 0;
      const bar = Math.max(1, peak * (height - 28));
      ctx.fillRect(x, (height - bar) / 2, 1.4, bar);
    }
    ctx.fillStyle = "#f34724";
    ctx.fillRect(selectedX, 0, 2, height);
    ctx.fillRect(selectedX + selectedWidth - 1, 0, 1, height);
    if (origin.current && context.current) {
      const current =
        origin.current.offset +
        (context.current.currentTime - origin.current.at) * origin.current.rate;
      const x = ((current - windowStart) / span) * width;
      ctx.fillStyle = "#fff";
      ctx.fillRect(x, 0, 2, height);
    }
  }, [duration, length, rate, span, start, windowStart]);
  drawRef.current = draw;
  useEffect(() => {
    draw();
  }, [draw]);
  useEffect(() => {
    const observer = new ResizeObserver(() => drawRef.current());
    if (wrap.current) observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const audio = context.current;
    if (audio && previewGain.current)
      previewGain.current.gain.setTargetAtTime(volume, audio.currentTime, 0.02);
  }, [volume]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, [stop]);

  const play = async (seconds: number) => {
    if (!buffer.current || !context.current) return;
    stop();
    const ticket = generation.current;
    try {
      const audio = context.current;
      const decoded = buffer.current;
      await audio.resume();
      if (
        !mounted.current ||
        generation.current !== ticket ||
        audio !== context.current ||
        !decoded
      )
        return;
      if (start + seconds * rate > decoded.duration + 0.02) {
        setStatus(
          "Для этого фрагмента не хватает записи. Передвиньте начало левее или выберите меньшую длительность.",
        );
        return;
      }
      const node = audio.createBufferSource();
      const gain = audio.createGain();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      node.buffer = decoded;
      node.playbackRate.value = rate;
      gain.gain.value = volume;
      node.connect(gain);
      gain.connect(analyser);
      analyser.connect(audio.destination);
      source.current = node;
      nodes.current = [gain, analyser];
      previewGain.current = gain;
      origin.current = { at: audio.currentTime, offset: start, rate };
      setPlaying(true);
      setLength(seconds);
      const samples = new Float32Array(analyser.fftSize);
      let lastMeter = 0;
      const animate = () => {
        if (generation.current !== ticket || source.current !== node) return;
        analyser.getFloatTimeDomainData(samples);
        let max = 0;
        for (const sample of samples) max = Math.max(max, Math.abs(sample));
        if (performance.now() - lastMeter > 80) {
          setMeter(max);
          lastMeter = performance.now();
        }
        drawRef.current();
        frame.current = requestAnimationFrame(animate);
      };
      node.onended = () => {
        stop();
        drawRef.current();
      };
      const when = audio.currentTime;
      node.start(when, start, seconds * rate);
      node.stop(when + seconds);
      frame.current = requestAnimationFrame(animate);
    } catch {
      setStatus(
        "Не удалось запустить звук. Проверьте звуковое устройство и нажмите ещё раз.",
      );
      stop();
    }
  };
  const normalize = () => {
    const max = Math.max(sourcePeak.current, 0.001);
    const value = Math.min(2, 0.92 / max);
    setVolume(value);
    setStatus(
      `Усиление ${Math.round(value * 100)}%. Расчётный пик ${formatNumber(20 * Math.log10(max * value))} dBFS; оригинал не меняется.`,
    );
  };
  const save = async () => {
    if (!question) return;
    setSaving(true);
    try {
      await onSave({
        ...question,
        mediaId: media.id,
        start,
        playbackRate: rate,
        volume,
      });
      setStatus("Точка старта, скорость и громкость сохранены в задании.");
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "Не удалось сохранить параметры.",
      );
    } finally {
      setSaving(false);
    }
  };
  const gameRangeValid =
    !question ||
    duration >= start + Math.max(...question.durations) * rate - 0.02;
  return (
    <section
      className="production-audio-editor"
      aria-label="Редактор аудиофрагмента"
    >
      <div className="production-audio-top">
        <div>
          <h3>{media.name}</h3>
          <span>{status}</span>
        </div>
        <span className="production-audio-duration">{time(duration)}</span>
      </div>
      <div className="production-audio-ruler">
        <span>{time(windowStart)}</span>
        <span>{time(windowStart + span / 4)}</span>
        <span>{time(windowStart + span / 2)}</span>
        <span>{time(windowStart + span * 0.75)}</span>
        <span>{time(Math.min(duration, windowStart + span))}</span>
      </div>
      <div className="production-audio-pan">
        <label>
          Область записи
          <input
            type="range"
            aria-label="Переместить видимую область записи"
            min="0"
            max={Math.max(0, duration - span)}
            step="0.01"
            value={windowStart}
            disabled={zoom === 1}
            onChange={(event) => setPan(Number(event.target.value))}
          />
        </label>
        <button className="production-text-button" onClick={() => setPan(null)}>
          Следить за выделением
        </button>
      </div>
      <div ref={wrap} className="production-wave-wrap">
        <canvas
          ref={canvas}
          aria-label="Настоящая звуковая волна. Перетащите для выбора начала фрагмента"
          tabIndex={0}
          role="slider"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={start}
          aria-valuetext={`Начало ${time(start)}`}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              stop();
              setStart((value) =>
                clamp(
                  value +
                    (event.key === "ArrowRight" ? 1 : -1) *
                      (event.shiftKey ? 1 : 0.01),
                  0,
                  Math.max(0, duration - length * rate),
                ),
              );
            }
          }}
          onPointerDown={(event) => {
            if (!ready) return;
            stop();
            event.currentTarget.setPointerCapture(event.pointerId);
            const rect = event.currentTarget.getBoundingClientRect();
            const position =
              windowStart + ((event.clientX - rect.left) / rect.width) * span;
            const endX =
              ((start + length * rate - windowStart) / span) * rect.width;
            const pointerX = event.clientX - rect.left;
            const mode = Math.abs(pointerX - endX) < 14 ? "end" : "move";
            const next =
              mode === "end" ||
              (position >= start && position <= start + length * rate)
                ? start
                : clamp(position, 0, Math.max(0, duration - length * rate));
            setStart(next);
            drag.current = {
              pointer: event.pointerId,
              x: event.clientX,
              start: next,
              length,
              mode,
            };
          }}
          onPointerMove={(event) => {
            if (!drag.current || drag.current.pointer !== event.pointerId)
              return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (drag.current.mode === "end") {
              setLength(
                clamp(
                  drag.current.length +
                    (((event.clientX - drag.current.x) / rect.width) * span) /
                      rate,
                  0.1,
                  Math.min(60, (duration - start) / rate),
                ),
              );
              return;
            }
            setStart(
              clamp(
                drag.current.start +
                  ((event.clientX - drag.current.x) / rect.width) * span,
                0,
                Math.max(0, duration - length * rate),
              ),
            );
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        />
        <span className="production-wave-selection">
          {time(start)} — {time(Math.min(start + length * rate, duration))} ·{" "}
          {formatNumber(length)} с воспроизведения
        </span>
      </div>
      <div className="production-audio-preview">
        <button
          className="production-button primary"
          disabled={!ready || start + length * rate > duration + 0.02}
          onClick={() => (playing ? stop() : void play(length))}
        >
          {playing ? "■ Остановить" : "▶ Прослушать"}
        </button>
        <div className="production-clip-buttons" aria-label="Длина подсказки">
          {(question?.durations || [3, 5, 8, 12, 18]).map((seconds) => (
            <button
              key={seconds}
              aria-pressed={length === seconds}
              disabled={!ready || start + seconds * rate > duration + 0.02}
              title={
                start + seconds * rate > duration + 0.02
                  ? "Передвиньте начало левее: фрагмент выходит за запись"
                  : undefined
              }
              onClick={() => {
                setLength(seconds);
                void play(seconds);
              }}
            >
              {String(seconds).replace(".", ",")} с
            </button>
          ))}
        </div>
        <div
          className="production-vu"
          role="meter"
          aria-label="Уровень звука"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={Math.min(1, meter)}
        >
          <i style={{ width: `${Math.min(1, meter) * 100}%` }} />
        </div>
      </div>
      <div className="production-audio-fields">
        <label>
          Начало, секунды
          <input
            type="number"
            min="0"
            max={Math.max(0, duration - 0.01)}
            step="0.01"
            value={start.toFixed(2)}
            onChange={(event) => {
              stop();
              setStart(
                clamp(
                  Number(event.target.value) || 0,
                  0,
                  Math.max(0, duration - length * rate),
                ),
              );
            }}
          />
        </label>
        <label>
          Скорость
          <select
            value={rate}
            onChange={(event) => {
              stop();
              setRate(Number(event.target.value));
            }}
          >
            {Array.from(
              new Set([0.5, 0.75, 0.85, 1, 1.15, 1.25, 1.35, 1.5, 2, rate]),
            )
              .sort((a, b) => a - b)
              .map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
          </select>
        </label>
        <label>
          Громкость {Math.round(volume * 100)}%
          <input
            type="range"
            min="0"
            max="2"
            step="0.01"
            value={volume}
            onChange={(event) => setVolume(Number(event.target.value))}
          />
        </label>
        <label>
          Масштаб {zoom}×
          <input
            type="range"
            min="1"
            max="16"
            step="1"
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
      </div>
      {question && !gameRangeValid && ready && (
        <p className="production-audio-range-warning" role="status">
          Последняя подсказка выходит за границы записи. Передвиньте начало
          левее или уменьшите скорость. До исправления параметры нельзя
          сохранить.
        </p>
      )}
      <p className="production-audio-range-help">
        Выделение задаёт диапазон прослушивания. В игру сохраняются начало,
        скорость и громкость; длительности подсказок редактируются в задании.
      </p>
      <div className="production-audio-bottom">
        <button
          className="production-button"
          disabled={!ready}
          onClick={normalize}
        >
          Нормализовать громкость
        </button>
        <span>
          Перетащите диапазон или его правый край. ← → — 0,01 с; Shift — 1 с.
        </span>
        <button
          className="production-button primary"
          disabled={!ready || !question || saving || !gameRangeValid}
          onClick={() => void save()}
        >
          {saving
            ? "Сохранение…"
            : question
              ? "Сохранить в задании"
              : "Сначала выберите задание"}
        </button>
      </div>
    </section>
  );
}
