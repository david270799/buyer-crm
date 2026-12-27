import { AlertCircle, Check, ChevronDown, Inbox, type LucideIcon, MoreHorizontal, RefreshCw, X } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { createPortal } from "react-dom";

import { useSettings } from "../api/hooks";
import { formatAmountInput, formatUsdInput, krw, parseAmount, parseUsd, usdToKrw } from "../lib/format";
import { motionAllowed } from "../lib/skin";
import { canTelegramConfirm, haptic, holdClosing, telegramAsk, telegramConfirm } from "../telegram";

// --- states -----------------------------------------------------------------

export function Loading({ rows = 3, height = 72 }: { rows?: number; height?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Не удалось загрузить данные.";
  return (
    <div className="state" role="alert">
      <div className="icon">
        <AlertCircle size={22} />
      </div>
      <div>{message}</div>
      {onRetry && (
        <button className="btn small" onClick={onRetry}>
          <RefreshCw size={14} /> Повторить
        </button>
      )}
    </div>
  );
}

export function Empty({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <div className="state">
      <div className="icon">{icon ?? <Inbox size={22} />}</div>
      <div>{title}</div>
      {hint && <div className="small faint">{hint}</div>}
    </div>
  );
}

// --- sheet (bottom sheet on phones, dialog on desktop) ------------------------

/** While `dirty`, Telegram asks before the Mini App closes (pages with a form). */
export function useClosingGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return undefined;
    return holdClosing();
  }, [dirty]);
}

export function Sheet({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  // Something typed into this sheet: Telegram asks before the Mini App closes
  // (the owner, 18.12.2026); saved or closed — the question goes away.
  const release = useRef<(() => void) | null>(null);
  const markTyped = () => {
    if (!release.current) release.current = holdClosing();
  };
  useEffect(() => () => release.current?.(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  // Always on top of the page (the owner, 28.11.2026): opened from the order
  // panel on a wide screen, the sheet sat in the panel's layer and rows of the
  // list beside it were drawn over it. A portal to <body> leaves every layer.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onInput={markTyped} onChange={markTyped}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="btn icon-only ghost small" onClick={onClose} aria-label="Закрыть">
            <X size={16} />
          </button>
        </div>
        {children}
        {footer && <div className="actions">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// --- toasts -------------------------------------------------------------------

interface Toast {
  id: number;
  text: string;
  kind: "ok" | "error";
}

const ToastContext = createContext<(text: string, kind?: "ok" | "error") => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    haptic(kind === "ok" ? "success" : "error");
    setToasts((list) => [...list, { id, text, kind }]);
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Что-то пошло не так.";
}

// --- confirm ------------------------------------------------------------------

/** A yes / no question. With `text` (a plain sentence, nothing else to show)
 * Telegram draws it as its own dialog (18.12.2026); otherwise — and outside
 * Telegram — the app's sheet. Never window.confirm(): Telegram on a phone does
 * not show it and the Mini App freezes. */
export function Confirm({
  title,
  children,
  text,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
  declineLabel,
  onDecline,
}: {
  title: string;
  children?: ReactNode;
  text?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** A real «Нет» answer (not just closing): its button replaces «Отмена». */
  declineLabel?: string;
  onDecline?: () => void;
}) {
  const native = Boolean(text) && canTelegramConfirm();
  const asked = useRef(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (!native || asked.current) return;
    asked.current = true;
    if (onDecline) {
      telegramAsk({ title, message: text!, yes: confirmLabel, no: declineLabel ?? "Нет" }).then((answer) =>
        answer === "yes" ? onConfirm() : answer === "no" ? onDecline() : onClose(),
      );
      return;
    }
    telegramConfirm({ title, message: text!, action: confirmLabel, danger }).then((yes) => (yes ? onConfirm() : onClose()));
    // Asked once per opening.
      }, [native]);
  useEffect(() => {
    // The action failed (success closes the question): let it be asked again.
    if (native && wasBusy.current && !busy) onClose();
    wasBusy.current = Boolean(busy);
  }, [native, busy, onClose]);
  if (native) return null;
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onDecline ?? onClose} disabled={busy}>
            {onDecline ? (declineLabel ?? "Нет") : "Отмена"}
          </button>
          <button className={`btn ${danger ? "danger" : "primary"}`} onClick={onConfirm} disabled={busy}>
            {busy ? "Подождите…" : confirmLabel}
          </button>
        </>
      }
    >
      {children ?? <div className="small">{text}</div>}
    </Sheet>
  );
}

