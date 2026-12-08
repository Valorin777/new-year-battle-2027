import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Actor,
  GameView,
  MediaRecord,
  Question,
  QuestionKind,
  Round,
  Scenario,
  ShowClient,
} from "../../shared/model";
import ProductionShell, {
  ProductionEmpty,
} from "../components/ProductionShell";
import AudioEditor from "../components/AudioEditor";
import Host from "./Host";
import {
  counted,
  formatNumber,
  plural,
  points,
  questions as questionCount,
  seconds,
} from "../lib/russian";
import { randomId } from "../../shared/id";

interface Props {
  client: ShowClient;
  view: GameView | null;
  actor: Actor | null;
}
interface Backup {
  id: string;
  at: number;
}
interface PastShow {
  id: string;
  startedAt: number;
  title: string;
  winnerIds: string[];
  scores:
    Record<string, number> | { id?: string; name: string; score: number }[];
}
type Section =
  | "overview"
  | "questions"
  | "timeline"
  | "media"
  | "teams"
  | "settings"
  | "backups"
  | "live";
const kinds: Record<QuestionKind, string> = {
  song: "Песня",
  film: "Фильм по музыке",
  quote: "Знакомая фраза",
  speed: "Изменённая скорость",
  sound: "Характерный звук",
  cartoon: "Мультфильм",
  game: "Музыка из игры",
  instrumental: "Инструментал",
  voice: "Короткая реплика",
};
const sections = [
  {
    id: "overview",
    label: "Готовность шоу",
    icon: "◉",
    hint: "Что проверить до прихода гостей",
  },
  {
    id: "live",
    label: "Прямой эфир",
    icon: "▣",
    hint: "Управление текущей игрой",
  },
  {
    id: "timeline",
    label: "Сценарная линия",
    icon: "▥",
    hint: "Раунды и монтажный порядок",
  },
  { id: "questions", label: "Раунды и задания", icon: "≡" },
  { id: "media", label: "Медиатека", icon: "♫" },
  { id: "teams", label: "Команды", icon: "◇" },
  { id: "settings", label: "Настройки и звук", icon: "☷" },
  { id: "backups", label: "Копии и история", icon: "◷" },
];
const key = (prefix: string) => `${prefix}-${randomId()}`;
const json = (value: unknown) => ({
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(value),
});
const formatBytes = (bytes: number) =>
  bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} МБ`
    : `${Math.round(bytes / 1024)} КБ`;
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function newQuestion(): Question {
  return {
    id: key("question"),
    kind: "song",
    label: "Новое задание",
    answer: "",
    alternatives: [],
    joker: "",
    mediaId: null,
    start: 0,
    durations: [0.5, 1, 2, 4, 8],
    playbackRate: 1,
    volume: 1,
    enabled: true,
    goldenEligible: true,
    difficulty: "medium",
  };
}
function newRound(): Round {
  return {
    id: key("round"),
    title: "Новый раунд",
    subtitle: "Музыкальный формат",
    description: "Угадайте по постепенно увеличивающемуся фрагменту.",
    instructions: [
      "Слушайте фрагмент.",
      "Узнали — нажмите буззер и ответьте вслух.",
      "Чем раньше ответ, тем больше баллов.",
    ],
    hostNotes: "Объясните формат, затем запустите первое задание.",
    multiplier: 1,
    questions: [newQuestion()],
  };
}

export default function Admin({ client, view, actor }: Props) {
  const [section, setSection] = useState<Section>("overview");
  const [scenario, setScenario] = useState<Scenario | null>(
    view?.scenario || null,
  );
  const [media, setMedia] = useState<MediaRecord[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [history, setHistory] = useState<PastShow[]>([]);
  const [selectedRound, setSelectedRound] = useState("");
  const [selectedQuestion, setSelectedQuestion] = useState("");
  const [selectedMedia, setSelectedMedia] = useState("");
  const [bank, setBank] = useState<"rounds" | "reserves" | "tieBreakers">(
    "rounds",
  );
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [hasError, setHasError] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");
  const [zoom, setZoom] = useState(1);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    id: string;
  } | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const packageInput = useRef<HTMLInputElement>(null);
  const snapshotInput = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const drag = useRef<{
    kind: "round" | "question";
    id: string;
    roundId?: string;
  } | null>(null);
  const draftKey = `nyb-admin-draft-${view?.id || "pending"}`;
  const notify = useCallback((message: string, error = false) => {
    setNotice(message);
    setHasError(error);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const [nextScenario, nextMedia, nextBackups, nextHistory] =
        await Promise.all([
          client.request<Scenario>("/api/admin/scenario"),
          client.request<MediaRecord[]>("/api/admin/media"),
          client.request<Backup[]>("/api/admin/backups"),
          client.request<PastShow[]>("/api/admin/history"),
        ]);
      setScenario(nextScenario);
      setMedia(nextMedia);
      setBackups(nextBackups);
      setHistory(nextHistory);
      setDirty(false);
      setSelectedRound((value) => value || nextScenario.rounds[0]?.id || "");
      setSelectedQuestion(
        (value) => value || nextScenario.rounds[0]?.questions[0]?.id || "",
      );
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Не удалось загрузить подготовку шоу.",
        true,
      );
    }
  }, [client, notify]);
  useEffect(() => {
    if (actor?.role === "admin") void refresh();
  }, [actor?.id, actor?.role, refresh]);
  useEffect(() => {
    try {
      setHasDraft(Boolean(localStorage.getItem(draftKey)));
    } catch {
      setHasDraft(false);
    }
  }, [draftKey]);
  useEffect(() => {
    if (!dirty || !scenario) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(draftKey, JSON.stringify(scenario));
        setHasDraft(true);
      } catch {
        /* Server save remains available when storage is full. */
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [scenario, dirty, draftKey]);
  useEffect(() => {
    const close = () => setContextMenu(null);
    addEventListener("click", close);
    addEventListener("keydown", close);
    return () => {
      removeEventListener("click", close);
      removeEventListener("keydown", close);
    };
  }, []);
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    addEventListener("beforeunload", before);
    return () => removeEventListener("beforeunload", before);
  }, [dirty]);
  const update = (fn: (copy: Scenario) => void) => {
    if (!scenario) return;
    const copy = structuredClone(scenario);
    fn(copy);
    setScenario(copy);
    setDirty(true);
  };
  const save = async (value = scenario) => {
    if (!value) return;
    setSaving(true);
    try {
      const problem = editorProblem(value);
      if (problem) throw new Error(problem);
      const result = await client.request<Scenario>("/api/admin/scenario", {
        method: "PUT",
        ...json({ scenario: value, expectedRevision: view?.revision }),
      });
      setScenario(result);
      setDirty(false);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* Server save already succeeded. */
      }
      setHasDraft(false);
      notify("Сценарий сохранён. Изменения доступны ведущим.");
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Не удалось сохранить сценарий.",
        true,
      );
      throw e;
    } finally {
      setSaving(false);
    }
  };
  const command = async (value: Parameters<ShowClient["command"]>[0]) => {
    try {
      const result = await client.command(value);
      notify(
        result.ok
          ? "Изменения применены."
          : result.error || "Команда не выполнена.",
        !result.ok,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "Нет связи с сервером.", true);
    }
  };
  const questions = useMemo(
    () => scenario?.rounds.flatMap((round) => round.questions) || [],
    [scenario],
  );
  const round =
    scenario?.rounds.find((r) => r.id === selectedRound) || scenario?.rounds[0];
  const bankQuestions = bank === "rounds" ? questions : scenario?.[bank] || [];
  const question =
    bankQuestions.find((q) => q.id === selectedQuestion) ||
    (bank === "rounds" ? round?.questions[0] : bankQuestions[0]);
  const currentMedia = media.find((record) => record.id === selectedMedia);
  const isReady = (q: Question) =>
    readyQuestion(q, media, view?.mode === "rehearsal");
  const missing = questions.filter((q) => q.enabled && !isReady(q));
  const readyCount = questions.filter((q) => q.enabled && isReady(q)).length;
  const editQuestion = (patch: Partial<Question>) =>
    update((copy) => {
      for (const r of copy.rounds) {
        const index = r.questions.findIndex((q) => q.id === question?.id);
        if (index >= 0)
          r.questions[index] = { ...r.questions[index], ...patch };
      }
      copy.reserves = copy.reserves.map((q) =>
        q.id === question?.id ? { ...q, ...patch } : q,
      );
      copy.tieBreakers = copy.tieBreakers.map((q) =>
        q.id === question?.id ? { ...q, ...patch } : q,
      );
    });
  const selectQuestion = (r: Round, q: Question) => {
    setBank("rounds");
    setSelectedRound(r.id);
    setSelectedQuestion(q.id);
  };
  const cloneQuestion = (id: string) =>
    update((copy) => {
      for (const list of [
        ...copy.rounds.map((r) => r.questions),
        copy.reserves,
        copy.tieBreakers,
      ]) {
        const index = list.findIndex((q) => q.id === id);
        if (index >= 0) {
          const next = structuredClone(list[index]);
          next.id = key("question");
          next.label += " · копия";
          list.splice(index + 1, 0, next);
          setSelectedQuestion(next.id);
        }
      }
    });
  const moveQuestion = (destination: "reserves" | "tieBreakers" | "rounds") => {
    if (!question) return;
    update((copy) => {
      const item = structuredClone(question);
      for (const r of copy.rounds)
        r.questions = r.questions.filter((q) => q.id !== item.id);
      copy.reserves = copy.reserves.filter((q) => q.id !== item.id);
      copy.tieBreakers = copy.tieBreakers.filter((q) => q.id !== item.id);
      item.reserve = destination === "reserves";
      if (destination === "rounds")
        (
          copy.rounds.find((r) => r.id === selectedRound) || copy.rounds[0]
        )?.questions.push(item);
      else copy[destination].push(item);
      setBank(destination);
      setSelectedQuestion(item.id);
    });
  };
  const deleteQuestion = (id: string) => {
    if (
      confirm(
        "Удалить задание из сценария? Изменение вступит в силу после сохранения.",
      )
    )
      update((copy) => {
        copy.rounds.forEach((r) => {
          r.questions = r.questions.filter((q) => q.id !== id);
        });
        copy.reserves = copy.reserves.filter((q) => q.id !== id);
        copy.tieBreakers = copy.tieBreakers.filter((q) => q.id !== id);
        setSelectedQuestion("");
      });
  };
  const reorder = (targetRoundId: string, targetQuestionId?: string) => {
    const source = drag.current;
    if (!source) return;
    update((copy) => {
      if (source.kind === "round") {
        const from = copy.rounds.findIndex((r) => r.id === source.id);
        const to = copy.rounds.findIndex((r) => r.id === targetRoundId);
        if (from < 0 || to < 0 || from === to) return;
        const [item] = copy.rounds.splice(from, 1);
        copy.rounds.splice(to, 0, item);
      } else {
        const fromRound = copy.rounds.find((r) => r.id === source.roundId);
        const toRound = copy.rounds.find((r) => r.id === targetRoundId);
        if (!fromRound || !toRound || source.id === targetQuestionId) return;
        const from = fromRound.questions.findIndex((q) => q.id === source.id);
        if (from < 0) return;
        const [item] = fromRound.questions.splice(from, 1);
        const to = targetQuestionId
          ? toRound.questions.findIndex((q) => q.id === targetQuestionId)
          : toRound.questions.length;
        toRound.questions.splice(Math.max(0, to), 0, item);
      }
    });
    drag.current = null;
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      if (replaceId.current && files.length !== 1)
        throw new Error("Для замены выберите один файл.");
      for (const file of Array.from(files)) {
        setUploading(file.name);
        const form = new FormData();
        form.append("file", file);
        const record = await client.request<MediaRecord>("/api/admin/media", {
          method: "POST",
          body: form,
        });
        setMedia((list) => [...list, record]);
        setSelectedMedia(record.id);
        if (replaceId.current && scenario) {
          const previous = replaceId.current;
          const copy = structuredClone(scenario);
          for (const r of copy.rounds)
            r.questions.forEach((q) => {
              if (q.mediaId === previous) q.mediaId = record.id;
            });
          copy.reserves.forEach((q) => {
            if (q.mediaId === previous) q.mediaId = record.id;
          });
          copy.tieBreakers.forEach((q) => {
            if (q.mediaId === previous) q.mediaId = record.id;
          });
          await save(copy);
          await client.request(
            `/api/admin/media/${encodeURIComponent(previous)}`,
            { method: "DELETE" },
          );
          setMedia((list) => list.filter((m) => m.id !== previous));
          replaceId.current = null;
        }
      }
      notify(
        "Файлы загружены. Откройте аудиозапись, проверьте звук и привяжите её к заданию.",
      );
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Не удалось загрузить файл.",
        true,
      );
    } finally {
      setUploading("");
      if (uploadInput.current) uploadInput.current.value = "";
      replaceId.current = null;
    }
  };
  const deleteMedia = async (record: MediaRecord) => {
    if (
      !confirm(
        `Убрать «${record.name}» из медиатеки? Задания с этим файлом станут неготовыми.`,
      )
    )
      return;
    try {
      await client.request(
        `/api/admin/media/${encodeURIComponent(record.id)}`,
        { method: "DELETE" },
      );
      setMedia((list) => list.filter((m) => m.id !== record.id));
      if (selectedMedia === record.id) setSelectedMedia("");
      notify("Файл убран из медиатеки. Проверьте связанные задания.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Файл не удалён.", true);
    }
  };
  const importScenario = async (file?: File) => {
    if (!file) return;
    try {
      if (
        !confirm(
          "Импортировать сценарий? Текущий сценарий будет заменён; сначала сохраните нужные изменения.",
        )
      )
        return;
      if (file.size > 2 * 1024 * 1024)
        throw new Error("Сценарий должен быть меньше 2 МБ.");
      const parsed = JSON.parse(await file.text()) as unknown;
      const result = await client.request<Scenario>("/api/admin/import", {
        method: "POST",
        ...json({ scenario: parsed, expectedRevision: view?.revision }),
      });
      setScenario(result);
      setDirty(false);
      notify("Сценарий проверен и импортирован.");
      await refresh();
    } catch (e) {
      notify(
        e instanceof Error
          ? e.message
          : "Этот файл не является корректным сценарием.",
        true,
      );
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  };
  const exportScenario = async () => {
    try {
      const value = await client.request<Scenario>("/api/admin/export");
      download(
        new Blob([JSON.stringify(value, null, 2)], {
          type: "application/json",
        }),
        "new-year-battle-scenario.json",
      );
      notify(
        "Сценарий экспортирован без медиа. Для записей используйте полный медиапакет.",
      );
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Не удалось экспортировать сценарий.",
        true,
      );
    }
  };
  if (!view || !actor || actor.role !== "admin")
    return (
      <ProductionEmpty title="Подготовка доступна администратору">
        Для редактирования сценария и файлов войдите с кодом администратора. У
        ведущего отдельный оперативный пульт.
      </ProductionEmpty>
    );
  if (section === "live")
    return (
      <>
        <Host client={client} view={view} actor={actor} />
        <button
          className="production-back-admin"
          onClick={() => setSection("overview")}
        >
          Вернуться к подготовке
        </button>
      </>
    );
  const inspector =
    section === "questions" && question ? (
      <div className="production-question-inspector">
        <h3>Перед эфиром</h3>
        <div
          className={`production-readiness ${isReady(question) ? "is-ready" : ""}`}
        >
          {isReady(question)
            ? question.kind === "quote" && !question.mediaId
              ? "Текст готов к показу"
              : view.mode === "rehearsal" && !question.mediaId
                ? "Оригинальный тестовый сигнал"
                : "Запись и диапазон проверены"
            : question.kind === "quote" && !question.phrase?.trim()
              ? "Добавьте текст фразы"
              : "Проверьте запись и диапазон"}
        </div>
        <p>
          Ответ видят только ведущие. На телевизор и телефоны он попадёт после
          раскрытия.
        </p>
        <h4>Как это увидят команды</h4>
        <div className="production-inspector-question">
          <strong>{kinds[question.kind]}</strong>
          <span>
            {question.kind === "quote"
              ? question.phrase?.split(/\s+/).slice(0, 1).join(" ") ||
                "Первое слово"
              : seconds(question.durations[0])}
          </span>
          <small>
            {points(
              (bank === "rounds" ? round?.multiplier || 1 : 1) *
                (question.pointsByHint?.[0] ?? 5),
            )}{" "}
            до способностей
          </small>
        </div>
        <h4>Проверочный список</h4>
        <ul>
          <li>Понятно, что нужно назвать.</li>
          <li>Фрагмент начинается в узнаваемом месте.</li>
          <li>Допустимые формулировки указаны.</li>
          <li>Скрытых подсказок в названии на ТВ нет.</li>
        </ul>
      </div>
    ) : undefined;
  return (
    <ProductionShell
      client={client}
      view={view}
      title="Подготовка шоу"
      subtitle={`${scenario?.title || "Ёлки, это баттл!"} / ${dirty ? "есть несохранённые изменения" : "актуальная версия на сервере"}`}
      sections={sections}
      selected={section}
      onSelect={(id) => {
        setSection(id as Section);
        setSearch("");
      }}
      inspector={inspector}
      toolbar={
        <>
          <span className={`production-save-state ${dirty ? "is-dirty" : ""}`}>
            {saving ? "Сохранение…" : dirty ? "Черновик" : "Сохранено"}
          </span>
          <button
            className="production-button"
            disabled={saving}
            onClick={() => {
              if (
                !dirty ||
                confirm(
                  "Загрузить актуальный сценарий с сервера? Ваш несохранённый черновик останется на этом устройстве.",
                )
              )
                void refresh();
            }}
          >
            Обновить
          </button>
          <button
            className="production-button primary"
            disabled={!dirty || saving || !scenario}
            onClick={() => void save().catch(() => undefined)}
          >
            {saving ? "Сохранение…" : "Сохранить сценарий"}
          </button>
        </>
      }
    >
      {notice && (
        <div
          className={`production-notice ${hasError ? "is-error" : ""}`}
          role="status"
        >
          {notice}
          <button onClick={() => setNotice("")} aria-label="Скрыть сообщение">
            ×
          </button>
        </div>
      )}
      {hasDraft && !dirty && (
        <div className="production-draft-note">
          <span>На этом устройстве есть локальный черновик.</span>
          <button
            className="production-text-button"
            onClick={() => {
              try {
                const raw = localStorage.getItem(draftKey);
                if (raw) {
                  setScenario(JSON.parse(raw) as Scenario);
                  setDirty(true);
                  notify(
                    "Черновик открыт. Проверьте изменения и сохраните на сервер.",
                  );
                }
              } catch {
                notify(
                  "Черновик повреждён; серверный сценарий не менялся.",
                  true,
                );
              }
            }}
          >
            Открыть черновик
          </button>
          <button
            className="production-text-button"
            onClick={() => {
              localStorage.removeItem(draftKey);
              setHasDraft(false);
            }}
          >
            Убрать черновик
          </button>
        </div>
      )}
      {!scenario ? (
        <div className="production-panel">
          <h2>Загружаем сценарий…</h2>
          <p>
            Если загрузка не завершится, проверьте соединение и права доступа.
          </p>
          <button className="production-button" onClick={() => void refresh()}>
            Повторить загрузку
          </button>
        </div>
      ) : (
        <>
          {section === "overview" && (
            <>
              <div className="production-readiness-header">
                <div>
                  <span className="production-overline">
                    До первого сигнала
                  </span>
                  <h2>
                    {missing.length === 0 && readyCount > 0
                      ? "Сценарий готов к проверке в зале."
                      : "Соберём шоу без сюрпризов."}
                  </h2>
                  <p>
                    Сначала записи и правила. Затем короткая репетиция. В эфире
                    останется только вести игру.
                  </p>
                </div>
                <div className="production-readiness-count">
                  <b>
                    {readyCount}
                    <span>/{questions.filter((q) => q.enabled).length}</span>
                  </b>
                  <small>готово к запуску</small>
                </div>
              </div>
              <div className="production-status-strip">
                <div>
                  <strong>{scenario.rounds.length}</strong>
                  <span>
                    {plural(
                      scenario.rounds.length,
                      "раунд в сценарии",
                      "раунда в сценарии",
                      "раундов в сценарии",
                    )}
                  </span>
                </div>
                <div>
                  <strong>{missing.length}</strong>
                  <span>
                    {missing.length === 0
                      ? "все записи готовы"
                      : plural(
                          missing.length,
                          "задание ждёт записи",
                          "задания ждут записей",
                          "заданий ждут записей",
                        )}
                  </span>
                </div>
                <div>
                  <strong>{view.health.captainCount} / 3</strong>
                  <span>капитанов в сети</span>
                </div>
                <div>
                  <strong>
                    {view.health.tvAudioReady ? "Готов" : "Ждём ТВ"}
                  </strong>
                  <span>звуковой движок</span>
                </div>
              </div>
              <div className="production-overview-grid">
                <section className="production-panel">
                  <div className="production-section-heading">
                    <h2>Пять шагов до гостей</h2>
                    <a className="production-text-link" href="#/rehearsal">
                      Открыть репетицию
                    </a>
                  </div>
                  <ol className="production-checklist">
                    <li>
                      <span className={missing.length === 0 ? "done" : ""}>
                        1
                      </span>
                      <div>
                        <strong>Подготовить все записи</strong>
                        <p>
                          {missing.length
                            ? `Осталось проверить ${questionCount(missing.length)}. Уточните записи и выбранные диапазоны.`
                            : "У всех аудиозаданий есть привязанные проверенные файлы."}
                        </p>
                        <button
                          className="production-text-button"
                          onClick={() => setSection("media")}
                        >
                          Открыть медиатеку
                        </button>
                      </div>
                    </li>
                    <li>
                      <span>2</span>
                      <div>
                        <strong>Проверить начала фрагментов</strong>
                        <p>
                          Прослушайте 0,5 / 1 / 2 / 4 / 8 секунд. На каждом
                          уровне должно быть что угадывать.
                        </p>
                        <button
                          className="production-text-button"
                          onClick={() => setSection("questions")}
                        >
                          Открыть задания
                        </button>
                      </div>
                    </li>
                    <li>
                      <span className={view.health.tvAudioReady ? "done" : ""}>
                        3
                      </span>
                      <div>
                        <strong>Подключить ТВ и звук</strong>
                        <p>
                          Один звуковой выход на весь зал. Телефоны остаются без
                          музыки.
                        </p>
                        <a className="production-text-link" href="#/host">
                          Открыть пульт
                        </a>
                      </div>
                    </li>
                    <li>
                      <span
                        className={view.health.captainCount === 3 ? "done" : ""}
                      >
                        4
                      </span>
                      <div>
                        <strong>Проверить три телефона</strong>
                        <p>
                          В одной сети Wi-Fi нажмите по очереди и одновременно.
                          Проверьте переподключение.
                        </p>
                      </div>
                    </li>
                    <li>
                      <span>5</span>
                      <div>
                        <strong>Сделать резервную копию</strong>
                        <p>
                          Сохраните сценарий с медиа и держите пульт ручного
                          выбора команды под рукой.
                        </p>
                        <button
                          className="production-text-button"
                          onClick={() => setSection("backups")}
                        >
                          Копии и экспорт
                        </button>
                      </div>
                    </li>
                  </ol>
                </section>
                <aside>
                  <section className="production-panel">
                    <h2>Готовность раундов</h2>
                    <div className="production-round-readiness">
                      {scenario.rounds.map((r, i) => {
                        const count = r.questions.filter(
                          (q) => q.enabled && isReady(q),
                        ).length;
                        const total = r.questions.filter(
                          (q) => q.enabled,
                        ).length;
                        return (
                          <button
                            key={r.id}
                            onClick={() => {
                              setSelectedRound(r.id);
                              setSelectedQuestion(r.questions[0]?.id || "");
                              setSection("questions");
                            }}
                          >
                            <span>{i + 1}</span>
                            <div>
                              <strong>{r.title}</strong>
                              <small>
                                {count} из {total} готовы
                              </small>
                            </div>
                            <i
                              style={{
                                background: `linear-gradient(90deg, var(--signal,#f34724) ${total ? (count / total) * 100 : 0}%, #cad4d9 0)`,
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                  <section className="production-panel">
                    <h2>Что ещё нужно добавить</h2>
                    {missing.slice(0, 7).map((q) => (
                      <button
                        key={q.id}
                        className="production-missing-item"
                        onClick={() => {
                          const r = scenario.rounds.find((r) =>
                            r.questions.some((item) => item.id === q.id),
                          );
                          if (r) selectQuestion(r, q);
                          setSection("questions");
                        }}
                      >
                        {q.label}
                        <span>Нужна запись</span>
                      </button>
                    ))}
                    {missing.length > 7 && (
                      <p className="production-help">
                        Ещё {questionCount(missing.length - 7)} — в редакторе.
                      </p>
                    )}
                    {missing.length === 0 && (
                      <p className="production-help">
                        Отсутствующих файлов не обнаружено. Теперь проверьте
                        воспроизведение на устройстве мероприятия.
                      </p>
                    )}
                  </section>
                </aside>
              </div>
            </>
          )}

          {(section === "questions" || section === "timeline") && (
            <div className="production-editor-toolbar">
              <div className="production-search-field">
                <span aria-hidden="true">⌕</span>
                <input
                  aria-label="Поиск задания"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Название, ответ или тип задания"
                />
              </div>
              <button
                className="production-button"
                onClick={() =>
                  update((copy) => {
                    const r = newRound();
                    copy.rounds.push(r);
                    setBank("rounds");
                    setSelectedRound(r.id);
                    setSelectedQuestion(r.questions[0].id);
                  })
                }
              >
                Добавить раунд
              </button>
              <button
                className="production-button primary"
                onClick={() =>
                  update((copy) => {
                    if (bank !== "rounds") {
                      const q = newQuestion();
                      q.reserve = bank === "reserves";
                      copy[bank].push(q);
                      setSelectedQuestion(q.id);
                      return;
                    }
                    const r = copy.rounds.find((r) => r.id === round?.id);
                    if (r) {
                      const q = newQuestion();
                      r.questions.push(q);
                      setSelectedQuestion(q.id);
                    }
                  })
                }
              >
                Добавить задание
              </button>
            </div>
          )}
          {section === "questions" && (
            <div
              className="production-bank-tabs"
              role="group"
              aria-label="Набор заданий"
            >
              {(
                [
                  ["rounds", "Основные раунды", questions.length],
                  ["reserves", "Резерв", scenario.reserves.length],
                  ["tieBreakers", "Для ничьей", scenario.tieBreakers.length],
                ] as const
              ).map(([id, title, count]) => (
                <button
                  key={id}
                  aria-pressed={bank === id}
                  onClick={() => {
                    setBank(id);
                    setSelectedQuestion("");
                  }}
                >
                  {title}
                  <span>{count}</span>
                </button>
              ))}
            </div>
          )}
          {section === "questions" && (
            <div className="production-question-editor">
              <aside className="production-question-list">
                {bank === "rounds" &&
                  scenario.rounds.map((r, index) => (
                    <section
                      key={r.id}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        reorder(r.id);
                      }}
                    >
                      <button
                        draggable
                        className={`production-round-list-title ${round?.id === r.id ? "is-current" : ""}`}
                        onDragStart={() => {
                          drag.current = { kind: "round", id: r.id };
                        }}
                        onClick={() => {
                          setSelectedRound(r.id);
                          setSelectedQuestion(r.questions[0]?.id || "");
                        }}
                      >
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <strong>{r.title}</strong>
                        <small>{r.questions.length}</small>
                      </button>
                      {r.questions
                        .filter((q) =>
                          `${q.label} ${q.answer} ${kinds[q.kind]}`
                            .toLocaleLowerCase("ru")
                            .includes(search.toLocaleLowerCase("ru")),
                        )
                        .map((q) => (
                          <button
                            key={q.id}
                            draggable
                            className={`production-question-list-item ${question?.id === q.id ? "is-current" : ""} ${!q.enabled ? "is-disabled" : ""}`}
                            onDragStart={(event) => {
                              event.stopPropagation();
                              drag.current = {
                                kind: "question",
                                id: q.id,
                                roundId: r.id,
                              };
                            }}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              reorder(r.id, q.id);
                            }}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              setContextMenu({
                                x: Math.min(event.clientX, innerWidth - 220),
                                y: Math.min(event.clientY, innerHeight - 170),
                                id: q.id,
                              });
                            }}
                            onClick={() => selectQuestion(r, q)}
                          >
                            <span>
                              {String(
                                r.questions.findIndex(
                                  (item) => item.id === q.id,
                                ) + 1,
                              ).padStart(2, "0")}
                            </span>
                            <div>
                              <strong>{q.label}</strong>
                              <small>
                                {kinds[q.kind]}
                                {!q.enabled ? " · выключено" : ""}
                              </small>
                            </div>
                            <i
                              className={isReady(q) ? "is-ready" : ""}
                              title={
                                isReady(q)
                                  ? "Готово к запуску"
                                  : "Проверьте текст, запись и диапазон"
                              }
                            />
                          </button>
                        ))}
                    </section>
                  ))}
                {bank !== "rounds" &&
                  bankQuestions
                    .filter((q) =>
                      `${q.label} ${q.answer} ${kinds[q.kind]}`
                        .toLocaleLowerCase("ru")
                        .includes(search.toLocaleLowerCase("ru")),
                    )
                    .map((q) => (
                      <button
                        key={q.id}
                        className={`production-question-list-item ${question?.id === q.id ? "is-current" : ""}`}
                        onClick={() => setSelectedQuestion(q.id)}
                      >
                        <span>
                          {String(
                            bankQuestions.findIndex(
                              (item) => item.id === q.id,
                            ) + 1,
                          ).padStart(2, "0")}
                        </span>
                        <div>
                          <strong>{q.label}</strong>
                          <small>{kinds[q.kind]}</small>
                        </div>
                        <i className={isReady(q) ? "is-ready" : ""} />
                      </button>
                    ))}
                {bank !== "rounds" && bankQuestions.length === 0 && (
                  <p className="production-help">
                    В этом наборе пока нет заданий. Добавьте задание кнопкой
                    сверху.
                  </p>
                )}
              </aside>
              <div className="production-question-form">
                {bank === "rounds" && round && (
                  <details className="production-round-settings">
                    <summary>Настроить раунд «{round.title}»</summary>
                    <div className="production-form-grid">
                      <label>
                        Название раунда
                        <input
                          value={round.title}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r) r.title = event.target.value;
                            })
                          }
                        />
                      </label>
                      <label>
                        Подзаголовок
                        <input
                          value={round.subtitle}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r) r.subtitle = event.target.value;
                            })
                          }
                        />
                      </label>
                      <label className="full">
                        Три понятных правила — каждое с новой строки
                        <textarea
                          rows={4}
                          value={round.instructions.join("\n")}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r)
                                r.instructions = event.target.value.split("\n");
                            })
                          }
                        />
                      </label>
                      <label className="full">
                        Подсказка ведущим
                        <textarea
                          rows={3}
                          value={round.hostNotes}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r) r.hostNotes = event.target.value;
                            })
                          }
                        />
                      </label>
                      <label>
                        Множитель баллов
                        <input
                          type="number"
                          min="1"
                          max="2"
                          step="1"
                          value={round.multiplier}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r) r.multiplier = Number(event.target.value);
                            })
                          }
                        />
                      </label>
                      <label>
                        Длительность представления, секунды
                        <input
                          type="number"
                          min="1"
                          max="60"
                          step="1"
                          value={round.introSeconds ?? 7}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r)
                                r.introSeconds = Math.max(
                                  1,
                                  Math.min(60, Number(event.target.value) || 1),
                                );
                            })
                          }
                        />
                        <small>Используется полуавтоматическим режимом.</small>
                      </label>
                      <label>
                        Переход к раунду
                        <select
                          value={round.transition ?? "ribbon"}
                          onChange={(event) =>
                            update((copy) => {
                              const r = copy.rounds.find(
                                (r) => r.id === round.id,
                              );
                              if (r)
                                r.transition = event.target
                                  .value as Round["transition"];
                            })
                          }
                        >
                          <option value="ribbon">Праздничная лента</option>
                          <option value="sweep">Световой проход</option>
                          <option value="cut">Мгновенная смена</option>
                        </select>
                      </label>
                      <button
                        className="production-button danger"
                        onClick={() => {
                          if (confirm("Удалить весь раунд вместе с заданиями?"))
                            update((copy) => {
                              copy.rounds = copy.rounds.filter(
                                (r) => r.id !== round.id,
                              );
                              setSelectedRound(copy.rounds[0]?.id || "");
                              setSelectedQuestion(
                                copy.rounds[0]?.questions[0]?.id || "",
                              );
                            });
                        }}
                      >
                        Удалить раунд
                      </button>
                    </div>
                  </details>
                )}
                {question ? (
                  <>
                    <div className="production-question-form-head">
                      <span>{round?.title}</span>
                      <div>
                        <button
                          className="production-text-button"
                          onClick={() => cloneQuestion(question.id)}
                        >
                          Дублировать
                        </button>
                        <button
                          className="production-text-button danger-text"
                          onClick={() => deleteQuestion(question.id)}
                        >
                          Удалить
                        </button>
                      </div>
                    </div>
                    <h2>{question.label}</h2>
                    <div className="production-form-grid">
                      <label className="full">
                        Короткая подпись задания
                        <input
                          maxLength={100}
                          value={question.label}
                          onChange={(event) =>
                            editQuestion({ label: event.target.value })
                          }
                        />
                        <small>
                          Подпись не должна подсказывать ответ участникам.
                        </small>
                      </label>
                      <label>
                        Формат
                        <select
                          value={question.kind}
                          onChange={(event) =>
                            editQuestion({
                              kind: event.target.value as QuestionKind,
                            })
                          }
                        >
                          {Object.entries(kinds).map(([id, title]) => (
                            <option key={id} value={id}>
                              {title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Сложность
                        <select
                          value={question.difficulty}
                          onChange={(event) =>
                            editQuestion({
                              difficulty: event.target
                                .value as Question["difficulty"],
                            })
                          }
                        >
                          <option value="easy">Легко</option>
                          <option value="medium">Средне</option>
                          <option value="hard">Сложно</option>
                        </select>
                      </label>
                      <label className="full">
                        Правильный ответ
                        <input
                          value={question.answer}
                          onChange={(event) =>
                            editQuestion({ answer: event.target.value })
                          }
                        />
                      </label>
                      <label className="full">
                        Принимаемые формулировки
                        <textarea
                          rows={2}
                          placeholder="Каждая формулировка — с новой строки"
                          value={question.alternatives.join("\n")}
                          onChange={(event) =>
                            editQuestion({
                              alternatives: event.target.value
                                .split("\n")
                                .filter(Boolean),
                            })
                          }
                        />
                      </label>
                      <label className="full">
                        Личная подсказка для «Джокера»
                        <input
                          value={question.joker}
                          onChange={(event) =>
                            editQuestion({ joker: event.target.value })
                          }
                        />
                      </label>
                      {question.kind === "quote" && (
                        <label className="full">
                          Фраза для постепенного раскрытия
                          <textarea
                            rows={3}
                            value={question.phrase || ""}
                            onChange={(event) =>
                              editQuestion({ phrase: event.target.value })
                            }
                          />
                          <small>
                            Сначала одно слово, затем следующие. Источник скрыт
                            до раскрытия.
                          </small>
                        </label>
                      )}
                      <label className="full">
                        Медиафайл
                        <select
                          value={question.mediaId || ""}
                          onChange={(event) =>
                            editQuestion({
                              mediaId: event.target.value || null,
                            })
                          }
                        >
                          <option value="">
                            Не выбран
                            {question.kind === "quote"
                              ? " — для текста необязательно"
                              : ""}
                          </option>
                          {media
                            .filter((m) => m.kind === "audio")
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                                {m.valid ? "" : " · требуется проверка"}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Начало, секунды
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={question.start}
                          onChange={(event) =>
                            editQuestion({
                              start: Number(event.target.value) || 0,
                            })
                          }
                        />
                      </label>
                      <label>
                        Скорость
                        <input
                          type="number"
                          min="0.5"
                          max="2"
                          step="0.05"
                          value={question.playbackRate}
                          onChange={(event) =>
                            editQuestion({
                              playbackRate: Number(event.target.value) || 1,
                            })
                          }
                        />
                      </label>
                      <div className="full production-field">
                        <span>Уровни подсказки, секунды</span>
                        <div className="production-level-inputs">
                          {question.durations.map((duration, index) => (
                            <label key={index}>
                              <span>Подсказка {index + 1}</span>
                              <input
                                aria-label={`Длительность подсказки ${index + 1}`}
                                type="number"
                                min="0.1"
                                max="60"
                                step="0.1"
                                value={duration}
                                onChange={(event) => {
                                  const next = [...question.durations];
                                  next[index] =
                                    Number(event.target.value) || 0.1;
                                  editQuestion({ durations: next });
                                }}
                              />
                            </label>
                          ))}
                        </div>
                        <small>
                          Возрастающие значения. По умолчанию: 0,5 / 1 / 2 / 4 /
                          8.
                        </small>
                      </div>
                      <div className="full production-field">
                        <span>Баллы до множителей</span>
                        <div className="production-level-inputs">
                          {(question.pointsByHint || [5, 4, 3, 2, 1]).map(
                            (value, index) => (
                              <label key={index}>
                                <span>Подсказка {index + 1}</span>
                                <input
                                  aria-label={`Баллы за подсказку ${index + 1}`}
                                  type="number"
                                  min="1"
                                  max="20"
                                  step="1"
                                  value={value}
                                  onChange={(event) => {
                                    const next = [
                                      ...(question.pointsByHint || [
                                        5, 4, 3, 2, 1,
                                      ]),
                                    ];
                                    next[index] = Math.max(
                                      1,
                                      Math.min(
                                        20,
                                        Number(event.target.value) || 1,
                                      ),
                                    );
                                    editQuestion({ pointsByHint: next });
                                  }}
                                />
                              </label>
                            ),
                          )}
                        </div>
                        <small>
                          Множители раунда, золотого задания и способности
                          применяются движком. Общий предел — ×4.
                        </small>
                      </div>
                      <label>
                        Раскрытие ответа
                        <select
                          value={question.revealAnimation || "ribbon"}
                          onChange={(event) =>
                            editQuestion({
                              revealAnimation: event.target
                                .value as Question["revealAnimation"],
                            })
                          }
                        >
                          <option value="ribbon">Праздничная лента</option>
                          <option value="burst">Вспышка звёзд</option>
                          <option value="flip">Переворот таблички</option>
                        </select>
                      </label>
                      <label>
                        Громкость {Math.round(question.volume * 100)}%
                        <input
                          type="range"
                          min="0"
                          max="2"
                          step="0.01"
                          value={question.volume}
                          onChange={(event) =>
                            editQuestion({ volume: Number(event.target.value) })
                          }
                        />
                      </label>
                      <label>
                        Источник или ссылка
                        <input
                          type="text"
                          value={question.source || ""}
                          onChange={(event) =>
                            editQuestion({ source: event.target.value })
                          }
                        />
                      </label>
                      <label className="production-checkbox">
                        <input
                          type="checkbox"
                          checked={question.enabled}
                          onChange={(event) =>
                            editQuestion({ enabled: event.target.checked })
                          }
                        />
                        Включено в игру
                      </label>
                      <label className="production-checkbox">
                        <input
                          type="checkbox"
                          checked={question.goldenEligible}
                          onChange={(event) =>
                            editQuestion({
                              goldenEligible: event.target.checked,
                            })
                          }
                        />
                        Может стать золотым
                      </label>
                      <div className="full production-question-bank-actions">
                        <span>
                          Набор:{" "}
                          {bank === "rounds"
                            ? "основной раунд"
                            : bank === "reserves"
                              ? "резерв"
                              : "задания для ничьей"}
                        </span>
                        {bank !== "reserves" && (
                          <button
                            className="production-button"
                            onClick={() => moveQuestion("reserves")}
                          >
                            Перенести в резерв
                          </button>
                        )}
                        {bank !== "tieBreakers" && (
                          <button
                            className="production-button"
                            onClick={() => moveQuestion("tieBreakers")}
                          >
                            Для ничьей
                          </button>
                        )}
                        {bank !== "rounds" && (
                          <button
                            className="production-button"
                            onClick={() => moveQuestion("rounds")}
                          >
                            В раунд «{round?.title}»
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="production-form-footer">
                      <button
                        className="production-button"
                        disabled={!question.mediaId}
                        onClick={() => {
                          setSelectedMedia(question.mediaId || "");
                          setSection("media");
                        }}
                      >
                        Открыть запись в аудиоредакторе
                      </button>
                      <button
                        className="production-button primary"
                        disabled={!dirty || saving}
                        onClick={() => void save().catch(() => undefined)}
                      >
                        Сохранить изменения
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="production-inline-empty">
                    <h2>В этом наборе пока нет заданий</h2>
                    <p>Добавьте первое задание кнопкой над списком.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === "timeline" && (
            <section className="production-timeline-workspace">
              <div className="production-timeline-tools">
                <div>
                  <h2>Сценарная линия</h2>
                  <p>
                    Перетаскивайте блоки, чтобы менять порядок. Нажмите задание
                    для точной настройки.
                  </p>
                </div>
                <label>
                  Масштаб {zoom.toFixed(1)}×
                  <input
                    type="range"
                    min="0.6"
                    max="2"
                    step="0.1"
                    value={zoom}
                    onChange={(event) => setZoom(Number(event.target.value))}
                  />
                </label>
              </div>
              <div className="production-timeline-scroll">
                <div
                  className="production-timeline"
                  style={{
                    minWidth: `${Math.max(1200, questions.length * 80 * zoom)}px`,
                  }}
                >
                  <div className="production-timeline-ruler">
                    {Array.from({ length: 13 }, (_, i) => (
                      <span key={i}>
                        {Math.round(
                          (i * scenario.settings.durationMinutes) / 12,
                        )}{" "}
                        мин
                      </span>
                    ))}
                  </div>
                  <div className="production-timeline-track">
                    <span className="production-track-label">Режиссура</span>
                    <div className="production-scene-block">
                      Заставка
                      <br />
                      <small>Лобби · QR · команды</small>
                    </div>
                    <div className="production-scene-block">
                      Общие правила
                      <br />
                      <small>Затем обратный отсчёт</small>
                    </div>
                    {scenario.rounds.map((r, index) => (
                      <div
                        key={r.id}
                        draggable
                        onDragStart={() => {
                          drag.current = { kind: "round", id: r.id };
                        }}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                          event.preventDefault();
                          reorder(r.id);
                        }}
                        className={`production-round-block ${r.id === round?.id ? "is-current" : ""}`}
                        style={{ flex: Math.max(1, r.questions.length) }}
                      >
                        <button
                          onClick={() => {
                            setSelectedRound(r.id);
                            setSelectedQuestion(r.questions[0]?.id || "");
                            setSection("questions");
                          }}
                        >
                          {index + 1}. {r.title}
                        </button>
                        <small>
                          {r.multiplier > 1 ? `Баллы ×${r.multiplier} · ` : ""}
                          {questionCount(
                            r.questions.filter((q) => q.enabled).length,
                          )}
                        </small>
                      </div>
                    ))}
                    <div className="production-scene-block finale">
                      Номинации
                      <br />
                      <small>Пьедестал · победители</small>
                    </div>
                  </div>
                  <div className="production-timeline-track production-question-track">
                    <span className="production-track-label">Задания</span>
                    {scenario.rounds.map((r) => (
                      <div key={r.id} className="production-timeline-round">
                        {r.questions
                          .filter((q) =>
                            `${q.label} ${q.answer}`
                              .toLocaleLowerCase("ru")
                              .includes(search.toLocaleLowerCase("ru")),
                          )
                          .map((q) => (
                            <button
                              key={q.id}
                              draggable
                              onDragStart={() => {
                                drag.current = {
                                  kind: "question",
                                  id: q.id,
                                  roundId: r.id,
                                };
                              }}
                              onDragOver={(event) => event.preventDefault()}
                              onDrop={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                reorder(r.id, q.id);
                              }}
                              className={`production-timeline-question ${q.enabled ? "" : "is-disabled"} ${q.id === question?.id ? "is-current" : ""}`}
                              style={{ width: `${Math.max(95, 140 * zoom)}px` }}
                              onClick={() => {
                                selectQuestion(r, q);
                                setSection("questions");
                              }}
                              onContextMenu={(event) => {
                                event.preventDefault();
                                setContextMenu({
                                  x: Math.min(event.clientX, innerWidth - 220),
                                  y: Math.min(event.clientY, innerHeight - 170),
                                  id: q.id,
                                });
                              }}
                            >
                              <small>{kinds[q.kind]}</small>
                              <strong>{q.label}</strong>
                              <span>
                                {q.kind === "quote"
                                  ? "Пословное раскрытие"
                                  : `${q.durations.join(" / ")} с`}
                              </span>
                            </button>
                          ))}
                      </div>
                    ))}
                  </div>
                  <div className="production-timeline-track">
                    <span className="production-track-label">Переходы</span>
                    {scenario.rounds.map((r) => (
                      <div key={r.id} className="production-transition-block">
                        <label>
                          Представление
                          <input
                            aria-label={`Длительность представления раунда ${r.title}`}
                            type="number"
                            min="1"
                            max="60"
                            value={r.introSeconds ?? 7}
                            onChange={(event) =>
                              update((copy) => {
                                const round = copy.rounds.find(
                                  (x) => x.id === r.id,
                                );
                                if (round)
                                  round.introSeconds = Math.max(
                                    1,
                                    Math.min(
                                      60,
                                      Number(event.target.value) || 1,
                                    ),
                                  );
                              })
                            }
                          />
                          <small>секунд</small>
                        </label>
                        <label>
                          Переход
                          <select
                            aria-label={`Переход к раунду ${r.title}`}
                            value={r.transition || "ribbon"}
                            onChange={(event) =>
                              update((copy) => {
                                const round = copy.rounds.find(
                                  (x) => x.id === r.id,
                                );
                                if (round)
                                  round.transition = event.target
                                    .value as Round["transition"];
                              })
                            }
                          >
                            <option value="ribbon">Лента</option>
                            <option value="cut">Без анимации</option>
                            <option value="sweep">Свет</option>
                          </select>
                        </label>
                        <span>Игровая серия</span>
                        <span>Рейтинг</span>
                        <span>
                          {r === scenario.rounds[scenario.rounds.length - 1]
                            ? "Финал"
                            : `Перерыв ${scenario.settings.breakSeconds} с`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <p className="production-help">
                Верхняя шкала — планируемая продолжительность{" "}
                {scenario.settings.durationMinutes} минут. Фактический темп
                зависит от ответов и решений ведущих; автопилот не принимает
                устные ответы.
              </p>
            </section>
          )}

          {section === "media" && (
            <>
              <div className="production-editor-toolbar">
                <div className="production-search-field">
                  <span aria-hidden="true">⌕</span>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Найти запись или изображение"
                    aria-label="Поиск по медиатеке"
                  />
                </div>
                <span>
                  {counted(media.length, "файл", "файла", "файлов")} ·{" "}
                  {formatBytes(media.reduce((sum, m) => sum + m.bytes, 0))}
                </span>
                <button
                  className="production-button primary"
                  disabled={Boolean(uploading)}
                  onClick={() => {
                    replaceId.current = null;
                    uploadInput.current?.click();
                  }}
                >
                  {uploading ? `Загрузка: ${uploading}` : "Загрузить файлы"}
                </button>
              </div>
              <input
                hidden
                ref={uploadInput}
                type="file"
                multiple
                accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,image/png,image/jpeg,image/webp"
                onChange={(event) => void upload(event.target.files)}
              />
              <div className="production-media-grid">
                <aside
                  className="production-media-list"
                  onDragOver={(event) => {
                    event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    void upload(event.dataTransfer.files);
                  }}
                >
                  <div className="production-drop-note">
                    Перетащите файлы сюда
                    <br />
                    <small>Оригиналы сохраняются без обработки</small>
                  </div>
                  {media
                    .filter((m) =>
                      m.name
                        .toLocaleLowerCase("ru")
                        .includes(search.toLocaleLowerCase("ru")),
                    )
                    .map((record) => (
                      <div
                        key={record.id}
                        className={`production-media-row ${record.id === selectedMedia ? "is-current" : ""}`}
                      >
                        <button
                          className="production-media-select"
                          onClick={() => setSelectedMedia(record.id)}
                        >
                          <span aria-hidden="true">
                            {record.kind === "audio"
                              ? "♫"
                              : record.kind === "video"
                                ? "▷"
                                : "▧"}
                          </span>
                          <div>
                            <strong>{record.name}</strong>
                            <small>
                              {record.kind === "audio"
                                ? record.duration
                                  ? `${record.duration.toFixed(1)} с · `
                                  : "Не размечено · "
                                : ""}
                              {formatBytes(record.bytes)}
                            </small>
                          </div>
                        </button>
                        <button
                          className="production-mini-button"
                          onClick={() => {
                            replaceId.current = record.id;
                            uploadInput.current?.click();
                          }}
                          title={`Заменить ${record.name}`}
                        >
                          Заменить
                        </button>
                        <button
                          className="production-icon-button danger-text"
                          onClick={() => void deleteMedia(record)}
                          aria-label={`Убрать файл ${record.name}`}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  {media.length === 0 && (
                    <p className="production-help">
                      Записей пока нет. Загрузите законно полученные файлы,
                      затем выберите начало каждого фрагмента.
                    </p>
                  )}
                </aside>
                <div>
                  {currentMedia ? (
                    <>
                      {currentMedia.kind === "audio" && (
                        <div className="production-media-link">
                          <label>
                            Связать с заданием
                            <select
                              value={selectedQuestion || question?.id || ""}
                              onChange={(event) => {
                                setSelectedQuestion(event.target.value);
                                const r = scenario.rounds.find((r) =>
                                  r.questions.some(
                                    (q) => q.id === event.target.value,
                                  ),
                                );
                                if (r) setSelectedRound(r.id);
                                setBank(
                                  r
                                    ? "rounds"
                                    : scenario.reserves.some(
                                          (q) => q.id === event.target.value,
                                        )
                                      ? "reserves"
                                      : "tieBreakers",
                                );
                              }}
                            >
                              {scenario.rounds.map((r) => (
                                <optgroup key={r.id} label={r.title}>
                                  {r.questions.map((q) => (
                                    <option key={q.id} value={q.id}>
                                      {q.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                              <optgroup label="Резерв">
                                {scenario.reserves.map((q) => (
                                  <option key={q.id} value={q.id}>
                                    {q.label}
                                  </option>
                                ))}
                              </optgroup>
                              <optgroup label="Для ничьей">
                                {scenario.tieBreakers.map((q) => (
                                  <option key={q.id} value={q.id}>
                                    {q.label}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                          </label>
                          <button
                            className="production-button"
                            disabled={!question}
                            onClick={() => {
                              editQuestion({ mediaId: currentMedia.id });
                              notify(
                                "Запись выбрана. Сохраните параметры в задании.",
                              );
                            }}
                          >
                            Привязать эту запись
                          </button>
                        </div>
                      )}
                      {currentMedia.kind === "audio" ? (
                        <AudioEditor
                          client={client}
                          media={currentMedia}
                          question={question}
                          onMetadata={(updated) =>
                            setMedia((list) =>
                              list.map((m) =>
                                m.id === updated.id ? updated : m,
                              ),
                            )
                          }
                          onSave={async (updated) => {
                            const copy = structuredClone(scenario);
                            for (const r of copy.rounds)
                              r.questions = r.questions.map((q) =>
                                q.id === updated.id ? updated : q,
                              );
                            copy.reserves = copy.reserves.map((q) =>
                              q.id === updated.id ? updated : q,
                            );
                            copy.tieBreakers = copy.tieBreakers.map((q) =>
                              q.id === updated.id ? updated : q,
                            );
                            await save(copy);
                          }}
                        />
                      ) : (
                        <MediaPreview client={client} media={currentMedia} />
                      )}
                    </>
                  ) : (
                    <div className="production-media-empty">
                      <div aria-hidden="true">♫</div>
                      <h2>Звук начинается здесь.</h2>
                      <p>
                        Выберите запись слева. Настоящая волна, точный старт,
                        пять фрагментов и громкость — в одном рабочем окне.
                      </p>
                      <button
                        className="production-button primary"
                        onClick={() => uploadInput.current?.click()}
                      >
                        Загрузить первую запись
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {section === "teams" && (
            <div className="production-teams-editor">
              {view.teams.map((team) => (
                <section className="production-panel" key={team.id}>
                  <div className="production-section-heading">
                    <h2>{team.name}</h2>
                    <strong className="production-big-score">
                      {team.score}
                    </strong>
                  </div>
                  <TeamEditor
                    team={team}
                    client={client}
                    notify={notify}
                    onUploaded={(record) =>
                      setMedia((list) => [
                        ...list.filter((m) => m.id !== record.id),
                        record,
                      ])
                    }
                  />
                  <h3>Участники и капитан</h3>
                  <div className="production-member-list">
                    {team.members.map((member) => (
                      <div key={member.id}>
                        <span
                          className={
                            member.connected
                              ? "production-ok"
                              : "production-warn"
                          }
                        >
                          ●
                        </span>
                        <div>
                          <strong>{member.name}</strong>
                          <small>
                            {member.id === team.captainId
                              ? "Капитан"
                              : "Зритель команды"}{" "}
                            · {member.connected ? "в сети" : "нет связи"}
                          </small>
                        </div>
                        {member.id !== team.captainId && (
                          <button
                            className="production-mini-button"
                            onClick={() =>
                              void command({
                                type: "assignCaptain",
                                teamId: team.id,
                                memberId: member.id,
                              })
                            }
                          >
                            Сделать капитаном
                          </button>
                        )}
                        <button
                          className="production-icon-button danger-text"
                          title="Отозвать доступ участника"
                          onClick={async () => {
                            if (
                              !confirm(
                                `Отозвать доступ участника ${member.name}?`,
                              )
                            )
                              return;
                            try {
                              await client.request("/api/admin/revoke", {
                                method: "POST",
                                ...json({ memberId: member.id }),
                              });
                              notify("Доступ отозван.");
                            } catch (e) {
                              notify(
                                e instanceof Error
                                  ? e.message
                                  : "Не удалось отозвать доступ.",
                                true,
                              );
                            }
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    {team.members.length === 0 && (
                      <p className="production-help">
                        Никто ещё не подключился. Покажите QR-код на телевизоре.
                      </p>
                    )}
                  </div>
                  <div className="production-team-stats">
                    <span>
                      {counted(
                        team.correctAnswers,
                        "правильный ответ",
                        "правильных ответа",
                        "правильных ответов",
                      )}
                    </span>
                    <span>
                      {team.fastestBuzz === null
                        ? "Скорость ещё не измерена"
                        : `Самый быстрый сигнал: ${formatNumber(team.fastestBuzz / 1000)} с`}
                    </span>
                  </div>
                </section>
              ))}
            </div>
          )}

          {section === "settings" && (
            <div className="production-settings-grid">
              <section className="production-panel">
                <h2>Сценарий и темп</h2>
                <div className="production-form-grid">
                  <label className="full">
                    Название шоу
                    <input
                      value={scenario.title}
                      onChange={(event) =>
                        update((copy) => {
                          copy.title = event.target.value;
                        })
                      }
                    />
                  </label>
                  <label>
                    Дата
                    <input
                      type="date"
                      value={scenario.date}
                      onChange={(event) =>
                        update((copy) => {
                          copy.date = event.target.value;
                        })
                      }
                    />
                  </label>
                  <label>
                    План, минут
                    <input
                      type="number"
                      min="15"
                      max="120"
                      value={scenario.settings.durationMinutes}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.durationMinutes = Number(
                            event.target.value,
                          );
                        })
                      }
                    />
                  </label>
                  {(
                    [
                      ["answerSeconds", "Время на устный ответ, с"],
                      ["countdownSeconds", "Обратный отсчёт, с"],
                      ["breakSeconds", "Перерыв между раундами, с"],
                      ["revealSeconds", "Показ ответа в автопилоте, с"],
                    ] as const
                  ).map(([field, title]) => (
                    <label key={field}>
                      {title}
                      <input
                        type="number"
                        min="1"
                        max="600"
                        value={scenario.settings[field]}
                        onChange={(event) =>
                          update((copy) => {
                            copy.settings[field] = Number(event.target.value);
                          })
                        }
                      />
                    </label>
                  ))}
                  <label className="production-checkbox full">
                    <input
                      type="checkbox"
                      checked={scenario.settings.abilities}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.abilities = event.target.checked;
                        })
                      }
                    />
                    Три способности для каждой команды
                  </label>
                  <label className="production-checkbox full">
                    <input
                      type="checkbox"
                      checked={scenario.settings.golden}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.golden = event.target.checked;
                        })
                      }
                    />
                    Одно случайное золотое задание
                  </label>
                  <label className="production-checkbox full">
                    <input
                      type="checkbox"
                      checked={scenario.settings.autopilot}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.autopilot = event.target.checked;
                        })
                      }
                    />
                    Полуавтоматический режиссёр
                  </label>
                  <p className="production-help full">
                    Автопилот ведёт таймеры и переходы. Правильность устных
                    ответов всегда решают ведущие. Пауза прерывает
                    автоматическое движение сразу.
                  </p>
                  <label className="production-checkbox full">
                    <input
                      type="checkbox"
                      checked={scenario.settings.lowGraphics}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.lowGraphics = event.target.checked;
                        })
                      }
                    />
                    Пониженная графическая нагрузка
                  </label>
                  <label className="full">
                    Интенсивность движения{" "}
                    {Math.round(scenario.settings.motion * 100)}%
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.1"
                      value={scenario.settings.motion}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.motion = Number(event.target.value);
                        })
                      }
                    />
                  </label>
                </div>
              </section>
              <div>
                <section className="production-panel">
                  <h2>Звуковой микшер</h2>
                  <div className="production-mixer">
                    {(
                      [
                        ["musicVolume", "Музыка заданий"],
                        ["effectsVolume", "Игровые сигналы"],
                        ["ambienceVolume", "Атмосфера"],
                        ["transitionsVolume", "Переходы"],
                        ["finaleVolume", "Финальная церемония"],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field}>
                        <span>{label}</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.01"
                          value={scenario.settings[field]}
                          onChange={(event) =>
                            update((copy) => {
                              copy.settings[field] = Number(event.target.value);
                            })
                          }
                        />
                        <output>
                          {Math.round(scenario.settings[field] * 100)}%
                        </output>
                      </label>
                    ))}
                  </div>
                  <p className="production-help">
                    Громкость исходной записи настраивается отдельно в
                    аудиоредакторе. Музыка заданий идёт только с ТВ.
                  </p>
                </section>
                <section className="production-panel">
                  <h2>Клавиши ведущего</h2>
                  <div className="production-form-grid">
                    {[
                      ["next", "Следующий шаг", "Space"],
                      ["pause", "Пауза", "KeyP"],
                      ["correct", "Принять ответ", "KeyY"],
                      ["wrong", "Отклонить ответ", "KeyN"],
                    ].map(([id, title, fallback]) => (
                      <label key={id}>
                        {title}
                        <input
                          value={scenario.settings.hotkeys[id] || fallback}
                          onKeyDown={(event) => {
                            if (event.key === "Tab") return;
                            event.preventDefault();
                            update((copy) => {
                              copy.settings.hotkeys[id] = event.code;
                            });
                          }}
                          readOnly
                          aria-label={`Назначить клавишу: ${title}`}
                        />
                      </label>
                    ))}
                  </div>
                  <p className="production-help">
                    Нажмите поле и нужную клавишу. Во время ввода текста
                    сочетания не выполняются.
                  </p>
                </section>
                <section className="production-panel">
                  <h2>Праздничные действия</h2>
                  <label className="production-field">
                    Каждое действие — с новой строки
                    <textarea
                      rows={5}
                      value={scenario.settings.holidayActions.join("\n")}
                      onChange={(event) =>
                        update((copy) => {
                          copy.settings.holidayActions = event.target.value
                            .split("\n")
                            .filter(Boolean);
                        })
                      }
                    />
                  </label>
                  <p className="production-help">
                    Пусть действия будут короткими и добровольными. Пустой
                    список отключает их.
                  </p>
                </section>
              </div>
              <div className="production-settings-save">
                <button
                  className="production-button primary"
                  disabled={saving}
                  onClick={async () => {
                    try {
                      await save();
                      await command({
                        type: "setSettings",
                        settings: scenario.settings,
                      });
                    } catch {
                      /* save shows the error. */
                    }
                  }}
                >
                  Сохранить и применить настройки
                </button>
              </div>
            </div>
          )}

          {section === "backups" && (
            <div className="production-backups-grid">
              <section className="production-panel">
                <h2>Резервная копия состояния</h2>
                <p className="production-help">
                  Включает игровой ход и текущие результаты. Перед
                  восстановлением проверьте, что ведущие поставили шоу на паузу.
                </p>
                <button
                  className="production-button primary"
                  onClick={async () => {
                    try {
                      const backup = await client.request<Backup>(
                        "/api/admin/backup",
                        { method: "POST" },
                      );
                      setBackups((list) => [backup, ...list]);
                      notify("Резервная копия создана.");
                    } catch (e) {
                      notify(
                        e instanceof Error ? e.message : "Копия не создана.",
                        true,
                      );
                    }
                  }}
                >
                  Создать резервную копию
                </button>
                <div className="production-backup-list">
                  {backups.map((backup) => (
                    <div key={backup.id}>
                      <span>
                        {new Date(backup.at).toLocaleString("ru-RU", {
                          timeZone: "Europe/Moscow",
                        })}
                      </span>
                      <button
                        className="production-button"
                        onClick={async () => {
                          if (
                            !confirm(
                              "Восстановить эту копию? Текущее состояние будет заменено.",
                            )
                          )
                            return;
                          try {
                            await client.request("/api/admin/restore", {
                              method: "POST",
                              ...json({ id: backup.id }),
                            });
                            notify("Состояние восстановлено.");
                            await refresh();
                          } catch (e) {
                            notify(
                              e instanceof Error
                                ? e.message
                                : "Не удалось восстановить копию.",
                              true,
                            );
                          }
                        }}
                      >
                        Восстановить
                      </button>
                    </div>
                  ))}
                  {!backups.length && (
                    <p className="production-help">
                      Ручных копий пока нет. Сервер сохраняет ход игры после
                      существенных событий.
                    </p>
                  )}
                </div>
              </section>
              <section className="production-panel">
                <h2>Перенести шоу на другой ноутбук</h2>
                <p className="production-help">
                  JSON содержит сценарий и настройки. Полный ZIP дополнительно
                  включает медиатеку. Не публикуйте пакет с личными записями в
                  открытом доступе.
                </p>
                <p className="production-help">
                  Для переноса текущего счёта и хода игры сохраните ещё и игру
                  JSON. На другом компьютере сначала импортируйте ZIP с
                  записями, затем восстановите игру JSON.
                </p>
                <div className="production-export-actions">
                  <button
                    className="production-button primary"
                    onClick={async () => {
                      try {
                        const snapshot = await client.request<unknown>(
                          "/api/admin/snapshot",
                        );
                        download(
                          new Blob([JSON.stringify(snapshot, null, 2)], {
                            type: "application/json",
                          }),
                          "new-year-battle-saved-game.json",
                        );
                        notify(
                          "Игра сохранена: сценарий, счёт и текущий ход. Медиа переносятся отдельным ZIP-пакетом.",
                        );
                      } catch (error) {
                        notify(
                          error instanceof Error
                            ? error.message
                            : "Не удалось сохранить игру.",
                          true,
                        );
                      }
                    }}
                  >
                    Сохранить игру JSON
                  </button>
                  <button
                    className="production-button"
                    onClick={() => snapshotInput.current?.click()}
                  >
                    Восстановить игру JSON
                  </button>
                  <button
                    className="production-button"
                    onClick={() => void exportScenario()}
                  >
                    Экспортировать сценарий JSON
                  </button>
                  <button
                    className="production-button"
                    onClick={() => importInput.current?.click()}
                  >
                    Импортировать сценарий JSON
                  </button>
                  <button
                    className="production-button primary"
                    onClick={async () => {
                      try {
                        const blob =
                          await client.request<Blob>("/api/admin/package");
                        download(blob, "new-year-battle-media.zip");
                        notify("Медиапакет экспортирован.");
                      } catch (e) {
                        notify(
                          e instanceof Error
                            ? e.message
                            : "Пакет не экспортирован.",
                          true,
                        );
                      }
                    }}
                  >
                    Скачать полный медиапакет ZIP
                  </button>
                  <button
                    className="production-button"
                    onClick={() => packageInput.current?.click()}
                  >
                    Импортировать медиапакет ZIP
                  </button>
                </div>
                <input
                  hidden
                  ref={snapshotInput}
                  type="file"
                  accept="application/json,.json"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    if (
                      !confirm(
                        "Восстановить сохранённую игру? Сценарий, счёт и текущий ход будут заменены. Перед восстановлением поставьте шоу на паузу.",
                      )
                    ) {
                      event.currentTarget.value = "";
                      return;
                    }
                    try {
                      if (file.size > 2 * 1024 * 1024)
                        throw new Error(
                          "Файл сохранения должен быть меньше 2 МБ.",
                        );
                      const snapshot = JSON.parse(await file.text());
                      await client.request("/api/admin/snapshot", {
                        method: "POST",
                        ...json({ snapshot }),
                      });
                      await refresh();
                      notify(
                        "Игра восстановлена. Проверьте сцену, команды и звук, затем продолжите шоу.",
                      );
                    } catch (error) {
                      notify(
                        error instanceof Error
                          ? error.message
                          : "Не удалось восстановить игру.",
                        true,
                      );
                    } finally {
                      if (snapshotInput.current)
                        snapshotInput.current.value = "";
                    }
                  }}
                />
                <input
                  hidden
                  ref={importInput}
                  type="file"
                  accept="application/json,.json"
                  onChange={(event) =>
                    void importScenario(event.target.files?.[0])
                  }
                />
                <input
                  hidden
                  ref={packageInput}
                  type="file"
                  accept="application/zip,.zip"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    if (
                      !confirm(
                        "Импортировать полный медиапакет? Сценарий будет заменён. Текущие записи сохранятся, если они не заменяются пакетом.",
                      )
                    ) {
                      event.currentTarget.value = "";
                      return;
                    }
                    const form = new FormData();
                    form.append("file", file);
                    try {
                      await client.request("/api/admin/package", {
                        method: "POST",
                        body: form,
                      });
                      await refresh();
                      notify("Медиапакет проверен и импортирован.");
                    } catch (e) {
                      notify(
                        e instanceof Error
                          ? e.message
                          : "Медиапакет не импортирован.",
                        true,
                      );
                    } finally {
                      if (packageInput.current) packageInput.current.value = "";
                    }
                  }}
                />
              </section>
              <section className="production-panel full">
                <h2>История мероприятий</h2>
                {history.length ? (
                  <table className="production-table">
                    <thead>
                      <tr>
                        <th>Название</th>
                        <th>Дата</th>
                        <th>Команд</th>
                        <th>Итог</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((item) => (
                        <tr key={item.id}>
                          <td>{item.title}</td>
                          <td>
                            {new Date(item.startedAt).toLocaleString("ru-RU", {
                              timeZone: "Europe/Moscow",
                            })}
                          </td>
                          <td>{Object.keys(item.scores).length}</td>
                          <td>
                            {Array.isArray(item.scores)
                              ? item.scores
                                  .map((s) => `${s.name}: ${s.score}`)
                                  .join(" / ")
                              : Object.values(item.scores).join(" / ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="production-help">
                    Завершённых мероприятий пока нет. Результаты текущей игры
                    попадут сюда после финала.
                  </p>
                )}
              </section>
              <section className="production-panel production-danger-zone full">
                <div>
                  <h2>Начать новую игру</h2>
                  <p>
                    Счёт и текущий ход будут сброшены. Сценарий и записи
                    останутся. Сначала сделайте резервную копию.
                  </p>
                </div>
                <button
                  className="production-button danger"
                  onClick={() => {
                    if (
                      confirm("Сбросить текущую игру и баллы всех трёх команд?")
                    )
                      void command({ type: "reset" });
                  }}
                >
                  Сбросить игру
                </button>
              </section>
            </div>
          )}
        </>
      )}
      {contextMenu && (
        <div
          role="menu"
          className="production-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            role="menuitem"
            onClick={() => {
              cloneQuestion(contextMenu.id);
              setContextMenu(null);
            }}
          >
            Дублировать задание
          </button>
          <button
            role="menuitem"
            onClick={() => {
              update((copy) => {
                copy.rounds.forEach((r) =>
                  r.questions.forEach((q) => {
                    if (q.id === contextMenu.id) q.enabled = !q.enabled;
                  }),
                );
              });
              setContextMenu(null);
            }}
          >
            Включить / выключить
          </button>
          <button
            role="menuitem"
            className="danger-text"
            onClick={() => {
              deleteQuestion(contextMenu.id);
              setContextMenu(null);
            }}
          >
            Удалить задание
          </button>
        </div>
      )}
    </ProductionShell>
  );
}

function TeamEditor({
  team,
  client,
  notify,
  onUploaded,
}: {
  team: GameView["teams"][number];
  client: ShowClient;
  notify: (message: string, error?: boolean) => void;
  onUploaded: (record: MediaRecord) => void;
}) {
  const [name, setName] = useState(team.name);
  const [color, setColor] = useState(team.color);
  const [emblem, setEmblem] = useState(team.emblem);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setName(team.name);
    setColor(team.color);
    setEmblem(team.emblem);
  }, [team.name, team.color, team.emblem]);
  return (
    <>
      <div className="production-avatar-field">
        {team.avatarId && (
          <TeamAvatar client={client} id={team.avatarId} name={team.name} />
        )}
        <button
          className="production-button"
          disabled={avatarBusy}
          onClick={() => avatarInput.current?.click()}
        >
          {avatarBusy
            ? "Загрузка изображения…"
            : team.avatarId
              ? "Заменить аватар команды"
              : "Загрузить аватар команды"}
        </button>
        <input
          hidden
          ref={avatarInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setAvatarBusy(true);
            try {
              if (file.size > 8 * 1024 * 1024)
                throw new Error("Изображение должно быть меньше 8 МБ.");
              const form = new FormData();
              form.append("file", file);
              const record = await client.request<MediaRecord>("/api/avatar", {
                method: "POST",
                body: form,
              });
              const result = await client.command({
                type: "setTeam",
                teamId: team.id,
                avatarId: record.id,
              });
              if (!result.ok)
                throw new Error(result.error || "Аватар не применён.");
              onUploaded(record);
              notify("Аватар команды обновлён.");
            } catch (error) {
              notify(
                error instanceof Error
                  ? error.message
                  : "Не удалось загрузить аватар.",
                true,
              );
            } finally {
              setAvatarBusy(false);
              if (avatarInput.current) avatarInput.current.value = "";
            }
          }}
        />
      </div>
      <div className="production-team-form">
        <label>
          Название
          <input
            value={name}
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Цвет
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <label>
          Эмблема
          <select value={emblem} onChange={(e) => setEmblem(e.target.value)}>
            <option value="diamond">Кристалл</option>
            <option value="citrus">Мандарин</option>
            <option value="midnight">Полночь</option>
            <option value="star">Звезда</option>
            <option value="bolt">Молния</option>
            <option value="wave">Волна</option>
            <option value="mountain">Горы</option>
            <option value="orbit">Орбита</option>
          </select>
        </label>
        <button
          className="production-button"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              const result = await client.command({
                type: "setTeam",
                teamId: team.id,
                name,
                color,
                emblem,
              });
              notify(
                result.ok
                  ? "Команда обновлена."
                  : result.error || "Не удалось обновить команду.",
                !result.ok,
              );
            } catch (error) {
              notify(
                error instanceof Error
                  ? error.message
                  : "Не удалось обновить команду.",
                true,
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Сохранение…" : "Сохранить команду"}
        </button>
      </div>
    </>
  );
}
function TeamAvatar({
  client,
  id,
  name,
}: {
  client: ShowClient;
  id: string;
  name: string;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    setUrl("");
    void fetch(client.mediaUrl(id), {
      signal: abort.signal,
      headers: client.getToken()
        ? { Authorization: `Bearer ${client.getToken()}` }
        : {},
    })
      .then((response) => {
        if (!response.ok) throw new Error("Аватар недоступен.");
        return response.blob();
      })
      .then((blob) => {
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [client, id]);
  return url ? <img src={url} alt={`Аватар команды «${name}»`} /> : null;
}
function MediaPreview({
  client,
  media,
}: {
  client: ShowClient;
  media: MediaRecord;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    setUrl("");
    setError("");
    void fetch(client.mediaUrl(media.id), {
      signal: abort.signal,
      headers: client.getToken()
        ? { Authorization: `Bearer ${client.getToken()}` }
        : undefined,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Файл недоступен.");
        return response.blob();
      })
      .then((blob) => {
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : "Не удалось открыть файл.");
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [client, media.id]);
  return (
    <section className="production-media-preview">
      <h2>{media.name}</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : url ? (
        media.kind === "image" ? (
          <img src={url} alt={media.name} />
        ) : (
          <video src={url} controls preload="metadata" />
        )
      ) : (
        <p>Открываем файл…</p>
      )}
    </section>
  );
}

function readyQuestion(
  question: Question,
  media: MediaRecord[],
  rehearsal = false,
) {
  if (question.kind === "quote" && !question.mediaId)
    return Boolean(question.phrase?.trim());
  if (rehearsal && !question.mediaId) return true;
  const record = media.find(
    (m) => m.id === question.mediaId && m.kind === "audio" && m.valid,
  );
  return Boolean(
    record?.duration &&
    question.start >= 0 &&
    question.start + Math.max(...question.durations) * question.playbackRate <=
      record.duration + 0.02,
  );
}
function editorProblem(scenario: Scenario): string | null {
  if (!scenario.title.trim()) return "Укажите название шоу.";
  if (!scenario.rounds.length) return "Добавьте хотя бы один раунд.";
  if (!scenario.tieBreakers.length)
    return "Оставьте хотя бы одно задание для ничьей.";
  for (const round of scenario.rounds) {
    if (!round.title.trim()) return "Укажите название каждого раунда.";
    if (!round.questions.length)
      return `В раунде «${round.title}» нет заданий. Добавьте задание или удалите пустой раунд.`;
    if (!round.instructions.some((rule) => rule.trim()))
      return `Добавьте короткие правила раунда «${round.title}».`;
  }
  for (const q of [
    ...scenario.rounds.flatMap((r) => r.questions),
    ...scenario.reserves,
    ...scenario.tieBreakers,
  ]) {
    if (!q.label.trim() || !q.answer.trim())
      return `Заполните подпись и правильный ответ задания «${q.label || "Новое задание"}».`;
    if (q.kind === "quote" && !q.phrase?.trim())
      return `Добавьте фразу в задание «${q.label}».`;
    if (
      !q.durations.length ||
      q.durations.some(
        (duration, i) =>
          !Number.isFinite(duration) ||
          duration <= 0 ||
          (i > 0 && duration <= q.durations[i - 1]),
      )
    )
      return `В задании «${q.label}» длительности должны быть положительными и возрастать.`;
  }
  return null;
}
