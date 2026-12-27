package com.buyercrm.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.view.View;
import android.view.WindowInsetsController;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Buyer CRM for Android: the CRM web app (the same one as the Telegram Mini App)
 * in a full-screen WebView. The CRM itself updates from the server, so this
 * shell rarely needs a new version.
 *
 * <p>What the shell adds over a browser tab (the owner, 18.12.2026):
 * <ul>
 *   <li>Typing survives switching apps: when the owner leaves through «recent apps»
 *       while typing, the field, its text and the cursor are remembered; on return
 *       the same field gets the focus again and the keyboard comes back.</li>
 *   <li>The screen is not rebuilt on keyboard, theme or size changes
 *       (configChanges in the manifest), so nothing typed is lost.</li>
 *   <li>Fingerprint instead of the CRM's PIN (27.12.2026): the phone's own prompt.</li>
 *   <li>Photos from the gallery, Telegram and shop links in their own apps,
 *       the system «Back» button walks back through CRM screens.</li>
 * </ul>
 */
public class MainActivity extends Activity {
    private static final int FILE_REQUEST = 1;

    /** Remembers the focused text field (and cursor) when the app goes to the background. */
    private static final String REMEMBER_JS =
            "(function(){var e=document.activeElement;"
                    + "var ok=!!e&&(e.isContentEditable||e.tagName==='TEXTAREA'||(e.tagName==='INPUT'"
                    + "&&!/^(button|submit|checkbox|radio|file|range|color|reset|image|hidden)$/i.test(e.type)));"
                    + "var s=null,t=null;if(ok){try{s=e.selectionStart;t=e.selectionEnd}catch(x){}}"
                    + "window.__crmRestore=ok?{el:e,s:s,t:t}:null;return ok?'1':'0'})()";

    /** Puts the focus back into that field (its text was never touched). */
    private static final String RESTORE_JS =
            "(function(){var r=window.__crmRestore;window.__crmRestore=null;"
                    + "if(!r||!r.el||!document.contains(r.el))return '0';"
                    + "r.el.focus({preventScroll:true});"
                    + "try{if(r.s!=null)r.el.setSelectionRange(r.s,r.t)}catch(x){}"
                    + "return '1'})()";

    private WebView web;
    private Uri home;
    private ValueCallback<Uri[]> fileCallback;
    private boolean restoreTyping;
    private long pausedAt;
    private CancellationSignal biometricCancel;

    /** Back after this long: the page is reloaded, so a CRM update reaches the phone. */
    private static final long RELOAD_AFTER_MS = 30 * 60 * 1000;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        home = Uri.parse(BuildConfig.CRM_URL);

        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setTextZoom(100); // the CRM sizes its own text
        settings.setSupportZoom(false);
        settings.setAllowFileAccess(false);
        settings.setUserAgentString(
                settings.getUserAgentString() + " BuyerCRM-Android/" + BuildConfig.VERSION_NAME);

        web.addJavascriptInterface(new Bridge(), "CrmAndroid");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener(
                (url, userAgent, disposition, mimeType, length) -> openExternal(Uri.parse(url)));

