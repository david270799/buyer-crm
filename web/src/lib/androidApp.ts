/** The Android app (the owner, 18.12.2026): the same CRM inside a WebView.
 * The app injects `window.CrmAndroid`; outside Telegram the CRM signs in with
 * a token from «вход через бота», kept on this phone only. */

interface CrmAndroidBridge {
  openExternal(url: string): void;
  version?(): string;
  setChrome?(color: string): void;
}

declare global {
  interface Window {
    CrmAndroid?: CrmAndroidBridge;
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
