import { CheckCircle2, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";

import { useToast } from "../components/ui";
import { addToHomeScreen, checkHomeScreen, haptic, type HomeScreenStatus, onHomeScreenResult } from "../telegram";

/** «Ярлык на экран» (the owner, 18.12.2026): the CRM opens from the phone's
 * home screen straight away, without looking for the bot. Telegram draws the
 * prompt itself (Bot API 8.0); the tile hides where it cannot work (an ordinary
 * browser, Telegram Desktop, old Telegram versions). */
export function HomeScreenTile() {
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
  const added = status === "added";
  return (
    <button type="button" className="set-tile" disabled={added} onClick={() => addToHomeScreen()}>
      {added ? <CheckCircle2 size={20} className="positive" /> : <Smartphone size={20} />}
      <span>
        Ярлык
        <br />
        {added ? <span className="tiny faint">уже на экране</span> : "на экран"}
      </span>
    </button>
  );
}