        if (state == null || web.restoreState(state) == null) {
            web.loadUrl(home.toString());
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out); // after Android closes the app in the background: the same screen
    }

    @Override
    protected void onPause() {
        // The page keeps running (no web.onPause): the «Войти» screen goes on waiting
        // for the bot while the owner is in Telegram.
        web.evaluateJavascript(REMEMBER_JS, value -> restoreTyping = "\"1\"".equals(value));
        pausedAt = System.currentTimeMillis();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // A long break and nothing being typed: start from a fresh page (new CRM version).
        if (pausedAt > 0 && System.currentTimeMillis() - pausedAt > RELOAD_AFTER_MS && !restoreTyping) {
            web.reload();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus || !restoreTyping) return;
        restoreTyping = false;
        web.requestFocus();
        web.evaluateJavascript(RESTORE_JS, value -> {
            if ("\"1\"".equals(value)) showKeyboard();
        });
    }

    private void showKeyboard() {
        // A short delay: the IME connects to the WebView only after it has the focus.
        web.postDelayed(() -> {
            InputMethodManager imm = getSystemService(InputMethodManager.class);
            if (imm != null) imm.showSoftInput(web, InputMethodManager.SHOW_IMPLICIT);
        }, 150);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_REQUEST || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                result = new Uri[count];
                for (int i = 0; i < count; i++) result[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                result = new Uri[] {data.getData()};
            }
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    private boolean isCrm(Uri url) {
        return url.getHost() != null && url.getHost().equalsIgnoreCase(home.getHost());
    }

    private void openExternal(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException ignored) {
            // nothing on the phone opens this link
        }
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (isCrm(url)) return false;
            openExternal(url); // Telegram, shops: in their own apps
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            String html = "<html><head><meta name='viewport' content='width=device-width'>"
                    + "<style>body{font-family:sans-serif;display:flex;flex-direction:column;"
                    + "align-items:center;justify-content:center;height:90vh;margin:0;"
                    + "background:#f4f3ef;color:#1b1c1e;text-align:center}"
                    + "a{margin-top:16px;padding:12px 22px;border-radius:12px;background:#263140;"
                    + "color:#fff;text-decoration:none}</style></head><body>"
                    + "<div>" + getString(R.string.no_network) + "</div>"
                    + "<a href='" + home + "'>" + getString(R.string.retry) + "</a></body></html>";
            view.loadDataWithBaseURL(home.toString(), html, "text/html", "utf-8", home.toString());
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        @SuppressWarnings("deprecation")
        public boolean onShowFileChooser(
                WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            Intent pick = params.createIntent();
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            try {
                startActivityForResult(pick, FILE_REQUEST);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }
    }

    /** Android 10+ with a fingerprint (or a face) saved in the phone's settings. */
    @SuppressWarnings("deprecation")
    private boolean biometricReady() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        BiometricManager manager = getSystemService(BiometricManager.class);
        if (manager == null) return false;
        int state = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                : manager.canAuthenticate();
        return state == BiometricManager.BIOMETRIC_SUCCESS;
    }

    /** The phone's fingerprint prompt; the page gets the answer in `__crmBiometric`. */
    private void askBiometric(int request, String title) {
        if (!biometricReady()) {
            answerBiometric(request, false);
            return;
        }
        if (biometricCancel != null) biometricCancel.cancel();
        biometricCancel = new CancellationSignal();
        try {
            new BiometricPrompt.Builder(this)
                    .setTitle(title)
                    .setConfirmationRequired(false)
                    // «Ввести PIN»: Android reports it as an error, which leaves the PIN screen.
                    .setNegativeButton(getString(R.string.use_pin), getMainExecutor(),
                            (dialog, which) -> answerBiometric(request, false))
                    .build()
                    .authenticate(biometricCancel, getMainExecutor(),
                            new BiometricPrompt.AuthenticationCallback() {
                                @Override
                                public void onAuthenticationSucceeded(
                                        BiometricPrompt.AuthenticationResult result) {
                                    answerBiometric(request, true);
                                }

                                @Override
                                public void onAuthenticationError(int code, CharSequence text) {
                                    answerBiometric(request, false);
                                }
                            });
        } catch (RuntimeException e) {
            answerBiometric(request, false); // the PIN screen stays
        }
    }

    private void answerBiometric(int request, boolean ok) {
        web.evaluateJavascript(
                "window.__crmBiometric&&window.__crmBiometric(" + request + "," + ok + ")", null);
    }

    /** `window.CrmAndroid` for the CRM page (web/src/lib/androidApp.ts). Public, as
     * WebView calls its methods by reflection. */
    public class Bridge {
        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> MainActivity.this.openExternal(Uri.parse(url)));
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }

        /** Which name the CRM shows: «finger», «face» or empty when there is nothing to use. */
        @JavascriptInterface
        public String biometric() {
            if (!biometricReady()) return "";
            boolean finger = getPackageManager().hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
            return finger ? "finger" : "face";
        }

        @JavascriptInterface
        public void askBiometric(int request, String title) {
            runOnUiThread(() -> MainActivity.this.askBiometric(request, title));
        }

        /** The status and navigation bars take the page's background colour. */
        @JavascriptInterface
        public void setChrome(String color) {
            runOnUiThread(() -> {
                int value;
                try {
                    value = Color.parseColor(color);
                } catch (IllegalArgumentException e) {
                    return;
                }
                getWindow().setStatusBarColor(value);
                getWindow().setNavigationBarColor(value);
                web.setBackgroundColor(value);
                boolean light = Color.luminance(value) > 0.5f;
                setLightBars(light);
            });
        }
    }

    @SuppressWarnings("deprecation")
    private void setLightBars(boolean light) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller == null) return;
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(light ? flags : 0, flags);
        } else {
            View decor = getWindow().getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int current = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(light ? current | flags : current & ~flags);
        }
    }
}
