import { useEffect, useRef, useState } from "react";
import type {
  Actor,
  AuthSession,
  GameView,
  ShowClient,
  Team,
} from "../../shared/model";
import Brand, { SignalMark } from "../components/Brand";
import Emblem from "../components/Emblem";
import {
  apiUrl,
  getDefaultServerUrl,
  getLiveConfig,
  loadLiveConfig,
  normalizeServerUrl,
} from "../lib/backend";
import "../styles/show.css";

type LobbyTeam = Pick<
  Team,
  "id" | "name" | "color" | "emblem" | "captainId"
> & { memberCount?: number };
type Props = {
  client: ShowClient;
  view: GameView | null;
  actor: Actor | null;
  onSession: (session: AuthSession, serverUrl: string) => void;
};
function existingPlayer(client: ShowClient, actor: Actor | null, view: GameView | null) {
  if (!actor?.teamId || !["captain", "spectator"].includes(actor.role)) return null;
  const status = client.getConnection().status;
  const online = status === "online" || status === "rehearsal";
  if (status === "connecting" || online && !view) return "restoring";
  return online && view?.teams.some(team => team.id === actor.teamId && team.members.some(member => member.id === actor.id)) ? "confirmed" : null;
}
export default function Join({ client, view, actor, onSession }: Props) {
  const returning = existingPlayer(client, actor, view);
  const query = new URLSearchParams(
    location.hash.split("?")[1] || location.search,
  );
  const [server, setServer] = useState(
    query.get("server") || getDefaultServerUrl(),
  );
  const [serverDraft, setServerDraft] = useState(
    query.get("server") || getDefaultServerUrl(),
  );
  const [name, setName] = useState("");
  const [code, setCode] = useState(
    query.get("code") || getLiveConfig().joinCode || "",
  );
  const [preparedLink, setPreparedLink] = useState(
    Boolean(query.get("code") || getLiveConfig().joinCode),
  );
  const [teams, setTeams] = useState<LobbyTeam[]>([]);
  const [teamId, setTeamId] = useState("");
  const [joining, setJoining] = useState(false);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (returning === "confirmed") location.hash = "/play";
  }, [returning]);
  useEffect(() => {
    if (error) errorMessage.current?.focus();
  }, [error]);
  useEffect(() => {
    let active = true;
    void loadLiveConfig()
      .catch(() => {})
      .then(() => {
        if (!active) return;
        if (!query.get("server")) {
          const base = getDefaultServerUrl();
          setServer(base);
          setServerDraft(base);
        }
        if (!query.get("code")) {
          const known = getLiveConfig().joinCode || "";
          setCode(known);
          setPreparedLink(Boolean(known));
        }
        setConfigured(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!configured) return;
    const request = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      request.abort();
    }, 10000);
    setLoading(true);
    setError(null);
    const load = async () => {
      try {
        const response = await fetch(
          apiUrl(normalizeServerUrl(server), "/api/lobby"),
          { signal: request.signal },
        );
        const payload = (await response
          .json()
          .catch(() => ({
            error: "Команды пока не загрузились. Попробуйте ещё раз.",
          }))) as {
          teams?: LobbyTeam[];
          error?: string;
        };
        if (!response.ok || !Array.isArray(payload.teams))
          throw new Error(payload.error || "Команды пока не загрузились.");
        if (request.signal.aborted) return;
        setTeams(payload.teams);
        setTeamId((previous) =>
          payload.teams!.some((team) => team.id === previous) ? previous : "",
        );
      } catch (reason) {
        if (!request.signal.aborted || timedOut)
          setError(
            timedOut || reason instanceof TypeError
              ? "Игра пока не отвечает. Нажмите «Попробовать ещё раз»."
              : reason instanceof Error
                ? reason.message
                : "Не удалось загрузить команды.",
          );
      } finally {
        clearTimeout(timeout);
        if (!request.signal.aborted || timedOut) setLoading(false);
      }
    };
    void load();
    return () => {
      clearTimeout(timeout);
      request.abort();
    };
  }, [configured, server, retry]);
  const chosen = teams.find((team) => team.id === teamId);
  async function join(event: React.FormEvent) {
    event.preventDefault();
    const current = existingPlayer(client, client.getActor(), client.getView());
    if (current) {
      if (current === "confirmed") location.hash = "/play";
      return;
    }
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      if (!teamId) throw new Error("Выберите свою команду.");
      const base = normalizeServerUrl(server);
      const response = await fetch(apiUrl(base, "/api/join"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim(),
          name: name.trim(),
          teamId,
          captain: !chosen?.captainId,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const payload = (await response
        .json()
        .catch(() => ({
          error: "Игра пока не отвечает. Попробуйте подключиться ещё раз.",
        }))) as AuthSession & {
        error?: string;
      };
      if (!response.ok || !payload.token || !payload.actor)
        throw new Error(payload.error || "Не удалось войти в команду.");
      onSession(payload, base);
      location.hash = "/play";
    } catch (reason) {
      setError(
        reason instanceof TypeError ||
          (reason instanceof DOMException &&
            ["TimeoutError", "AbortError"].includes(reason.name))
          ? "Связь прервалась. Попробуйте подключиться ещё раз."
          : reason instanceof Error
            ? reason.message
            : "Не удалось подключиться.",
      );
    } finally {
      setJoining(false);
    }
  }
  if (returning) return <main className="show-join-page"><header className="show-join-header"><Brand/></header><section className="show-connected-state" role="status"><h1>Возвращаем вашу команду.</h1><p>{returning === "restoring" ? "Восстанавливаем подключение. Ваше место и баллы сохранены." : "Всё готово. Открываем кнопку команды."}</p></section></main>;
  return (
    <main className="show-join-page">
      <header className="show-join-header">
        <Brand />
        <a href="#/">На главную</a>
      </header>
      <div className="show-join-layout">
        <section className="show-join-title">
          <span>Ёлки, это баттл!</span>
          <h1>Свои люди.</h1>
          <p>Имя, команда — и вы в игре.</p>
          <SignalMark />
        </section>
        <form className="show-join-form" onSubmit={join}>
          <label className="show-field">
            <span>Как вас зовут?</span>
            <input
              className="show-input"
              name="player-name"
              required
              minLength={2}
              maxLength={40}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="given-name"
              placeholder="Ваше имя"
            />
          </label>
          {!preparedLink && (
            <label className="show-field">
              <span>Код с большого экрана</span>
              <input
                className="show-input"
                name="game-code"
                spellCheck={false}
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode="numeric"
                maxLength={20}
                autoComplete="one-time-code"
                placeholder="Код игры"
              />
            </label>
          )}
          <span className="show-label">Выберите команду</span>
          {loading ? (
            <p className="show-note" role="status">
              Собираем команды…
            </p>
          ) : teams.length > 0 ? (
            <div
              className="show-team-choices"
              role="group"
              aria-label="Выбор команды"
            >
              {teams.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  className="show-team-choice"
                  aria-pressed={teamId === team.id}
                  onClick={() => setTeamId(team.id)}
                >
                  <Emblem name={team.emblem} color={team.color} />
                  <span>
                    {team.name}
                    <small>
                      {team.captainId
                        ? "Присоединиться к друзьям"
                        : "Стать первым в команде"}
                    </small>
                  </span>
                  {teamId === team.id && <strong aria-hidden="true">✓</strong>}
                </button>
              ))}
            </div>
          ) : null}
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
          {!loading && teams.length === 0 && (
            <button
              className="show-button"
              type="button"
              onClick={() => setRetry((value) => value + 1)}
            >
              Попробовать ещё раз
            </button>
          )}
          <div className="show-form-actions">
            <button
              className="show-button primary"
              disabled={
                joining || loading || !teamId || name.trim().length < 2 || !code
              }
            >
              {joining ? "Подключаем…" : "Войти в команду"}
            </button>
          </div>
          <details>
            <summary>Дополнительно</summary>
            <label className="show-field">
              <span>Адрес игры</span>
              <input
                className="show-input"
                name="server-url"
                autoComplete="url"
                type="url"
                inputMode="url"
                value={serverDraft}
                onChange={(event) => setServerDraft(event.target.value)}
              />
            </label>
            {preparedLink && (
              <label className="show-field">
                <span>Код игры</span>
                <input
                  className="show-input"
                  name="game-code"
                  spellCheck={false}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  inputMode="numeric"
                  maxLength={20}
                />
              </label>
            )}
            <button
              type="button"
              className="show-button"
              onClick={() => {
                try {
                  setServer(normalizeServerUrl(serverDraft));
                  setRetry((value) => value + 1);
                } catch {
                  setError("Проверьте адрес игры.");
                }
              }}
            >
              Обновить подключение
            </button>
          </details>
        </form>
      </div>
    </main>
  );
}
