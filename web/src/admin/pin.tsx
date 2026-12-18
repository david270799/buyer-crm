import { Delete, Fingerprint, Lock, ScanFace } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { ApiError, post, put } from "../api/client";
import { useSecurity } from "../api/hooks";
import { errorText, Sheet, useToast } from "../components/ui";
import {
  type Biometrics,
  biometricUnlock,
  biometrics,
  haptic,
  openBiometricSettings,
  requestBiometricAccess,
} from "../telegram";

// Remembered while this Mini App stays open (Telegram drops it on close).
const UNLOCKED = "crm-unlocked";

function readUnlocked(): boolean {
  try {
    return sessionStorage.getItem(UNLOCKED) === "1";
  } catch {
    return false;
  }
}

function writeUnlocked(): void {
  try {
    sessionStorage.setItem(UNLOCKED, "1");
  } catch {
    /* private mode: the PIN is asked again next time */
  }
}

// «Вход по отпечатку / Face ID» (the owner, 18.12.2026): kept on this phone.
// Like the PIN itself, a lock screen, not the API's protection (initData is).
const BIOMETRIC = "crm-biometric";

function biometricOn(): boolean {
  try {
    return localStorage.getItem(BIOMETRIC) === "1";
  } catch {
    return false;
  }
}

function setBiometricOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(BIOMETRIC, "1");
    else localStorage.removeItem(BIOMETRIC);
  } catch {
    /* private mode: the PIN stays */
  }
}

const REASON = "Вход в CRM";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];

/** Round phone-style keypad with dots; no system keyboard. Calls `onComplete`
 * as soon as `length` digits are typed. */
