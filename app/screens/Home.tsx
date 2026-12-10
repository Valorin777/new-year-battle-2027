import { useEffect, useRef, useState } from "react";
import type {
  Actor,
  AuthSession,
  GameView,
  ShowClient,
} from "../../shared/model";
import Brand, { Ornament, SignalMark } from "../components/Brand";
import {
  apiUrl,
  getDefaultServerUrl,
  getLiveConfig,
  loadLiveConfig,
  normalizeServerUrl,
} from "../lib/backend";
import "../styles/show.css";

type Props = {
  client: ShowClient;
  view: GameView | null;
  actor: Actor | null;
  onSession: (session: AuthSession, serverUrl: string) => void;
};
const rounds = [
  ["Новогодняя классика", "Праздничные хиты с первых знакомых нот."],
  ["Звук кино", "Вспоминаем фильмы по музыке."],
  ["Знакомые слова", "Узнаём кино по открывающейся фразе."],
  ["Назад в детство", "Хиты из ваших первых плееров."],
  ["Кино в миниатюре", "Узнаём истории по фигуркам Funko Pop."],
  ["Финальный хаос", "Неожиданные форматы и двойные баллы."],
];

export default function Home({ client, view, actor, onSession }: Props) {
  const query = new URLSearchParams(
    location.hash.split("?")[1] || location.search,
  );
  const [dialog, setDialog] = useState<"admin" | "tv" | null>(null);
  const [server, setServer] = useState(
    query.get("server") || getDefaultServerUrl(),
  );
  const [configVersion, setConfigVersion] = useState(0);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const errorMessage = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let active = true;
    void loadLiveConfig()
      .then(() => {
        if (!active) return;
        if (!query.get("server")) setServer(getDefaultServerUrl());
        setConfigVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!dialog) return;
    previousFocus.current = document.activeElement as HTMLElement;
    passwordInput.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) setDialog(null);
      if (event.key === "Tab") {
        const elements = [
          ...document.querySelectorAll<HTMLElement>(
            ".show-login-dialog button:not(:disabled), .show-login-dialog input:not([type=hidden]), .show-login-dialog a[href], .show-login-dialog summary",
          ),
        ].filter((el) => el.getClientRects().length > 0);
        if (event.shiftKey && document.activeElement === elements[0]) {
          event.preventDefault();
          elements.at(-1)?.focus();
        } else if (
          !event.shiftKey &&
          document.activeElement === elements.at(-1)
        ) {
          event.preventDefault();
          elements[0]?.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      previousFocus.current?.focus();
    };
  }, [dialog]);
  useEffect(() => {
    if (error) errorMessage.current?.focus();
  }, [error]);
  const config = getLiveConfig();
  const params = new URLSearchParams();
  const code = query.get("code") || config.joinCode;
  if (code) params.set("code", code);
  if (server) params.set("server", server);
  const phoneLink = `#/join${params.size ? `?${params}` : ""}`;
  const connected =
    actor && view && client.getConnection().status !== "offline";

  function open(entry: "admin" | "tv") {
    setError(null);
    setPassword("");
    if (config.openAdmin) { location.hash = entry === "admin" ? "/host" : "/tv"; return; }
    if (
      connected &&
      entry === "admin" &&
      ["admin", "host"].includes(actor.role)
    ) {
      location.hash = "/host";
      return;
    }
    if (connected && entry === "tv" && actor.role === "tv") {
      location.hash = "/tv";
      return;
    }
    if (connected && entry === "tv" && ["admin", "host"].includes(actor.role)) {
      void openTV();
      return;
    }
    setDialog(entry);
  }
  async function openTV() {
    setBusy(true);
    setError(null);
    try {
      const session = await client.request<AuthSession>("/api/tv-session", {
        method: "POST",
      });
      onSession(session, client.getServerUrl());
      location.hash = "/tv";
    } catch (reason) {
      setDialog("tv");
      setError(
        reason instanceof Error
          ? reason.message
          : "Не удалось открыть большой экран.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (!dialog) return;
    setBusy(true);
    setError(null);
    try {
      const base = normalizeServerUrl(server);
      let payload: AuthSession & { error?: string };
      let response: Response;
      const roles = dialog === "tv" ? ["tv"] : ["admin", "host"];
      for (let i = 0; i < roles.length; i++) {
        response = await fetch(apiUrl(base, "/api/login"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role: roles[i],
            password,
            name: dialog === "tv" ? "Большой экран" : "Организатор",
          }),
          signal: AbortSignal.timeout(10000),
        });
        payload = (await response
          .json()
          .catch(() => ({
            error:
              "Игра пока не отвечает. Попробуйте ещё раз через несколько секунд.",
          }))) as typeof payload;
        if (response.ok && payload.token && payload.actor) {
          onSession(payload, base);
          setPassword("");
          setDialog(null);
          location.hash =
            payload.actor.role === "tv"
              ? "/tv"
              : payload.actor.role === "host"
                ? "/host"
                : "/admin";
          return;
        }
        if (response.status !== 401 || i === roles.length - 1)
          throw new Error(
            payload.error ||
              "Код не подошёл. Проверьте его и попробуйте ещё раз.",
          );
      }
    } catch (reason) {
      setError(
        reason instanceof TypeError ||
          (reason instanceof DOMException &&
            ["TimeoutError", "AbortError"].includes(reason.name))
          ? "Игра пока не отвечает. Попробуйте ещё раз через несколько секунд."
          : reason instanceof Error
            ? reason.message
            : "Не удалось подключиться.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="show-home" data-config-version={configVersion}>
      <header className="show-home-header">
        <a href="#/" aria-label="Новогодний баттл / 2027 — главная">
          <Brand />
        </a>
        <span>Первое января. Начинаем год со своих.</span>
        <button onClick={() => open("admin")}>Управление</button>
      </header>
      <section className="show-home-hero">
        <div className="show-home-art" aria-hidden="true">
          <SignalMark />
          <Ornament />
        </div>
        <p className="show-home-kicker">Ёлки, это баттл! / Новый год — 2027</p>
        <h1>
          У нас тут
          <br />
          Новый год!
        </h1>
        <p className="show-home-lead">
          Три команды, знакомые хиты и тот самый момент, когда вы узнали раньше
          всех.
        </p>
        <div className="show-home-actions" aria-label="Три входа в игру">
          <a className="show-button primary" href={phoneLink}>
            Телефон команды
          </a>
          <button
            className="show-button dark"
            disabled={busy}
            onClick={() => open("tv")}
          >
            Большой экран
          </button>
          <button
            className="show-button dark"
            disabled={busy}
            onClick={() => open("admin")}
          >
            Управление игрой
          </button>
        </div>
        <p className="show-note">
          На телефоне — поиск и ответы команды. На телевизоре — музыка и шоу. Ведущему
          остаётся смотреть, слушать и поддерживать команды.
        </p>
        {config.openAdmin && <p className="show-note"><a href="#/tour">Посмотреть автопрогон</a> — телевизор и телефон, команды играют сами.</p>}
        {connected && (
          <div className="show-connected-state">
            <h2>Вы уже в игре</h2>
            <p>{actor.name}</p>
            <a
              className="show-button"
              href={
                actor.role === "tv"
                  ? "#/tv"
                  : ["captain", "spectator"].includes(actor.role)
                    ? "#/play"
                    : "#/host"
              }
            >
              Вернуться к игре
            </a>
          </div>
        )}
        <div className="show-home-ribbon" aria-hidden="true">
          <span>Поём как умеем</span>
          <SignalMark />
          <span>Угадываем как боги</span>
          <SignalMark />
          <span>Свои люди / 2027</span>
        </div>
      </section>
      <section className="show-home-plan" aria-label="Шесть раундов шоу">
        {rounds.map(([title, description], index) => (
          <div key={title} className="show-home-round">
            <span>{String(index + 1).padStart(2, "0")}</span>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
        ))}
      </section>
      <footer className="show-home-footer">
        <span>6 раундов · 44 задания · друзья на весь год</span>
        <span>Нажмите «Начать шоу». Переходы и баллы — автоматически.</span>
      </footer>
      {dialog && (
        <div
          className="show-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setDialog(null);
          }}
        >
          <section
            className="show-modal show-login-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="show-login-title"
          >
            <div className="show-modal-header">
              <h2 id="show-login-title">
                {dialog === "tv" ? "На большой экран" : "Начнём праздник"}
              </h2>
              <button
                className="show-close"
                onClick={() => setDialog(null)}
                aria-label="Закрыть вход"
                disabled={busy}
              >
                ×
              </button>
            </div>
            <p>
              {dialog === "tv"
                ? "Введите код большого экрана от организатора."
                : "Введите код организатора. Всё для игры уже собрано в одном месте."}
            </p>
            <form onSubmit={login}>
              <label className="show-field">
                <span>
                  {dialog === "tv" ? "Код большого экрана" : "Код организатора"}
                </span>
                <input
                  ref={passwordInput}
                  name="access-password"
                  spellCheck={false}
                  className="show-input"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                  required
                  autoComplete="current-password"
                />
              </label>
              <details>
                <summary>Дополнительно</summary>
                <label className="show-field">
                  <span>Адрес игры</span>
                  <input
                    name="server-url"
                    className="show-input"
                    value={server}
                    onChange={(event) => setServer(event.target.value)}
                    type="url"
                    inputMode="url"
                    autoComplete="url"
                  />
                </label>
              </details>
              {error && (
                <p
                  ref={errorMessage}
                  tabIndex={-1}
                  className="show-error"
                  role="alert"
                >
                  {error}
                </p>
              )}
              <div className="show-form-actions">
                <button className="show-button primary" disabled={busy}>
                  {busy
                    ? "Подключаем…"
                    : dialog === "tv"
                      ? "Открыть большой экран"
                      : "Войти в управление"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
