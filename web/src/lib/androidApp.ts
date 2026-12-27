/** The Android app (the owner, 18.12.2026): the same CRM inside a WebView.
 * The app injects `window.CrmAndroid`; outside Telegram the CRM signs in with
 * a token from «вход через бота», kept on this phone only. */

interface CrmAndroidBridge {
  openExternal(url: string): void;
  version?(): string;
  setChrome?(color: string): void;
  /** App 1.2+: "finger", "face" or "" (nothing saved on the phone). */
  biometric?(): string;
  askBiometric?(request: number, title: string): void;
}

declare global {
  interface Window {
    CrmAndroid?: CrmAndroidBridge;
    __crmBiometric?: (request: number, ok: boolean) => void;
  }
}

const TOKEN_KEY = "crm-app-token";

/** The app adds «BuyerCRM-Android» to the User-Agent too: the page knows where it
 * runs even if the bridge object is missing (19.12.2026: the phone showed
 * «Откройте CRM из Telegram» inside the app). */
export function isAndroidApp(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.CrmAndroid) || /BuyerCRM-Android/.test(navigator.userAgent);
}

export function appToken(): string | null {
  if (!isAndroidApp()) return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAppToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Opens Telegram (or any outside link) from the app. */
export function openExternal(url: string): void {
  if (window.CrmAndroid) window.CrmAndroid.openExternal(url);
  // In the app without the bridge: leaving the page makes the app open the link outside.
  else if (isAndroidApp()) window.location.href = url;
  else window.open(url, "_blank", "noopener");
}

/** Fingerprint in the app (27.12.2026); null in app 1.1 and older, which cannot ask. */
export function appBiometric(): "finger" | "face" | "" | null {
  const bridge = typeof window === "undefined" ? undefined : window.CrmAndroid;
  if (!bridge?.biometric || !bridge.askBiometric) return null;
  const kind = bridge.biometric();
  return kind === "finger" || kind === "face" ? kind : "";
}

const waiting = new Map<number, (ok: boolean) => void>();
let lastRequest = 0;

/** The phone's own fingerprint window; true when the owner was recognised. */
export function askAppBiometric(title: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = ++lastRequest;
    waiting.set(request, resolve);
    window.__crmBiometric = (id, ok) => {
      waiting.get(id)?.(ok);
      waiting.delete(id);
    };
    window.CrmAndroid?.askBiometric?.(request, title);
  });
}