function Keypad({
  length,
  onComplete,
  busy,
  error,
  extra,
}: {
  length: number;
  onComplete: (pin: string) => Promise<boolean> | boolean;
  busy?: boolean;
  error?: string | null;
  /** Put in the empty key left of «0» (the fingerprint button). */
  extra?: ReactNode;
}) {
  const [digits, setDigits] = useState("");
  const [shake, setShake] = useState(false);
  const press = (key: string) => {
    if (busy) return;
    if (key === "⌫") {
      setDigits((d) => d.slice(0, -1));
      return;
    }
    if (!key || digits.length >= length) return;
    haptic("select");
    const next = digits + key;
    setDigits(next);
    if (next.length === length) {
      Promise.resolve(onComplete(next)).then((ok) => {
        if (!ok) {
          haptic("error");
          setShake(true);
          window.setTimeout(() => {
            setShake(false);
            setDigits("");
          }, 450);
        }
      });
    }
  };
  useEffect(() => {
    // A hardware keyboard works too (desktop panel).
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="pin">
      <div className={`pin-dots ${shake ? "shake" : ""}`} aria-label={`Введено ${digits.length} из ${length}`}>
        {Array.from({ length }, (_, i) => (
          <span key={i} className={i < digits.length ? "on" : ""} />
        ))}
      </div>
      <div className="pin-error">{error ?? ""}</div>
      <div className="pin-pad">
        {KEYS.map((key, i) =>
          key ? (
            <button
              key={i}
              type="button"
              className={`pin-key ${key === "⌫" ? "erase" : ""}`}
              onClick={() => press(key)}
              aria-label={key === "⌫" ? "Стереть" : key}
            >
              {key === "⌫" ? <Delete size={22} /> : key}
            </button>
          ) : (
            <span key={i}>{extra}</span>
          ),
        )}
      </div>
    </div>
  );
}

/** Shown before the admin app when a PIN is set. */
export function PinGate({ children }: { children: ReactNode }) {
  const security = useSecurity();
  const [unlocked, setUnlocked] = useState(readUnlocked);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState<Biometrics | null>(null);
  const length = security.data?.pin_length ?? 0;
  const open = unlocked || (!security.isLoading && (!length || !!security.error));
  const unlock = () => {
    writeUnlocked();
    setUnlocked(true);
  };
  const tryBiometric = async () => {
    if (await biometricUnlock(REASON)) {
      haptic("success");
      unlock();
    }
  };
  useEffect(() => {
    // Fingerprint / Face ID first, as soon as the lock screen shows.
    if (open || security.isLoading || !biometricOn()) return;
    let alive = true;
    biometrics().then((found) => {
      if (!alive || !found?.available || !found.granted) return;
      setBio(found);
      tryBiometric();
    });
    return () => {
      alive = false;
    };
  }, [open, security.isLoading]);
  useEffect(() => {
    // Opened without a PIN: this session stays open when a PIN is set later on.
    if (open && !unlocked) {
      writeUnlocked();
      setUnlocked(true);
    }
  }, [open, unlocked]);
  if (open) return <>{children}</>;
  if (security.isLoading) return null;
  return (
    <div className="lock-screen">
      <Lock size={26} />
      <h2>Введите PIN</h2>
      <Keypad
        length={length}
        busy={busy}
        error={error}
        extra={
          bio ? (
            <button
              type="button"
              className="pin-key erase"
              onClick={tryBiometric}
              aria-label={bio.kind === "face" ? "Войти по Face ID" : "Войти по отпечатку"}
            >
              {bio.kind === "face" ? <ScanFace size={26} /> : <Fingerprint size={26} />}
            </button>
          ) : null
        }
        onComplete={async (pin) => {
          setBusy(true);
          try {
            await post("/api/security/unlock", { pin });
            unlock();
            return true;
          } catch (e) {
            setError(e instanceof ApiError && e.status === 422 ? "Неверный PIN" : errorText(e));
            return false;
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

/** Settings → "PIN-код": set (typed twice) or turn off. */
export function PinSettings() {
  const toast = useToast();
  const security = useSecurity();
  const [setting, setSetting] = useState(false);
  const isSet = (security.data?.pin_length ?? 0) > 0;
  const save = async (pin: string | null) => {
    try {
      if (pin) writeUnlocked();
      await put("/api/security/pin", { pin });
      await security.refetch();
      toast(pin ? "PIN-код установлен" : "PIN-код выключен");
    } catch (e) {
      toast(errorText(e), "error");
    }
  };
  return (
    <div className="card pad stack">
      <h3>PIN-код</h3>
      <div className="small muted">
        {isSet
          ? "Включён: при открытии CRM нужно ввести код. Клиент его не видит. Забыли — напишите боту /pin off."
          : "Не задан. С кодом CRM не откроет тот, у кого окажется ваш телефон."}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" onClick={() => setSetting(true)}>
          {isSet ? "Сменить PIN" : "Задать PIN"}
        </button>
        {isSet && (
          <button className="btn ghost" onClick={() => save(null)}>
            Выключить
          </button>
        )}
      </div>
      {isSet && <BiometricSwitch />}
      {setting && <NewPinSheet onClose={() => setSetting(false)} onDone={(pin) => save(pin).then(() => setSetting(false))} />}
    </div>
  );
}

/** «Вход по отпечатку / Face ID» under the PIN: shown only where the phone and
 * Telegram can do it. The PIN stays the fallback. */
function BiometricSwitch() {
  const toast = useToast();
  const [bio, setBio] = useState<Biometrics | null>(null);
  const [on, setOn] = useState(biometricOn);
  useEffect(() => {
    biometrics().then(setBio);
  }, []);
  if (!bio?.available) return null;
  const name = bio.kind === "face" ? "Face ID" : "отпечатку";
  const toggle = async () => {
    if (on) {
      setBiometricOn(false);
      setOn(false);
      toast("Вход только по PIN");
      return;
    }
    if (!(await requestBiometricAccess(REASON))) {
      toast("Telegram не дал доступ — разрешите в его настройках", "error");
      openBiometricSettings();
      return;
    }
    setBiometricOn(true);
    setOn(true);
    haptic("success");
    toast(`Вход по ${name} включён`);
  };
  return (
    <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
      <div className="small">
        <div>Вход по {name}</div>
        <div className="tiny faint">PIN остаётся запасным</div>
      </div>
      <div className="chips">
        <button className={`chip ${on ? "active" : ""}`} onClick={() => !on && toggle()}>
          Вкл
        </button>
        <button className={`chip ${on ? "" : "active"}`} onClick={() => on && toggle()}>
          Выкл
        </button>
      </div>
    </div>
  );
}

const NEW_PIN_LENGTH = 4;

function NewPinSheet({ onClose, onDone }: { onClose: () => void; onDone: (pin: string) => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={first ? "Повторите PIN" : "Новый PIN (4 цифры)"} onClose={onClose}>
      <Keypad
        key={first ? "repeat" : "first"}
        length={NEW_PIN_LENGTH}
        error={error}
        onComplete={(pin) => {
          if (!first) {
            setFirst(pin);
            setError(null);
            return true;
          }
          if (pin !== first) {
            setError("Не совпало — введите заново");
            setFirst(null);
            return false;
          }
          onDone(pin);
          return true;
        }}
      />
    </Sheet>
  );
}
