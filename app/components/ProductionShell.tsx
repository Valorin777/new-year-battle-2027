import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { GameView, ShowClient } from "../../shared/model";
import "../styles/production.css";

export interface ProductionSection {
  id: string;
  label: string;
  icon: string;
  hint?: string;
}
interface Props {
  client: ShowClient;
  view: GameView | null;
  title: string;
  subtitle?: string;
  sections: ProductionSection[];
  selected: string;
  onSelect: (id: string) => void;
  children: ReactNode;
  toolbar?: ReactNode;
  inspector?: ReactNode;
}
export default function ProductionShell({
  client,
  view,
  title,
  subtitle,
  sections,
  selected,
  onSelect,
  children,
  toolbar,
  inspector,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const openPalette = () => {
    if (!dialog.current?.open) dialog.current?.showModal();
    setQuery("");
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyK") {
        event.preventDefault();
        openPalette();
      }
    };
    addEventListener("keydown", handler);
    return () => removeEventListener("keydown", handler);
  }, []);
  const connection = client.getConnection();
  return (
    <div
      className={`production-shell ${collapsed ? "production-collapsed" : ""} ${inspector ? "production-has-inspector" : ""}`}
    >
      <aside
        className="production-sidebar"
        aria-label="Боковая панель управления"
      >
        <a
          className="production-brand"
          href="#/"
          aria-label="Ёлки, это баттл! / 2027 — на стартовую страницу"
        >
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <path d="M43 0h14l4 34 27-22 10 10-22 27 24-6v14l-34 4 22 27-10 10-27-22 6 24H43l-4-34-27 22L2 78l22-27L0 57V43l34-4-22-27L22 2l27 22Z" />
          </svg>
          <span>
            ЁЛКИ, ЭТО
            <br />
            БАТТЛ! / 2027
          </span>
        </a>
        <button
          className="production-search"
          onClick={openPalette}
          title="Найти раздел — ⌘K"
        >
          <span>Найти раздел</span>
          <kbd>⌘ K</kbd>
        </button>
        <nav className="production-nav" aria-label="Рабочие пространства">
          {sections.map((section) => (
            <button
              key={section.id}
              aria-current={selected === section.id ? "page" : undefined}
              onClick={() => onSelect(section.id)}
              title={section.label}
            >
              <span className="production-nav-symbol" aria-hidden="true">
                {section.icon}
              </span>
              <span>{section.label}</span>
            </button>
          ))}
        </nav>
        <div className="production-sidebar-bottom">
          <a href="#/host">Пульт ведущего</a>
          <a href="#/admin">Подготовка шоу</a>
          <a href="#/rehearsal">Репетиция</a>
          <span
            className={`production-mode ${view?.mode === "rehearsal" ? "is-rehearsal" : ""}`}
          >
            {view?.mode === "rehearsal"
              ? "Репетиция · отдельно от игры"
              : "Живое мероприятие"}
          </span>
          <button
            className="production-collapse"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Развернуть панель" : "Свернуть панель"}
          >
            {collapsed ? "›" : "‹"}
            <span>Свернуть панель</span>
          </button>
        </div>
      </aside>
      <div className="production-main">
        <header className="production-header">
          <div>
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <div className="production-header-tools">
            {toolbar}
            <span
              className={`production-connection ${connection.status === "offline" ? "is-offline" : ""}`}
            >
              {connection.status === "rehearsal"
                ? "Локальная репетиция"
                : connection.status === "online"
                  ? "Сервер подключён"
                  : connection.status === "connecting"
                    ? "Подключение…"
                    : "Нет связи"}
            </span>
          </div>
        </header>
        {connection.status === "offline" && (
          <div className="production-alert" role="alert">
            Связь с сервером потеряна. Команды управления недоступны; состояние
            восстановится после переподключения.
          </div>
        )}
        <div className="production-body">
          <main className="production-content">{children}</main>
          {inspector && (
            <aside className="production-inspector">{inspector}</aside>
          )}
        </div>
      </div>
      <dialog
        ref={dialog}
        className="production-command-dialog"
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className="production-command-top">
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Поиск рабочего пространства"
            placeholder="Куда перейти?"
          />
          <button
            onClick={() => dialog.current?.close()}
            aria-label="Закрыть поиск"
          >
            Esc
          </button>
        </div>
        <div className="production-command-results">
          {sections
            .filter((s) =>
              s.label
                .toLocaleLowerCase("ru")
                .includes(query.toLocaleLowerCase("ru")),
            )
            .map((section) => (
              <button
                key={section.id}
                onClick={() => {
                  onSelect(section.id);
                  dialog.current?.close();
                }}
              >
                <span aria-hidden="true">{section.icon}</span>
                <div>
                  <strong>{section.label}</strong>
                  {section.hint && <small>{section.hint}</small>}
                </div>
              </button>
            ))}
          {!sections.some((s) =>
            s.label
              .toLocaleLowerCase("ru")
              .includes(query.toLocaleLowerCase("ru")),
          ) && <p>Раздел не найден. Попробуйте другое название.</p>}
        </div>
      </dialog>
    </div>
  );
}

export function ProductionEmpty({
  title = "Подключите пульт",
  children,
}: {
  title?: string;
  children?: ReactNode;
}) {
  return (
    <main className="production-empty">
      <div className="production-empty-mark" aria-hidden="true">
        ✳
      </div>
      <h1>{title}</h1>
      <p>
        {children ||
          "Войдите как ведущий или администратор, чтобы управлять шоу."}
      </p>
      <a className="production-button primary" href="#/">
        На стартовую страницу
      </a>
      <a className="production-button" href="#/rehearsal">
        Попробовать репетицию
      </a>
    </main>
  );
}
