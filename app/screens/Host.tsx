import ResetGame from "../components/ResetGame";
import { phoneLink } from '../lib/join-link';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
const ScenarioBrowser = lazy(() => import("../components/ScenarioBrowser"));
import type {
  Actor,
  AuthSession,
  GameCommand,
  GameView,
  Phase,
  ShowClient,
} from "../../shared/model";
import ProductionShell, {
  ProductionEmpty,
} from "../components/ProductionShell";
import { captains, points, words } from "../lib/russian";

interface Props {
  client: ShowClient;
  view: GameView | null;
  actor: Actor | null;
}
const labels: Record<Phase, string> = {
  intro: "Заставка",
  lobby: "Подключение команд",
  rules: "Общие правила",
  countdown: "Обратный отсчёт",
  "round-intro": "Правила раунда",
  "question-ready": "Фрагмент подготовлен",
  playing: "Запускаем фрагмент",
  "buzz-open": "Можно отвечать",
  answering: "Команда отвечает",
  correct: "Ответ принят",
  wrong: "Неверный ответ",
  reveal: "Раскрытие ответа",
  "question-results": "Результаты вопроса",
  "round-results": "Итоги раунда",
  break: "Перерыв",
  "final-countdown": "Перед объявлением",
  nominations: "Номинации",
  "podium-third": "Третье место",
  "podium-second": "Второе место",
  winner: "Победители",
  results: "Итоги шоу",
  paused: "Пауза",
  "technical-pause": "Техническая пауза",
};
export function nextAction(
  view: GameView,
): { label: string; command: GameCommand; hint: string } | null {
  switch (view.phase) {
    case "intro":
      return {
        label: "Перейти к командам",
        command: { type: "skipIntro" },
        hint:
          view.mode === "rehearsal"
            ? "Виртуальные команды уже готовы. Можно открыть их контроллеры в симуляторе и пройти игру с разных вкладок."
            : "Участники подключаются по QR-коду на телевизоре.",
      };
    case "lobby":
      return {
        label: "Объяснить правила",
        command: { type: "start" },
        hint: "Проверьте, что готовы все три команды. Затем коротко объясните механику.",
      };
    case "rules":
      return {
        label: "Начать обратный отсчёт",
        command: { type: "next" },
        hint: "Узнали — капитан нажимает кнопку, команда отвечает вслух. Ведущий принимает ответ, баллы начисляются автоматически.",
      };
    case "countdown":
      return {
        label: "Представить первый раунд",
        command: { type: "next" },
        hint: "Дождитесь обратного отсчёта или продолжите вручную.",
      };
    case "round-intro":
      return {
        label: "Подготовить первое задание",
        command: { type: "next" },
        hint: "Прочитайте три правила текущего раунда. Убедитесь, что все поняли, что нужно назвать.",
      };
    case "question-ready":
      return {
        label:
          view.question?.kind === "quote" && !view.privateQuestion?.mediaId
            ? view.hintIndex
              ? "Показать подсказку"
              : "Показать первое слово"
            : "Включить фрагмент",
        command: { type: "play" },
        hint:
          view.question?.kind === "quote" && !view.privateQuestion?.mediaId
            ? "Слова появятся на телевизоре. Команды могут нажимать буззер."
            : "Звук идёт только на телевизоре. Буззеры откроются вместе с воспроизведением.",
      };
    case "playing":
      return null;
    case "buzz-open":
      if (
        view.hintIndex >=
        Math.min(4, (view.privateQuestion?.durations.length ?? 5) - 1)
      )
        return {
          label: "Раскрыть ответ",
          command: { type: "reveal" },
          hint: "Это последняя подсказка. Дайте командам несколько секунд; затем покажите ответ, если никто не узнал.",
        };
      return {
        label: "Открыть следующую подсказку",
        command: { type: "hint" },
        hint: "Если никто не узнал, увеличьте фрагмент или откройте следующее слово.",
      };
    case "answering":
      return null;
    case "correct":
      return {
        label: "Раскрыть правильный ответ",
        command: { type: "next" },
        hint: "Баллы уже начислены один раз. Дайте команде короткий момент победы.",
      };
    case "wrong":
      return {
        label: "Дать ответить другим",
        command: { type: "next" },
        hint: "Ошибившаяся команда ждёт следующей подсказки. Остальные продолжают.",
      };
    case "reveal":
      return {
        label: "Следующее задание",
        command: { type: "next" },
        hint: "После последнего задания откроются итоги раунда.",
      };
    case "question-results":
      return {
        label: "Продолжить шоу",
        command: { type: "next" },
        hint: "Смотрим, как изменился счёт. Дальше шоу продолжится само.",
      };
    case "round-results":
      return {
        label: "Продолжить шоу",
        command: { type: "next" },
        hint: "Объявите победителя раунда и праздничное действие. Дальше — перерыв или финал.",
      };
    case "break":
      return {
        label: "Представить следующий раунд",
        command: { type: "next" },
        hint: "Команды готовы? Начните с короткого объяснения нового формата.",
      };
    case "paused":
    case "technical-pause":
      return {
        label: "Продолжить с этого места",
        command: { type: "resume" },
        hint: "Счёт и текущий вопрос сохранены.",
      };
    case "final-countdown":
      return {
        label: "Показать номинации",
        command: { type: "next" },
        hint: "Дайте залу почувствовать паузу перед результатами.",
      };
    case "nominations":
      return {
        label: "Объявить третье место",
        command: { type: "next" },
        hint: "Номинации рассчитаны по реальным игровым событиям.",
      };
    case "podium-third":
      return {
        label: "Объявить второе место",
        command: { type: "next" },
        hint: "Поздравьте команду и дайте ей аплодисменты.",
      };
    case "podium-second":
      return {
        label: "Объявить победителей",
        command: { type: "next" },
        hint: "Это главный акцент вечера. Сделайте короткую паузу.",
      };
    case "winner":
      return {
        label: "Показать общий итог",
        command: { type: "next" },
        hint: "Участники смогут сохранить итоговую карточку.",
      };
    case "results":
      return null;
  }
}
const phaseChoices: Phase[] = [
  "intro",
  "lobby",
  "rules",
  "round-intro",
  "break",
  "technical-pause",
];

