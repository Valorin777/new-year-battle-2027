import { useState } from "react";
import type { ShowClient } from "../../shared/model";

export default function ResetGame({ client }: { client: ShowClient }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (client.getActor()?.role !== "admin") return null;
  async function reset() {
    if (busy || !window.confirm("Сбросить игру для всех?\n\nОчки и ответы обнулятся. Все игроки выйдут из команд и смогут зайти заново по прежней ссылке. Названия команд, задания и музыка сохранятся.")) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await client.command({ type: "reset", clearPlayers: true });
      setMessage(result.ok ? "Игра сброшена. Можно подключаться заново." : result.error || "Не удалось сбросить игру.");
    } catch {
      setMessage("Нет подтверждения. Проверьте подключение и состав команд.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={{ textAlign: "center", marginBlock: "1rem" }}>
      <button type="button" className="production-button danger" style={{ minHeight: 48 }} disabled={busy} onClick={reset}>
        {busy ? "Сбрасываем…" : "Сбросить игру"}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
