import { Loader2, LogIn, Send } from "lucide-react";
import { useEffect, useState } from "react";

import { ApiError, post } from "./api/client";
import { openExternal, setAppToken } from "./lib/androidApp";

type Started = { nonce: string; code: string; start: string; link: string | null };
type Poll = { status: "pending" | "approved" | "rejected" | "expired"; token: string | null };

/** «Вход через бота» in the Android app (the owner, 18.12.2026): the bot
 * shows the same code and «Разрешить вход»; the app then remembers the sign-in. */
export function AppLogin({ onSignedIn, reason }: { onSignedIn: () => void; reason?: string }) {
  const [started, setStarted] = useState<Started | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(reason ?? null);

  const begin = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const s = await post<Started>("/api/app/login");
      setStarted(s);
      if (s.link) openExternal(s.link);
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : "Нет связи с сервером.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!started) return undefined;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await post<Poll>("/api/app/login/poll", { nonce: started.nonce });
        if (stopped) return;
        if (r.status === "approved" && r.token) {
          setAppToken(r.token);
          onSignedIn();
        } else if (r.status === "rejected" || r.status === "expired") {
          setStarted(null);
          setProblem(r.status === "rejected" ? "Вход отклонён в боте." : "Время вышло — нажмите «Войти» ещё раз.");
        }
      } catch {
        /* no network for a moment: the next tick tries again */
      }
    };
    const id = window.setInterval(tick, 2000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [started, onSignedIn]);

  return (
    <div className="center-screen">
      <div className="card login-card stack" style={{ alignItems: "center", textAlign: "center" }}>
        <div className="state" style={{ padding: 0 }}>
          <div className="icon">
            <LogIn size={22} />
          </div>
        </div>
        <h2>Buyer CRM</h2>
        {started ? (
          <>
            <div className="muted small">В боте должен быть тот же код:</div>
            <div className="login-code num">{started.code}</div>
            <div className="muted small">
              {started.link
                ? "Нажмите в боте «Разрешить вход» и вернитесь сюда."
                : `Напишите боту: /start ${started.start}`}
            </div>
            <div className="row small muted" style={{ gap: 8 }}>
              <Loader2 size={16} className="spin" /> Жду подтверждения…
            </div>
            {started.link && (
              <button className="btn" onClick={() => openExternal(started.link!)}>
                <Send size={16} /> Открыть бота ещё раз
              </button>
            )}
          </>
        ) : (
          <>
            <div className="muted small">Вход один раз — через вашего бота в Telegram.</div>
            {problem && <div className="small negative">{problem}</div>}
            <button className="btn primary" disabled={busy} onClick={begin}>
              {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Войти через Telegram
            </button>
          </>
        )}
      </div>
    </div>
  );
}