// --- inputs -------------------------------------------------------------------

export function Field({
  label,
  hint,
  children,
  group,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  /** Several buttons inside (not one input): a <label> would click the first one. */
  group?: boolean;
}) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="field" role={group ? "group" : undefined} aria-label={group ? label : undefined}>
      <span>{label}</span>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </Tag>
  );
}

/** Money input that shows thousands separators and reports a number (or null). */
export function MoneyInput({
  value,
  onChange,
  allowNegative,
  placeholder,
  autoFocus,
  usd,
  onUsd,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  allowNegative?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** The «₩ / $» switch — only balance top-ups (owner, 26.10.2026). */
  usd?: boolean;
  /** Dollars typed in «$» mode (null in «₩» mode) and the rate used. */
  onUsd?: (dollars: number | null, rate: number | null) => void;
}) {
  const [text, setText] = useState(value === null ? "" : formatAmountInput(String(value), allowNegative));
  // «$»: the owner types dollars, the field keeps won by the current rate (26.10.2026).
  const rate = useSettings().data?.krw_per_usd ?? null;
  const [inUsd, setInUsd] = useState(false);
  const [usdText, setUsdText] = useState("");
  useEffect(() => {
    if (inUsd) return;
    if (parseAmount(text) !== value) setText(value === null ? "" : formatAmountInput(String(value), allowNegative));
  }, [value]);
  const toggle = () => {
    haptic("select");
    if (!inUsd) {
      setUsdText(value !== null && rate ? formatUsdInput(String(Math.round((value / rate) * 100) / 100), allowNegative) : "");
    } else {
      setText(value === null ? "" : formatAmountInput(String(value), allowNegative));
    }
    if (inUsd) onUsd?.(null, null);
    else if (value !== null && rate) onUsd?.(Math.round((value / rate) * 100) / 100, rate);
    setInUsd(!inUsd);
  };
  const showSwitch = !!usd && !!rate;
  return (
    <div className={`money-input${showSwitch ? " with-switch" : ""}`}>
      <input
        className="input num"
        inputMode={allowNegative ? "text" : inUsd ? "decimal" : "numeric"}
        placeholder={inUsd ? "$" : placeholder ?? "₩"}
        value={inUsd ? usdText : text}
        autoFocus={autoFocus}
        onChange={(e) => {
          if (inUsd && rate) {
            const next = formatUsdInput(e.target.value, allowNegative);
            setUsdText(next);
            const dollars = parseUsd(next);
            onChange(dollars === null ? null : usdToKrw(dollars, rate));
            onUsd?.(dollars, rate);
            return;
          }
          const next = formatAmountInput(e.target.value, allowNegative);
          setText(next);
          onChange(parseAmount(next));
        }}
      />
      {showSwitch && (
        <button type="button" className={`money-switch${inUsd ? " on" : ""}`} onClick={toggle} aria-label={inUsd ? "Вводить в вонах" : "Вводить в долларах"}>
          {inUsd ? "$" : "₩"}
        </button>
      )}
      {inUsd && rate && (
        <div className="tiny muted money-hint">
          = {krw(value)} · 1 $ = {rate.toLocaleString("en-US")} ₩
        </div>
      )}
    </div>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      className={`checkbox ${checked ? "on" : ""}`}
      aria-pressed={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        haptic("select");
        onChange();
      }}
    >
      {checked && <Check size={14} strokeWidth={3} />}
    </button>
  );
}

/** Marks <html> while the phone's keyboard is open, for a page with a fixed bar. */
export function useKeyboardOpen(): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    let tallest = view.height;
    const check = () => {
      tallest = Math.max(tallest, view.height);
      document.documentElement.toggleAttribute("data-keyboard", view.height < tallest - 150);
    };
    view.addEventListener("resize", check);
    return () => {
      view.removeEventListener("resize", check);
      document.documentElement.removeAttribute("data-keyboard");
    };
  }, []);
}

