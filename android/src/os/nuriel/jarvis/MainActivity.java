package os.nuriel.jarvis;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * החלון הראשי: WebView שמציג את הממשק מתוך האפליקציה עצמה (assets/www), בכתובת https פנימית.
 * הממשק לא יוצא לאינטרנט בעצמו: כל בקשה לספקי ה־AI עוברת דרך NativeBridge, שמוסיף את המפתח.
 * כל קישור לאתר חיצוני נפתח בדפדפן של הטלפון ולא בתוך האפליקציה.
 */
public class MainActivity extends Activity {
    static final String ORIGIN = "https://app.jarvis.local/";
    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html"); MIME.put("js", "text/javascript"); MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css"); MIME.put("png", "image/png"); MIME.put("svg", "image/svg+xml");
        MIME.put("woff2", "font/woff2"); MIME.put("json", "application/json");
    }

    private WebView web;
    private NativeBridge bridge;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);
        web.setBackgroundColor(0xFF05070D);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (!url.startsWith(ORIGIN)) return null;
                String path = req.getUrl().getPath();
                if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
                if (path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open("www" + path);
                    String ext = path.substring(path.lastIndexOf('.') + 1);
                    WebResourceResponse r = new WebResourceResponse(MIME.getOrDefault(ext, "application/octet-stream"), "utf-8", in);
                    Map<String, String> h = new HashMap<>();
                    h.put("Cache-Control", "no-cache");
                    h.put("X-Content-Type-Options", "nosniff");
                    r.setResponseHeaders(h);
                    return r;
                } catch (IOException e) {
                    return notFound();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(ORIGIN)) return false;
                if (url.startsWith("https://")) openExternal(url);
                return true; // שום ניווט החוצה בתוך החלון שיש לו גישה לגשר
            }
        });
        bridge = new NativeBridge(this, web);
        web.addJavascriptInterface(bridge, "JarvisNative");
        setContentView(web);
        web.loadUrl(ORIGIN + "index.html");
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", null);
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    void openExternal(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        bridge.onPermissionResult(code, results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }

    @Override
    public void onBackPressed() {
        // הממשק מטפל בחזרה (סגירת עמודים); אם אין לאן לחזור, יוצאים
        web.evaluateJavascript("window.Jarvis && Jarvis.back ? Jarvis.back() : false", v -> {
            if (!"true".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onPause() { super.onPause(); bridge.stopListening(); }

    @Override
    protected void onDestroy() {
        bridge.destroy();
        web.destroy();
        super.onDestroy();
    }
}
