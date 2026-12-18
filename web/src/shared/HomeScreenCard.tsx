import { CheckCircle2, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";

import { useToast } from "../components/ui";
import { addToHomeScreen, checkHomeScreen, haptic, type HomeScreenStatus, onHomeScreenResult } from "../telegram";

/** «Ярлык на главном экране» (the owner, 18.12.2026): the CRM opens from the
 * phone's home screen straight away, without looking for the bot. Telegram
 * draws the prompt itself (Bot API 8.0); the card hides where it cannot work
 * (an ordinary browser, Telegram Desktop, old Telegram versions). */
export function HomeScreenCard() {
  const toast = useToast();
  const [status, setStatus] = useState<HomeScreenStatus | null>(null);

  useEffect(() => {
    let alive = true;
    checkHomeScreen().then((found) => {
      if (alive) setStatus(found);
    });
    const stop = onHomeScreenResult(
      () => {
        haptic("success");
        setStatus("added");
        toast("Ярлык добавлен на главный экран");
      },
      () => toast("Ярлык не добавлен", "error"),
    );
    return () => {
      alive = false;
      stop();
    };
  }, [toast]);

  if (status === null || status === "unsupported") return null;
  return (
    <div className="card pad stack">
      <h3>Ярлык на главном экране</h3>
      {status === "added" ? (
        <div className="row small" style={{ gap: 8 }}>
          <CheckCircle2 size={16} /> Ярлык уже на главном экране — CRM открывается с него сразу.
        </div>
      ) : (
        <>
          <div className="small muted">
            Значок CRM на экране телефона, как у обычного приложения: открывает CRM сразу, без поиска бота в
            Telegram.
          </div>
          <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => addToHomeScreen()}>
            <Smartphone size={16} /> Добавить на главный экран
          </button>
        </>
      )}
    </div>
  );
}