export default function Host({ client, view, actor }: Props) {
  const [advanced, setAdvanced] = useState(false);
  const [section, setSection] = useState("live");
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tvUrl, setTvUrl] = useState("");
  const [previewPhase, setPreviewPhase] = useState<Phase>("round-intro");
  const [now, setNow] = useState(Date.now());
  const [scoreTeam, setScoreTeam] = useState("");
  const [scoreDelta, setScoreDelta] = useState(1);
  const pending = useRef(false);
  const previewClient = useRef<ShowClient | null>(null);
  const clockOffset = useRef(0);
  useEffect(() => {
    if (view) clockOffset.current = view.health.serverTime - Date.now();
  }, [view?.health.serverTime]);
  const action = useCallback(
    async (command: GameCommand) => {
      if (pending.current) return;
      pending.current = true;
      const started = performance.now();
      setBusy(true);
      try {
        const result = await client.command(command);
        setError(!result.ok);
        setMessage(
          result.ok
            ? "Команда выполнена."
            : result.error ||
                "Команда не выполнена. Проверьте текущее состояние шоу.",
        );
      } catch (e) {
        setError(true);
        setMessage(e instanceof Error ? e.message : "Нет связи с сервером.");
      } finally {
        const remaining = 250 - (performance.now() - started);
        if (remaining > 0)
          await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        pending.current = false;
        setBusy(false);
      }
    },
    [client],
  );
  useEffect(() => {
    if (!view?.deadline || ["paused", "technical-pause"].includes(view.phase))
      return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [view?.deadline, view?.phase]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        !view ||
        busy ||
        /INPUT|TEXTAREA|SELECT|BUTTON/.test(
          (event.target as HTMLElement).tagName,
        ) ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.repeat
      )
        return;
      const key = event.code;
      const shortcuts = view.settings.hotkeys;
      if (!advanced && key === "Space") {
        if (view.phase === "results") return;
        event.preventDefault();
        void action(
          (view.phase === "intro" || view.phase === "lobby") &&
            view.startedAt === null
            ? { type: "start" }
            : view.phase === "paused" || view.phase === "technical-pause"
              ? { type: "resume" }
              : !view.settings.autopilot
                ? { type: "autopilot", enabled: true }
                : { type: "pause" },
        );
        return;
      }
      if (
        !advanced &&
        ![
          shortcuts.pause || "KeyP",
          shortcuts.correct || "KeyY",
          shortcuts.wrong || "KeyN",
        ].includes(key)
      )
        return;
      if (key === (shortcuts.pause || "KeyP")) {
        event.preventDefault();
        void action({
          type:
            view.phase === "paused" || view.phase === "technical-pause"
              ? "resume"
              : "pause",
        });
        return;
      }
      if (
        key === (shortcuts.play || "Space") &&
        ["question-ready", "buzz-open", "wrong", "correct", "reveal"].includes(
          view.phase,
        )
      ) {
        event.preventDefault();
        void action({ type: "play" });
        return;
      }
      if (key === (shortcuts.next || "ArrowRight")) {
        const next = nextAction(view);
        if (next) {
          event.preventDefault();
          void action(next.command);
        }
        return;
      }
      if (key === (shortcuts.correct || "KeyY") && view.phase === "answering") {
        event.preventDefault();
        void action({ type: "answer", correct: true });
        return;
      }
      if (key === (shortcuts.wrong || "KeyN") && view.phase === "answering") {
        event.preventDefault();
        void action({ type: "answer", correct: false });
        return;
      }
      if (
        key === (shortcuts.hint || "KeyH") &&
        ["question-ready", "buzz-open", "wrong"].includes(view.phase) &&
        view.hintIndex <
          Math.min(4, (view.privateQuestion?.durations.length ?? 5) - 1)
      ) {
        event.preventDefault();
        void action({ type: "hint" });
        return;
      }
      if (key === (shortcuts.undo || "KeyZ")) {
        event.preventDefault();
        void action({ type: "undo" });
      }
    };
    addEventListener("keydown", handler);
    return () => removeEventListener("keydown", handler);
  }, [view, busy, action, advanced]);
  const openTV = useCallback(
    async (showMessage = true) => {
      try {
        const session = await client.request<AuthSession>("/api/tv-session", {
          method: "POST",
        });
        const url = new URL(location.href);
        url.hash = `/tv?token=${encodeURIComponent(session.token)}&server=${encodeURIComponent(client.getServerUrl())}`;
        setTvUrl(url.href);
        if (showMessage)
          setMessage(
            "Предпросмотр создан. Откройте ТВ отдельно и включите на нём звук одним нажатием.",
          );
        setError(false);
      } catch (e) {
        setMessage(
          e instanceof Error ? e.message : "Не удалось создать ТВ-сессию.",
        );
        setError(true);
      }
    },
    [client],
  );
  useEffect(() => {
    if (
      !view ||
      !actor ||
      !["admin", "host"].includes(actor.role) ||
      previewClient.current === client
    )
      return;
    previewClient.current = client;
    void openTV(false);
  }, [view?.id, actor?.role, client, openTV]);
  const sortedTeams = useMemo(
    () => (view ? [...view.teams].sort((a, b) => b.score - a.score) : []),
    [view],
  );
  if (!view || !actor || !["admin", "host"].includes(actor.role))
    return <ProductionEmpty />;
  const next = nextAction(view);
  const question = view.question ? view.privateQuestion : null;
  const answering = view.teams.find((team) => team.id === view.capturedTeamId);
  const remaining =
    view.deadline && !["paused", "technical-pause"].includes(view.phase)
      ? Math.max(
          0,
          Math.ceil((view.deadline - now - clockOffset.current) / 1000),
        )
      : null;
  const online = client.getConnection().status !== "offline";
  const canManual = [
    "question-ready",
    "playing",
    "buzz-open",
    "wrong",
    "answering",
  ].includes(view.phase);
  const controlsDisabled = busy || !online;
  const activeQuestion = [
    "question-ready",
    "playing",
    "buzz-open",
    "answering",
    "correct",
    "wrong",
    "reveal",
  ].includes(view.phase);
  const hostNotes =
    view.tieBreakerIndex !== null
      ? "Решающая частота: играют только команды с равным первым счётом. Один верный ответ приносит один решающий балл. Способности и множители не действуют."
      : view.scenario?.rounds[view.roundIndex]?.hostNotes;
  const playBlocked =
    view.phase === "question-ready" &&
    (question?.kind !== "quote" || Boolean(question.mediaId)) &&
    (!view.question?.mediaReady || !view.audioReady);
  const blockedReason =
    view.phase === "lobby" && view.teams.some((team) => !team.ready)
      ? "Пока не все команды готовы. Капитаны могут подтвердить готовность на телефонах, а вы — в разделе «Команды и баллы»."
      : playBlocked
        ? !view.question?.mediaReady
          ? "Нужна проверенная запись. Добавьте её в медиатеку или пропустите задание."
          : "Ждём готовности звука на ТВ. Откройте телевизионный экран и нажмите «Включить звук»."
        : null;
  if (!advanced)
    return (
      <SimpleHost
        client={client}
        view={view}
        tvUrl={tvUrl}
        remaining={remaining}
        busy={controlsDisabled}
        error={error ? message : ""}
        onAction={action}
        onAdvanced={() => setAdvanced(true)}
        onOpenTV={() => void openTV()}
      />
    );
  return (
    <ProductionShell
      client={client}
      view={view}
      title="Пульт ведущего"
      subtitle={`${view.round?.title || "Ёлки, это баттл!"}${view.question ? ` / Задание ${view.questionIndex + 1} из ${view.round?.questionCount}` : ""}`}
      selected={section}
      onSelect={setSection}
      sections={[
        {
          id: "live",
          label: "В прямом эфире",
          icon: "◉",
          hint: "Текущий вопрос и решения",
        },
        {
          id: "production",
          label: "Режиссёрская",
          icon: "▣",
          hint: "Предпросмотр, эфир и сцены",
        },
        {
          id: "rundown",
          label: "План раунда",
          icon: "≡",
          hint: "Что сказать и что дальше",
        },
        { id: "teams", label: "Команды и баллы", icon: "◇" },
        { id: "events", label: "Журнал событий", icon: "◷" },
      ]}
      toolbar={
        <>
          <button
            className="production-button"
            onClick={() => setAdvanced(false)}
          >
            Простой пульт
          </button>
          <button
            className="production-button"
            disabled={controlsDisabled}
            onClick={() => void action({ type: "undo" })}
            title="Отменить последнее существенное действие"
          >
            Отменить
          </button>
          <button
            className={`production-button ${view.phase === "paused" ? "primary" : ""}`}
            disabled={controlsDisabled}
            onClick={() =>
              void action({
                type:
                  view.phase === "paused" || view.phase === "technical-pause"
                    ? "resume"
                    : "pause",
              })
            }
          >
            {view.phase === "paused" || view.phase === "technical-pause"
              ? "Продолжить"
              : "Ⅱ Пауза"}
          </button>
        </>
      }
    >
      {message && (
        <div
          className={`production-notice ${error ? "is-error" : ""}`}
          role="status"
        >
          {message}
          <button aria-label="Скрыть сообщение" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
      {(section === "live" || section === "production") && (
        <div className="production-live-grid">
          <div>
            <div className="production-section-heading">
              <h2>
                {section === "production"
                  ? "Эфир · зрительский экран"
                  : "Телевизионный экран"}
              </h2>
              <span className="production-phase-tag">{labels[view.phase]}</span>
            </div>
            <div className="production-tv-monitor">
              {tvUrl ? (
                <iframe
                  title="Реальный телевизионный предпросмотр"
                  src={`${tvUrl}&preview=1`}
                  allow="autoplay; fullscreen"
                />
              ) : (
                <div className="production-monitor-empty">
                  <svg viewBox="0 0 100 100" aria-hidden="true">
                    <path d="M43 0h14v34l27-23 10 10-26 27h32v14H66l23 26-10 10-27-26v28H38V66L12 89 2 79l26-27H0V38h34L11 12 21 2l27 26Z" />
                  </svg>
                  <h3>{view.round?.title || "Ёлки, это баттл!"}</h3>
                  <p>Подключите телевизионный экран к этому шоу</p>
                  <button
                    className="production-button"
                    onClick={() => void openTV()}
                  >
                    Показать большой экран
                  </button>
                </div>
              )}
            </div>
            <div className="production-monitor-footer">
              <span
                className={
                  view.health.tvConnected ? "production-ok" : "production-warn"
                }
              >
                {view.health.tvConnected ? "ТВ в сети" : "ТВ ещё не подключён"}
              </span>
              <span>
                {view.health.virtualTV
                  ? "Виртуальный эфир готов к симуляции"
                  : view.health.tvAudioReady
                    ? "Звуковой движок готов"
                    : "На ТВ нужно активировать звук"}
              </span>
              {tvUrl && (
                <a
                  className="production-text-link"
                  href={publicScreenLink(
                    tvUrl,
                    view.health.serverUrl || client.getServerUrl(),
                  )}
                  target="_blank"
                  rel="noopener"
                >
                  Открыть ТВ отдельно
                </a>
              )}
            </div>
            {section === "production" && (
              <div className="production-panel">
                <div className="production-section-heading">
                  <h2>Предпросмотр следующей сцены</h2>
                  <span>В эфир выходит только после переключения</span>
                </div>
                {tvUrl && (
                  <div className="production-tv-monitor production-preview-monitor">
                    <iframe
                      title={`Предпросмотр: ${labels[previewPhase]}`}
                      src={`${tvUrl}&preview=1&previewPhase=${encodeURIComponent(previewPhase)}`}
                    />
                  </div>
                )}
                <div className="production-preview-choice">
                  <span>{labels[previewPhase]}</span>
                  <select
                    aria-label="Следующая сцена"
                    value={previewPhase}
                    onChange={(event) =>
                      setPreviewPhase(event.target.value as Phase)
                    }
                  >
                    {phaseChoices.map((phase) => (
                      <option key={phase} value={phase}>
                        {labels[phase]}
                      </option>
                    ))}
                  </select>
                  <button
                    className="production-button primary"
                    disabled={controlsDisabled}
                    onClick={() =>
                      void action({ type: "scene", phase: previewPhase })
                    }
                  >
                    Вывести в эфир
                  </button>
                </div>
                <p className="production-help">
                  Переключение технических сцен не начисляет баллы. Для заданий
                  используйте обычный игровой ход.
                </p>
              </div>
            )}
            <section className="production-question">
              <div className="production-section-heading">
                <span>
                  {question
                    ? `Ответ только ведущим / ${question.kind === "quote" ? "Знакомая фраза" : "Аудиозадание"}`
                    : "Следующий шаг шоу"}
                </span>
                {view.golden && (
                  <strong className="production-golden">
                    Золотое задание ×2
                  </strong>
                )}
                {question && (
                  <strong>{points(view.question?.points ?? 0)}</strong>
                )}
              </div>
              <h2>{question?.answer || labels[view.phase]}</h2>
              {question?.alternatives.length ? (
                <p>Принимаем также: {question.alternatives.join("; ")}</p>
              ) : null}
              {question?.phrase && <blockquote>{question.phrase}</blockquote>}
              {question?.joker && (
                <p className="production-joker-note">
                  Личная подсказка «Джокера»: {question.joker}
                </p>
              )}
              {question && (
                <div className="production-hint-levels">
                  {(question?.durations || [3, 5, 8, 12, 18]).map(
                    (seconds, index) => (
                      <span
                        key={index}
                        className={
                          index === view.hintIndex
                            ? "is-current"
                            : index < view.hintIndex
                              ? "is-past"
                              : ""
                        }
                      >
                        {question?.kind === "quote" && !question.mediaId
                          ? index === 4
                            ? "Вся фраза"
                            : words(index + 1)
                          : `${String(seconds).replace(".", ",")} с`}
                        <small title="Без командных способностей">
                          {points(
                            view.tieBreakerIndex !== null
                              ? 1
                              : (question.pointsByHint?.[
                                  Math.min(
                                    index,
                                    (question.pointsByHint?.length ?? 1) - 1,
                                  )
                                ] ?? Math.max(1, 5 - index)) *
                                  Math.min(
                                    4,
                                    (view.round?.multiplier ?? 1) *
                                      (view.golden ? 2 : 1),
                                  ),
                          )}
                        </small>
                      </span>
                    ),
                  )}
                </div>
              )}
            </section>
            <section
              className="production-next-action"
              aria-label="Что делать дальше"
            >
              <div className="production-next-copy">
                <span>
                  Сейчас: {labels[view.phase]}
                  {remaining !== null ? ` / ${remaining} с` : ""}
                </span>
                <p>
                  {view.phase === "answering"
                    ? `${answering?.name || "Команда"} отвечает вслух. Примите узнаваемую формулировку или отклоните ответ.`
                    : next?.hint ||
                      (view.phase === "playing"
                        ? "Телевизор запускает фрагмент. Буззеры откроются после подтверждения звука."
                        : "Шоу завершено. Итоговые карточки доступны на экране результатов.")}
                </p>
              </div>
              {view.phase === "answering" ? (
                <div className="production-answer-buttons">
                  <button
                    className="production-button correct"
                    disabled={controlsDisabled}
                    onClick={() =>
                      void action({ type: "answer", correct: true })
                    }
                  >
                    ✓ Принять ответ
                  </button>
                  <button
                    className="production-button danger"
                    disabled={controlsDisabled}
                    onClick={() =>
                      void action({ type: "answer", correct: false })
                    }
                  >
                    × Отклонить
                  </button>
                </div>
              ) : next ? (
                <button
                  className="production-button primary production-next-button"
                  disabled={controlsDisabled || Boolean(blockedReason)}
                  onClick={() => void action(next.command)}
                >
                  {next.label}
                </button>
              ) : null}
            </section>
            {blockedReason && (
              <p className="production-blocked-reason" role="status">
                {blockedReason}
              </p>
            )}
            {view.phase === "round-intro" && view.round && (
              <section className="production-round-cue">
                <h3>Перед первым заданием скажите командам:</h3>
                <ol>
                  {view.round.instructions.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ol>
                {view.round.multiplier > 1 && (
                  <strong>
                    В этом раунде баллы удваиваются. Скажите об этом вслух.
                  </strong>
                )}
              </section>
            )}
            <div className="production-secondary-controls">
              <button
                className="production-button"
                disabled={
                  controlsDisabled ||
                  !question ||
                  ![
                    "question-ready",
                    "buzz-open",
                    "wrong",
                    "correct",
                    "reveal",
                  ].includes(view.phase) ||
                  (!view.audioReady &&
                    (question.kind !== "quote" || Boolean(question.mediaId)))
                }
                onClick={() => void action({ type: "play" })}
              >
                Повторить фрагмент
              </button>
              <button
                className="production-button"
                disabled={controlsDisabled || !question || !activeQuestion}
                onClick={() => void action({ type: "replay" })}
              >
                Переиграть задание
              </button>
              <button
                className="production-button"
                disabled={
                  controlsDisabled ||
                  !question ||
                  !activeQuestion ||
                  view.phase === "answering"
                }
                onClick={() => void action({ type: "reveal" })}
              >
                Раскрыть ответ
              </button>
              <button
                className="production-button"
                disabled={controlsDisabled || !question || !activeQuestion}
                onClick={() => void action({ type: "skip" })}
              >
                Пропустить
              </button>
              <button
                className="production-button"
                disabled={controlsDisabled}
                onClick={() => void action({ type: "special" })}
              >
                Праздничное действие
              </button>
            </div>
          </div>
          <aside>
            <section className="production-panel production-team-monitor">
              <div className="production-section-heading">
                <h2>Команды</h2>
                <span>{captains(view.health.captainCount)} в сети</span>
              </div>
              {view.teams.map((team) => (
                <div
                  key={team.id}
                  className={`production-team-row ${team.id === view.capturedTeamId ? "is-answering" : ""}`}
                >
                  <span
                    className="production-team-emblem"
                    style={{ color: team.color }}
                  >
                    {team.emblem === "citrus"
                      ? "◉"
                      : team.emblem === "midnight"
                        ? "◐"
                        : "◇"}
                  </span>
                  <div>
                    <strong>{team.name}</strong>
                    <small>
                      {team.id === view.capturedTeamId
                        ? "Отвечает первой"
                        : view.blockedTeamIds.includes(team.id)
                          ? "Ждёт следующей подсказки"
                          : team.ready
                            ? "Готова"
                            : "Не готова"}
                      {team.doubleArmed ? " · двойной удар" : ""}
                    </small>
                  </div>
                  <b>{team.score}</b>
                  {canManual && (
                    <button
                      className="production-mini-button"
                      disabled={controlsDisabled}
                      onClick={() =>
                        void action({ type: "buzz", teamId: team.id })
                      }
                      title={`Вручную выбрать команду ${team.name}`}
                    >
                      {view.phase === "answering"
                        ? "Передать ответ"
                        : "Выбрать"}
                    </button>
                  )}
                </div>
              ))}
              <p className="production-help">
                Нет телефонов? Кнопка «Выбрать» вручную передаёт ответ команде;
                баллы считаются по тем же правилам.
              </p>
            </section>
            <section className="production-panel production-round-brief">
              <h2>Ведущему на заметку</h2>
              <p>
                {hostNotes ||
                  "Говорите коротко, давайте командам время на ответ и проверяйте готовность перед следующим раундом."}
              </p>
              {view.nextQuestion && (
                <div>
                  <small>Дальше по сценарию</small>
                  <strong>{view.nextQuestion.label}</strong>
                </div>
              )}
            </section>
            <section className="production-panel">
              <div className="production-section-heading">
                <h2>Последние события</h2>
                <button
                  className="production-text-button"
                  onClick={() => setSection("events")}
                >
                  Все
                </button>
              </div>
              <EventLog view={view} limit={5} />
            </section>
            <div className="production-hotkeys">
              <span>
                {keyName(view.settings.hotkeys.play || "Space")} — фрагмент ·{" "}
                {keyName(view.settings.hotkeys.next || "ArrowRight")} — дальше
              </span>
              <span>
                {keyName(view.settings.hotkeys.pause || "KeyP")} — пауза ·{" "}
                {keyName(view.settings.hotkeys.correct || "KeyY")} /{" "}
                {keyName(view.settings.hotkeys.wrong || "KeyN")} — решение
              </span>
              <span>⌘K — перейти к разделу</span>
            </div>
          </aside>
        </div>
      )}
      {section === "rundown" && (
        <div className="production-panel production-rundown">
          <span className="production-overline">
            Раунд {view.round?.number || 1} из {view.round?.total || 5}
          </span>
          <h2>{view.round?.title || "Начало шоу"}</h2>
          <p>
            {view.round?.description ||
              "Подключите три команды и начните с общих правил."}
          </p>
          <ol className="production-rule-list">
            {view.round?.instructions.map((instruction) => (
              <li key={instruction}>{instruction}</li>
            ))}
          </ol>
          <h3>Слова ведущего</h3>
          <p>{hostNotes}</p>
          <div className="production-rundown-questions">
            {view.scenario?.rounds[view.roundIndex]?.questions
              .filter((q) => q.enabled)
              .map((q, index) => (
                <div
                  key={q.id}
                  className={index === view.questionIndex ? "is-current" : ""}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{q.label}</strong>
                    <small>{q.answer}</small>
                  </div>
                  <span
                    className={
                      q.kind === "quote" || q.mediaId
                        ? "production-ok"
                        : "production-warn"
                    }
                  >
                    {q.kind === "quote" && !q.mediaId
                      ? "Текст готов"
                      : q.mediaId
                        ? "Запись привязана"
                        : "Нет аудио"}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
      {section === "teams" && (
        <div className="production-panel">
          <div className="production-section-heading">
            <h2>Команды и ручная корректировка</h2>
            <span>Все изменения попадут в журнал</span>
          </div>
          <TeamDecisions view={view} busy={controlsDisabled} onAction={action}/>
          <div className="production-table-wrap">
            <table className="production-table">
              <thead>
                <tr>
                  <th>Команда</th>
                  <th>Готовность</th>
                  <th>Капитан</th>
                  <th>Правильных</th>
                  <th>Счёт</th>
                  <th>Действие</th>
                </tr>
              </thead>
              <tbody>
                {sortedTeams.map((team) => (
                  <tr key={team.id}>
                    <td>
                      <strong>{team.name}</strong>
                    </td>
                    <td>{team.ready ? "Готова" : "Ожидает"}</td>
                    <td>
                      {team.members.find((m) => m.id === team.captainId)
                        ?.name || "Не назначен"}
                    </td>
                    <td>{team.correctAnswers}</td>
                    <td className="production-table-number">{team.score}</td>
                    <td>
                      <button
                        className="production-button"
                        disabled={
                          controlsDisabled ||
                          !["intro", "lobby"].includes(view.phase)
                        }
                        onClick={() =>
                          void action({
                            type: "ready",
                            teamId: team.id,
                            ready: !team.ready,
                          })
                        }
                      >
                        {team.ready
                          ? "Снять готовность"
                          : "Подтвердить готовность"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="production-inline-form">
            <label>
              Команда
              <select
                value={scoreTeam || view.teams[0]?.id}
                onChange={(event) => setScoreTeam(event.target.value)}
              >
                {view.teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Изменить счёт на
              <input
                type="number"
                min="-1000"
                max="1000"
                value={scoreDelta}
                onChange={(event) => setScoreDelta(Number(event.target.value))}
              />
            </label>
            <button
              className="production-button primary"
              disabled={controlsDisabled || !scoreDelta}
              onClick={() =>
                void action({
                  type: "adjustScore",
                  teamId: scoreTeam || view.teams[0]?.id,
                  delta: scoreDelta,
                })
              }
            >
              Применить корректировку
            </button>
          </div>
        </div>
      )}
      {section === "events" && (
        <div className="production-panel">
          <div className="production-section-heading">
            <h2>Журнал шоу</h2>
            <span>Ревизия состояния {view.revision}</span>
          </div>
          <EventLog view={view} />
        </div>
      )}
    </ProductionShell>
  );
}

export function EventLog({
  view,
  limit = 100,
}: {
  view: GameView;
  limit?: number;
}) {
  return (
    <div className="production-event-log">
      {view.events
        .slice(-limit)
        .reverse()
        .map((event) => (
          <div key={event.id}>
            <time>
              {new Date(event.at).toLocaleTimeString("ru-RU", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                timeZone: "Europe/Moscow",
              })}
            </time>
            <span>{event.text}</span>
            {event.delta !== undefined && (
              <strong
                className={
                  event.delta >= 0 ? "production-ok" : "production-warn"
                }
              >
                {event.delta > 0 ? "+" : ""}
                {event.delta}
              </strong>
            )}
          </div>
        ))}
      {view.events.length === 0 && (
        <p className="production-help">Игровых событий пока нет.</p>
      )}
    </div>
  );
}

function keyName(code: string) {
  return code === "Space"
    ? "Пробел"
    : code === "ArrowRight"
      ? "→"
      : code === "ArrowLeft"
        ? "←"
        : code.startsWith("Key")
          ? code.slice(3)
          : code;
}

function TeamDecisions({view, busy, onAction}: {
  view: GameView;
  busy: boolean;
  onAction: (command: GameCommand) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const status = view.answerStatus;
  const questionId = view.question?.id;
  const cueId = view.audioCueId;
  const open = status?.open && view.phase === "buzz-open" && !view.resolved;
  const scope = [questionId, cueId, status?.hintIndex, view.phase].join("/");
  useEffect(() => setConfirm(null), [scope]);
  if (!view.settings.teamPaced || (!open && !["intro","lobby","question-ready","paused","technical-pause"].includes(view.phase))) return null;

  return <section className="captain-controls" aria-label="Решения команд">
    {view.teams.map(team => {
      const captain = team.members.find(m => m.id === team.captainId);
      const substitutes = team.members.filter(m => m.connected && m.id !== team.captainId);
      const done = status?.submittedTeamIds.includes(team.id);
      const canPass = open && !done && status?.eligibleTeamIds.includes(team.id);
      const disconnected = !!captain && !captain.connected;
      if (!open && !disconnected) return null;
      const label = status?.passedTeamIds?.includes(team.id) ? "Пропуск · 0 баллов"
        : status?.waitingForHint?.includes(team.id) ? "Ждёт продолжения"
        : done ? "Ответ принят" : disconnected ? "Капитан не на связи"
        : !captain ? "Нет капитана" : canPass ? "Думает" : "Ждёт следующего задания";
      const key = scope + "/" + team.id;
      return <div key={team.id} className="captain-row" data-offline={disconnected && !done} aria-label={team.name}>
        <div><strong>{team.name}</strong><small>{label}</small></div>
        {canPass && questionId && cueId && status && (confirm === key ?
          <div className="captain-confirm">
            <span>«{team.name}» получит 0 баллов за это задание.</span>
            <button type="button" disabled={busy} onClick={() => setConfirm(null)}>Отмена</button>
            <button type="button" disabled={busy} onClick={() => {
              setConfirm(null);
              void onAction({type:"submitAnswer", decision:"pass", teamId:team.id, questionId, hintIndex:status.hintIndex, cueId});
            }}>Пропустить задание</button>
          </div> :
          <button type="button" disabled={busy} aria-label={`Не знаю за команду «${team.name}»`} onClick={()=>setConfirm(key)}>Не знаю</button>)}
        {disconnected && substitutes.map(m=><button type="button" key={m.id} disabled={busy} onClick={()=>void onAction({type:"assignCaptain",teamId:team.id,memberId:m.id})}>Назначить капитаном · {m.name}</button>)}
      </div>;
    })}
  </section>;
}

function SimpleHost({
  client,
  view,
  tvUrl,
  remaining,
  busy,
  error,
  onAction,
  onAdvanced,
  onOpenTV,
}: {
  client: ShowClient;
  view: GameView;
  tvUrl: string;
  remaining: number | null;
  busy: boolean;
  error: string;
  onAction: (command: GameCommand) => Promise<void>;
  onAdvanced: () => void;
  onOpenTV: () => void;
}) {
  const [showQuestions, setShowQuestions] = useState(false);
  const automatic = view.settings.answerMode === "automatic";
  const team = view.teams.find((item) => item.id === view.capturedTeamId);
  const question = view.question ? view.privateQuestion : null;
  const paused = view.phase === "paused" || view.phase === "technical-pause";
  const before = view.phase === "intro" || view.phase === "lobby";
  const waiting = view.phase === "lobby" && view.startedAt !== null;
  const finished = view.phase === "results";
  const audioPlaying =
    view.audioStartedAt !== null &&
    (!("audioEndedAt" in view) || view.audioEndedAt == null);
  const instruction: Record<Phase, string> = {
    intro: "Нажмите «Начать шоу». Всё остальное пойдёт само.",
    lobby: "Капитаны подключаются. Как только все будут готовы, начнём.",
    rules: "На экране — правила. Шоу продолжится само.",
    countdown: "Сейчас начнём. Команды, приготовьтесь!",
    "round-intro": "Посмотрите правила раунда вместе с командами.",
    "question-ready": "Готовим следующий фрагмент. Нажимать ничего не нужно.",
    playing: "Запускаем фрагмент. Кнопки откроются вместе со звуком.",
    "buzz-open": automatic ? "Команды выбирают ответ на телефонах. Проверка и баллы — автоматически." : "Кто узнал — нажимает кнопку и отвечает вслух.",
    answering: `Слушаем ответ команды «${team?.name || "…"}». Верно или нет?`,
    correct: "Есть! Баллы уже начислены. Сейчас покажем ответ.",
    wrong: "Не угадали. Остальные команды ещё могут ответить.",
    reveal: "Вот правильный ответ. Дальше перейдём автоматически.",
    "question-results":
      "Смотрим, как изменился счёт. Дальше шоу продолжится само.",
    "round-results": "Смотрим счёт. Следующий раунд начнётся сам.",
    break: "Небольшой перерыв. Шоу продолжится само.",
    "final-countdown": "Приготовьтесь поздравлять победителей!",
    nominations: "Время поздравлений и заслуженных номинаций.",
    "podium-third": "Встречаем команду на пьедестале!",
    "podium-second": "Аплодисменты второму месту!",
    winner: "Вот они, победители!",
    results: "Спасибо за игру! Итоговую карточку можно сохранить.",
    paused: "Можно передохнуть. Продолжим, когда будете готовы.",
    "technical-pause":
      "Шоу на паузе. Проверьте звук и подключение ТВ, затем продолжайте.",
  };
  const command: GameCommand =
    before && !waiting
      ? { type: "start" }
      : paused
        ? { type: "resume" }
        : !view.settings.autopilot
          ? { type: "autopilot", enabled: true }
          : { type: "pause" };
  const commandLabel =
    before && !waiting
      ? "Начать шоу"
      : paused
        ? "Продолжить шоу"
        : !view.settings.autopilot
          ? "Продолжить автоматически"
          : "Пауза";
  const join = phoneLink(view.health, client.getServerUrl());
  return (
    <main className="simple-host" aria-labelledby="simple-host-title">
      <header className="simple-host-header">
        <div>
          <span className="simple-eyebrow">Ёлки, это баттл!</span>
          <h1 id="simple-host-title">Ведём праздник</h1>
          <nav className="quiz-tools" aria-label="Репетиция и задания">
          <a className="simple-link-button" href="#/tour">Посмотреть автопрогон</a>
          <a className="simple-link-button" href="#/tour?short=1">Коротко · по одному заданию</a>
          <button className="simple-link-button" onClick={() => setShowQuestions(value => !value)}>{showQuestions ? "Скрыть задания" : "Все задания и звук"}</button>
          </nav>
        </div>
        <button className="simple-link-button" onClick={onAdvanced}>
          Дополнительно
        </button>
      </header>
      {showQuestions && <Suspense fallback={<p>Загружаем задания…</p>}><ScenarioBrowser client={client} onClose={() => setShowQuestions(false)}/></Suspense>}
      <div className="simple-host-layout">
        <section
          className="simple-live-screen"
          aria-label="Что сейчас на большом экране"
        >
          {tvUrl ? (
            <iframe
              title="Живой предпросмотр телевизора"
              src={`${tvUrl}&preview=1`}
            />
          ) : (
            <div className="simple-preview-loading">
              <strong>
                {view.health.tvConnected
                  ? "Телевизор в эфире"
                  : "Большой экран"}
              </strong>
              <p>
                {error
                  ? "Предпросмотр пока не открылся."
                  : "Загружаем живой предпросмотр…"}
              </p>
              {error && (
                <button onClick={onOpenTV}>Открыть предпросмотр</button>
              )}
            </div>
          )}
          <div className="simple-live-caption">
            <span>
              <i className={view.health.tvConnected ? "is-ready" : ""} />
              {view.health.tvConnected
                ? "ТВ подключён"
                : "Откройте ТВ на большом экране"}
            </span>
            {tvUrl && (
              <a
                href={publicScreenLink(
                  tvUrl,
                  view.health.serverUrl || client.getServerUrl(),
                )}
                target="_blank"
                rel="noopener"
              >
                Открыть ТВ ↗
              </a>
            )}
          </div>
        </section>
        <section className="simple-host-controls" aria-label="Текущий шаг шоу">
          <div className="simple-current-step">
            <span className="simple-eyebrow">
              {view.round?.title || "Собираемся играть"}
              {view.question
                ? ` · ${view.progress.current}/${view.progress.total}`
                : ""}
            </span>
            <h2>{labels[view.phase]}</h2>
            <p aria-live="polite">{instruction[view.phase]}</p>
            {remaining !== null &&
              !audioPlaying &&
              !paused &&
              !before &&
              view.phase !== "answering" && (
                <span className="simple-auto-time">
                  Дальше автоматически · {remaining} с
                </span>
              )}
          </div>
          {automatic && <p className="simple-auto-mode">{view.settings.teamPaced ? "Без таймера. Ждём, пока каждая команда ответит, запросит продолжение или пропустит задание." : "Ответы и баллы проверяются автоматически."}</p>}
          <TeamDecisions view={view} busy={busy} onAction={onAction}/>
          {automatic && !view.settings.teamPaced && view.answerStatus?.open && <div className="simple-answer-receipts" aria-label="Полученные ответы">{view.teams.map(item => <span key={item.id}><b>{item.name}</b>{view.answerStatus?.passedTeamIds?.includes(item.id) ? "Пропуск · 0" : view.answerStatus?.waitingForHint?.includes(item.id) ? "Ждёт продолжения" : view.answerStatus?.submittedTeamIds.includes(item.id) ? "Ответ получен ✓" : "Ищет ответ…"}</span>)}</div>}
          {question && (
            <details className="simple-private-answer"><summary>Показать ответ для ведущего</summary>
              <span>Ответ для ведущего</span>
              <strong>{question.answer}</strong>
              {question.alternatives.length > 0 && (
                <details>
                  <summary>Другие формулировки</summary>
                  <p>{question.alternatives.join(" · ")}</p>
                </details>
              )}
            </details>
          )}
          {view.phase === "round-intro" && (
            <ol className="simple-round-rules">
              {view.round?.instructions.slice(0, 3).map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ol>
          )}
          {error && (
            <p className="simple-error" role="alert">
              {error}
            </p>
          )}
          <div className="simple-control-dock">
            {!automatic && view.phase === "answering" && (
              <div className="simple-decisions">
                <button
                  className="simple-correct"
                  disabled={busy}
                  onClick={() =>
                    void onAction({ type: "answer", correct: true })
                  }
                >
                  ✓ Верно
                </button>
                <button
                  className="simple-wrong"
                  disabled={busy}
                  onClick={() =>
                    void onAction({ type: "answer", correct: false })
                  }
                >
                  ✕ Неверно
                </button>
              </div>
            )}
            {finished ? (
              <a className="simple-main-button" href="#/results">
                Сохранить итог игры
              </a>
            ) : (
              <button
                className={`simple-main-button ${(before && !waiting) || paused || !view.settings.autopilot ? "is-start" : "is-pause"}`}
                disabled={busy}
                onClick={() => void onAction(command)}
              >
                {busy
                  ? "Одну секунду…"
                  : `${(before && !waiting) || paused ? "▶" : view.settings.autopilot ? "Ⅱ" : "▶"} ${commandLabel}`}
              </button>
            )}
            {before && (
              <span className="simple-control-note">
                {automatic ? "Нажмите «Начать шоу» один раз. Ответы, переходы и баллы — автоматически." : "Вы только принимаете ответы. Переходы и баллы — автоматически."}
              </span>
            )}
          </div>
        </section>
        <section className="simple-host-teams" aria-label="Три команды">
          {view.teams.map((item) => (
            <div
              key={item.id}
              className={item.id === view.capturedTeamId ? "is-answering" : ""}
            >
              <span style={{ background: item.color }} aria-hidden="true" />
              <strong>{item.name}</strong>
              <b>{item.score}</b>
              <small>
                {item.id === view.capturedTeamId
                  ? "Отвечает"
                  : item.ready
                    ? "Готова"
                    : "Подключается"}
              </small>
            </div>
          ))}
        </section>
      </div>
      <ResetGame client={client} />
      {before && (
        <footer className="simple-host-footer">
          <a href={join.href} target="_blank" rel="noopener">
            Ссылка для телефонов ↗
          </a>
          {view.health.joinCode && (
            <span>
              Код команд: <strong>{view.health.joinCode}</strong>
            </span>
          )}
          {client.getActor()?.role === "admin" && (
            <a href="#/admin">Подготовить музыку</a>
          )}
        </footer>
      )}
    </main>
  );
}

function publicScreenLink(url: string, server: string) {
  try {
    const source = new URL(url);
    const result = new URL(server);
    const params = new URLSearchParams(source.hash.split("?")[1]);
    result.hash = `/tv?${params}`;
    return result.href;
  } catch {
    return url;
  }
}
