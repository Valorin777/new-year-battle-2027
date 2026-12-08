import { useState } from "react";
import type {
  Ability,
  Actor,
  AuthSession,
  GameView,
  ShowClient,
} from "../../shared/model";
import Host from "./Host";
import { ProductionEmpty } from "../components/ProductionShell";

interface Props {
  client: ShowClient;
  view: GameView | null;
  actor: Actor | null;
}
export default function Rehearsal({ client, view, actor }: Props) {
  const [teamId, setTeamId] = useState("polar");
  const [message, setMessage] = useState(
    "Репетиция использует отдельное состояние. Реальные баллы и записи мероприятия не изменяются.",
  );
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const simulate = async (action: string, extra?: { ability?: Ability }) => {
    setBusy(true);
    try {
      const result = await client.request<{ message?: string }>(
        "/api/rehearsal/simulate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            teamId: view?.teams.some((t) => t.id === teamId)
              ? teamId
              : view?.teams[0]?.id,
            ...extra,
          }),
        },
      );
      setMessage(
        result?.message ||
          "Симуляция выполнена. Проверьте состояние в пульте и журнале.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Не удалось выполнить симуляцию.",
      );
    } finally {
      setBusy(false);
    }
  };
  const openController = async (teamId: string) => {
    const tab = window.open("about:blank", "_blank");
    try {
      const local = client.getConnection().status === "rehearsal";
      const token = local
        ? `rehearsal:captain:${teamId}`
        : (
            await client.request<AuthSession>("/api/rehearsal/session", {
              method: "POST",
              body: JSON.stringify({ teamId }),
            })
          ).token;
      const url = new URL(location.href);
      url.hash = `/play?token=${encodeURIComponent(token)}${local ? "" : `&server=${encodeURIComponent(client.getServerUrl())}`}`;
      if (tab) {
        tab.opener = null;
        tab.location.href = url.href;
      } else {
        setMessage(
          "Браузер заблокировал новую вкладку. Разрешите всплывающие окна для открытия контроллера.",
        );
      }
    } catch (error) {
      tab?.close();
      setMessage(
        error instanceof Error ? error.message : "Контроллер не открылся.",
      );
    }
  };
  if (!view || !actor)
    return (
      <ProductionEmpty title="Готовим отдельную репетицию">
        Репетиционный режим запускается со стартовой страницы и не использует
        результаты живой игры.
      </ProductionEmpty>
    );
  if (view.mode !== "rehearsal")
    return (
      <ProductionEmpty title="Сейчас открыта живая игра">
        Вернитесь на стартовую страницу и выберите «Репетиция», чтобы создать
        изолированное состояние с виртуальными командами.
      </ProductionEmpty>
    );
  return (
    <div className={`production-rehearsal ${expanded ? "is-expanded" : ""}`}>
      <Host client={client} view={view} actor={actor} />
      <aside className="production-simulator" aria-label="Симулятор репетиции">
        <div className="production-simulator-header">
          <div>
            <span className="production-simulator-dot" aria-hidden="true" />
            <strong>Репетиция. Можно экспериментировать.</strong>
          </div>
          <button
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? "Свернуть симулятор" : "Показать симулятор"}
          </button>
        </div>
        {expanded && (
          <>
            <div className="production-simulator-controls">
              <label>
                Виртуальная команда
                <select
                  value={
                    view.teams.some((t) => t.id === teamId)
                      ? teamId
                      : view.teams[0]?.id
                  }
                  onChange={(event) => setTeamId(event.target.value)}
                >
                  {view.teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="production-simulator-buttons">
                <button
                  disabled={busy}
                  onClick={() => void simulate("connect")}
                >
                  Подключить три команды
                </button>
                <button
                  disabled={busy}
                  onClick={() => void simulate("simultaneous")}
                >
                  Три нажатия одновременно
                </button>
                <button disabled={busy} onClick={() => void simulate("buzz")}>
                  Нажать выбранной командой
                </button>
                <button
                  disabled={busy}
                  onClick={() => void simulate("correct")}
                >
                  Верный ответ
                </button>
                <button disabled={busy} onClick={() => void simulate("wrong")}>
                  Ошибка
                </button>
                <button
                  disabled={busy}
                  onClick={() => void simulate("disconnect")}
                >
                  Потерять связь
                </button>
                <button
                  disabled={busy}
                  onClick={() => void simulate("reconnect")}
                >
                  Вернуть связь
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void simulate("ability", { ability: "double" })
                  }
                >
                  Двойной удар
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void simulate("ability", { ability: "second" })
                  }
                >
                  Второй шанс
                </button>
                <button
                  disabled={busy}
                  onClick={() => void simulate("ability", { ability: "joker" })}
                >
                  Джокер
                </button>
                <button disabled={busy} onClick={() => void simulate("tie")}>
                  Смоделировать ничью
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void simulate("full")}
                >
                  {busy ? "Выполняется…" : "Прогнать всё шоу"}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Начать репетицию заново? Реальная игра не изменится.",
                      )
                    )
                      void simulate("reset");
                  }}
                >
                  Сбросить репетицию
                </button>
              </div>
            </div>
            <p className="production-simulator-message" role="status">
              {message}
            </p>
            <div
              className="production-virtual-controls"
              aria-label="Контроллеры виртуальных команд"
            >
              {view.teams.map((team) => (
                <button
                  key={team.id}
                  disabled={busy}
                  onClick={() => void openController(team.id)}
                >
                  Открыть контроллер: {team.name}
                </button>
              ))}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