/** One choice of a few, as a segmented bar («Настройки», 18.12.2026). */
export function Seg<T extends string>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div
      className="seg"
      role="radiogroup"
      aria-label={label}
      style={{ "--seg-count": options.length, "--seg-index": Math.max(0, options.findIndex((o) => o.value === value)) } as CSSProperties}
    >
      {/* The block slides between the choices, like the capsule of the bottom menu (27.12.2026). */}
      <span className="seg-pill" aria-hidden="true" />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "active" : ""}
          disabled={disabled}
          onClick={() => value !== o.value && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div
      className={`switch ${checked ? "on" : ""}`}
      role="switch"
      aria-checked={checked}
      tabIndex={0}
      onClick={() => onChange(!checked)}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && onChange(!checked)}
    >
      <div>
        <div>{label}</div>
        {hint && <div className="small faint">{hint}</div>}
      </div>
      <div className="track" />
    </div>
  );
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;

/**
 * Tap vs. press-and-hold on the same element (like selecting in a phone's
 * gallery). Moving the finger (scrolling) cancels the hold; the click that
 * follows a hold is swallowed, so a hold never also opens the item.
 */
export function useLongPress(onLongPress: () => void, onTap: () => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => {
        fired.current = true;
        timer.current = null;
        haptic("select");
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!start.current) return;
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > MOVE_TOLERANCE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    // Long-press on a phone would otherwise open the image / text menu.
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => {
      if (fired.current) {
        fired.current = false;
        return;
      }
      onTap();
    },
  };
}

export function useSelection() {
  const [selected, setSelected] = useState<string[]>([]);
  return useMemo(
    () => ({
      selected,
      has: (id: string) => selected.includes(id),
      toggle: (id: string) =>
        setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])),
      set: setSelected,
      clear: () => setSelected([]),
    }),
    [selected],
  );
}

const SEEN_KEY = "crm-seen-amounts";

function readSeen(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function writeSeen(id: string, value: number): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [id]: value }));
  } catch {
    /* storage unavailable */
  }
}

/** An amount that counts up only when it is news: the very first time on this
 * phone, or when it changed since it was last seen (then from the old value).
 * Otherwise it is shown at once — no animation every time the screen opens.
 * `delta` is the change since last seen (0 when nothing changed). */
export function useSeenAmount(id: string, value: number): { shown: number; delta: number } {
  const [state] = useState(() => {
    const last = readSeen()[id];
    return { from: last ?? 0, first: last === undefined };
  });
  const animate = motionAllowed() && state.from !== value;
  const [shown, setShown] = useState(animate ? state.from : value);
  const from = useRef(shown);
  const mounted = useRef(false);
  const [delta, setDelta] = useState(!state.first && animate ? value - state.from : 0);
  useEffect(() => {
    writeSeen(id, value);
    const later = mounted.current;
    mounted.current = true;
    if (!motionAllowed() || from.current === value) {
      setShown(value);
      from.current = value;
      return;
    }
    if (later) setDelta(value - from.current); // changed while the screen is open
    const start = performance.now();
    const begin = from.current;
    const duration = 700;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const current = Math.round(begin + (value - begin) * (1 - Math.pow(1 - t, 3)));
      from.current = current;
      setShown(current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [id, value]);
  return { shown, delta };
}

export function CountUp({ id, value, format }: { id: string; value: number; format: (n: number) => string }) {
  const { shown } = useSeenAmount(id, value);
  return <>{format(shown)}</>;
}

export interface MenuItem {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  danger?: boolean;
}

/** «⋯» button with a small menu for rare actions (copy, delete), so they do
 * not stand next to the everyday buttons. Closes on a tap outside or Esc. */
/** Rare things folded into one line; `note` tells what is inside. */
export function Fold({ title, note, open: start = false, children }: { title: string; note?: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="card fold">
      <button type="button" className="fold-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{title}</b>
        {!open && note && <span className="small muted">{note}</span>}
        <ChevronDown size={18} />
      </button>
      {open && <div className="fold-body">{children}</div>}
    </div>
  );
}

export function MoreMenu({
  items,
  label = "Ещё",
  buttonClassName = "btn small ghost icon-only",
  up,
}: {
  items: MenuItem[];
  label?: string;
  buttonClassName?: string;
  /** Opens above the button (a bar at the bottom of the screen). */
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="more-menu" ref={box}>
      <button
        type="button"
        className={buttonClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className={`more-pop ${up ? "up" : ""}`} role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? "danger" : ""}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              <item.icon size={16} /> {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
