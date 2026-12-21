package de.bahntools.app;

import android.annotation.SuppressLint;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Unsichtbarer Android-Browser (WebView), der bahn.de lädt. Anfragen an die
 * bahn.de-Schnittstelle werden in dieser Seite per fetch() ausgeführt, also
 * genau so, wie die bahn.de-Webseite sie selbst stellt.
 */
@CapacitorPlugin(name = "BahnWeb")
public class BahnWebPlugin extends Plugin {

    private static final String START_URL = "https://www.bahn.de/buchung/fahrplan/suche";

    private WebView web;
    private boolean ready = false;
    private final List<PluginCall> waiting = new ArrayList<>();
    private final Map<String, PluginCall> pending = new ConcurrentHashMap<>();

    /** Lädt bahn.de (einmalig) und meldet sich, wenn die Seite fertig ist. */
    @PluginMethod
    public void open(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (web == null) create();
            if (ready) call.resolve();
            else waiting.add(call);
        });
    }

    /** Verwirft den Browser, z. B. nach einer Ablehnung; beim nächsten open() wird neu geladen. */
    @PluginMethod
    public void reset(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            destroy();
            call.resolve();
        });
    }

    /** Führt fetch(path) in der bahn.de-Seite aus. */
    @PluginMethod
    public void request(PluginCall call) {
        if (web == null || !ready) {
            call.reject("bahn.de ist noch nicht geladen");
            return;
        }
        String path = call.getString("path", "");
        if (!path.startsWith("/web/api/")) {
            call.reject("Nur /web/api/ ist erlaubt");
            return;
        }
        String method = call.getString("method", "GET");
        JSObject headers = call.getObject("headers", new JSObject());
        String body = call.getString("body");
        String id = UUID.randomUUID().toString();
        pending.put(id, call);

        String js = "(async()=>{try{"
            + "const r=await fetch(" + JSONObject.quote(path) + ",{method:" + JSONObject.quote(method)
            + ",headers:" + headers.toString()
            + ",body:" + (body == null ? "undefined" : JSONObject.quote(body))
            + ",credentials:'include'});"
            + "const t=await r.text();"
            + "BahnToolsBridge.done(" + JSONObject.quote(id) + ",r.status,r.headers.get('content-type')||'',t);"
            + "}catch(e){BahnToolsBridge.fail(" + JSONObject.quote(id) + ",String(e));}})()";
        getActivity().runOnUiThread(() -> {
            if (web == null) {
                PluginCall c = pending.remove(id);
                if (c != null) c.reject("bahn.de wurde geschlossen");
                return;
            }
            web.evaluateJavascript(js, null);
        });
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void create() {
        ready = false;
        web = new WebView(getContext());
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new Bridge(), "BahnToolsBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (url != null && url.startsWith("https://www.bahn.de")) {
                    ready = true;
                    for (PluginCall c : waiting) c.resolve();
                    waiting.clear();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    for (PluginCall c : waiting) c.reject("bahn.de nicht erreichbar: " + err.getDescription());
                    waiting.clear();
                    destroy();
                }
            }
        });
        // Unsichtbar in die App hängen, damit die Seite normal läuft.
        ViewGroup root = getActivity().findViewById(android.R.id.content);
        root.addView(web, new FrameLayout.LayoutParams(1, 1));
        web.setAlpha(0f);
        web.loadUrl(START_URL);
    }

    private void destroy() {
        if (web != null) {
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.destroy();
            web = null;
        }
        ready = false;
        for (PluginCall c : pending.values()) c.reject("bahn.de wurde geschlossen");
        pending.clear();
    }

    private class Bridge {
        @JavascriptInterface
        public void done(String id, int status, String contentType, String text) {
            PluginCall c = pending.remove(id);
            if (c == null) return;
            JSObject o = new JSObject();
            o.put("status", status);
            o.put("contentType", contentType);
            o.put("text", text);
            c.resolve(o);
        }

        @JavascriptInterface
        public void fail(String id, String message) {
            PluginCall c = pending.remove(id);
            if (c != null) c.reject(message);
        }
    }
}
