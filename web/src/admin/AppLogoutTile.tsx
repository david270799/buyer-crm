import { LogOut } from "lucide-react";
import { useState } from "react";

import { post } from "../api/client";
import { Confirm } from "../components/ui";
import { isAndroidApp, setAppToken } from "../lib/androidApp";

/** «Выйти» — only in the Android app: ends this phone's sign-in. */
export function AppLogoutTile() {
  const [asking, setAsking] = useState(false);
  if (!isAndroidApp()) return null;
  const leave = async () => {
    try {
      await post("/api/app/logout");
    } catch {
      /* signed out on the phone anyway */
    }
    setAppToken(null);
    window.location.reload();
  };
  return (
    <>
      <button type="button" className="set-tile" onClick={() => setAsking(true)}>
        <LogOut size={20} />
        <span>
          Выйти
          <br />
          из приложения
        </span>
      </button>
      {asking && (
        <Confirm
          title="Выйти из приложения?"
          text="Чтобы войти снова, понадобится подтверждение в боте."
          confirmLabel="Выйти"
          danger
          onClose={() => setAsking(false)}
          onConfirm={leave}
        />
      )}
    </>
  );
}
