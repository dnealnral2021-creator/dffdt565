package os.nuriel.jarvis;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * הגשר בין הממשק לאנדרואיד (window.JarvisNative):
 * - מפתחות: נשמרים מוצפנים (KeyVault). הממשק יכול לשמור, למחוק ולדעת אם יש מפתח וסופו, אבל לא לקרוא אותו.
 * - בקשות: רק לארבעת הספקים, בכתובות הקבועות כאן. המפתח נוסף כאן לכותרת. תשובות בהזרמה חוזרות שורה אחרי שורה.
 * - קול: זיהוי דיבור (SpeechRecognizer) ודיבור (TextToSpeech) בעברית, של המכשיר.
 * אירועים חוזרים לממשק דרך Jarvis._native({...}).
 */
final class NativeBridge {
    /** הספקים היחידים שהגשר פונה אליהם: הכתובת והכותרת של המפתח. */
    private static final Map<String, String> BASE = Map.of(
            "gemini", "https://generativelanguage.googleapis.com",
            "anthropic", "https://api.anthropic.com",
            "openrouter", "https://openrouter.ai/api",
            "huggingface", "https://router.huggingface.co");
    private static final int REQ_MIC = 7;

    private final MainActivity activity;
    private final WebView web;
    private final KeyVault vault;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> open = new ConcurrentHashMap<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private String pendingLang = null;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    NativeBridge(MainActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        this.vault = new KeyVault(activity);
        tts = new TextToSpeech(activity, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                tts.setLanguage(new Locale("he", "IL"));
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { emit(obj("type", "tts", "state", "start")); }
                    @Override public void onDone(String id) { emit(obj("type", "tts", "state", "end")); }
                    @Override public void onError(String id) { emit(obj("type", "tts", "state", "end")); }
                });
            }
        });
    }

    // ------------------------------------------------------------------ אירועים לממשק
    private static JSONObject obj(Object... kv) {
        JSONObject o = new JSONObject();
        try { for (int i = 0; i + 1 < kv.length; i += 2) o.put(String.valueOf(kv[i]), kv[i + 1]); } catch (Exception ignored) { }
        return o;
    }

    private void emit(JSONObject ev) {
        String js = "window.Jarvis && Jarvis._native(" + JSONObject.quote(ev.toString()) + ")";
        main.post(() -> web.evaluateJavascript(js, null));
    }

    // ------------------------------------------------------------------ מפתחות
    private static boolean knownProvider(String p) { return p != null && BASE.containsKey(p); }

    /** {"gemini":{"has":true,"hint":"…a1b2"}, …} — רק "יש/אין" וארבעת התווים האחרונים. */
    @JavascriptInterface
    public String keys() {
        JSONObject out = new JSONObject();
        for (String p : BASE.keySet()) {
            String k = vault.get(p);
            try { out.put(p, obj("has", k != null, "hint", k != null && k.length() > 8 ? "…" + k.substring(k.length() - 4) : "")); } catch (Exception ignored) { }
        }
        return out.toString();
    }

    @JavascriptInterface
    public boolean setKey(String provider, String key) {
        if (!knownProvider(provider) || key == null) return false;
        String k = key.trim();
        if (k.length() < 10 || k.length() > 500 || k.matches(".*\\s.*")) return false;
        try { vault.put(provider, k); return true; } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public void deleteKey(String provider) { if (knownProvider(provider)) vault.remove(provider); }

    // ------------------------------------------------------------------ בקשות לספקים
    /**
     * בקשה לספק. path מתחיל ב־/ (בלי כתובת מלאה). stream=true: כל שורה בתשובה חוזרת כאירוע chunk (באצוות קטנות),
     * ובסוף done עם הסטטוס. בלי הזרמה: done עם הגוף. שגיאה: done עם הסטטוס וגוף השגיאה.
     */
    @JavascriptInterface
    public void request(String id, String provider, String method, String path, String body, boolean stream) {
        pool.execute(() -> {
            HttpURLConnection c = null;
            try {
                if (!knownProvider(provider) || path == null || !path.startsWith("/") || path.contains("://") || path.contains("..") || path.startsWith("//")) {
                    emit(obj("type", "done", "id", id, "status", 0, "body", "bad_request"));
                    return;
                }
                String key = vault.get(provider);
                if (key == null) { emit(obj("type", "done", "id", id, "status", 0, "body", "no_key")); return; }
                c = (HttpURLConnection) new URL(BASE.get(provider) + path).openConnection();
                open.put(id, c);
                c.setRequestMethod("POST".equals(method) ? "POST" : "GET");
                c.setConnectTimeout(20_000);
                c.setReadTimeout(stream ? 300_000 : 60_000);
                c.setRequestProperty("Accept", stream ? "text/event-stream" : "application/json");
                c.setRequestProperty("User-Agent", "Jarvis-Android/1.0");
                switch (provider) {
                    case "gemini": c.setRequestProperty("x-goog-api-key", key); break;
                    case "anthropic": c.setRequestProperty("x-api-key", key); c.setRequestProperty("anthropic-version", "2023-06-01"); break;
                    case "openrouter": c.setRequestProperty("Authorization", "Bearer " + key); c.setRequestProperty("X-Title", "Jarvis"); break;
                    default: c.setRequestProperty("Authorization", "Bearer " + key);
                }
                if (body != null && "POST".equals(method)) {
                    byte[] b = body.getBytes(StandardCharsets.UTF_8);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setFixedLengthStreamingMode(b.length);
                    try (OutputStream os = c.getOutputStream()) { os.write(b); }
                }
                int status = c.getResponseCode();
                if (status >= 400) {
                    emit(obj("type", "done", "id", id, "status", status, "body", readAll(c.getErrorStream(), 20_000)));
                    return;
                }
                if (!stream) {
                    emit(obj("type", "done", "id", id, "status", status, "body", readAll(c.getInputStream(), 8_000_000)));
                    return;
                }
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                    List<String> batch = new ArrayList<>();
                    long last = System.currentTimeMillis();
                    String line;
                    while ((line = r.readLine()) != null) {
                        batch.add(line);
                        if (System.currentTimeMillis() - last > 40 || batch.size() >= 64) {
                            emit(obj("type", "chunk", "id", id, "lines", new JSONArray(batch)));
                            batch = new ArrayList<>();
                            last = System.currentTimeMillis();
                        }
                    }
                    if (!batch.isEmpty()) emit(obj("type", "chunk", "id", id, "lines", new JSONArray(batch)));
                }
                emit(obj("type", "done", "id", id, "status", status, "body", ""));
            } catch (Exception e) {
                boolean cancelled = !open.containsKey(id);
                emit(obj("type", "done", "id", id, "status", cancelled ? -1 : 0, "body", cancelled ? "cancelled" : ("network: " + e.getClass().getSimpleName())));
            } finally {
                open.remove(id);
                if (c != null) c.disconnect();
            }
        });
    }

    @JavascriptInterface
    public void cancel(String id) {
        HttpURLConnection c = open.remove(id);
        if (c != null) pool.execute(c::disconnect);
    }

    private static String readAll(InputStream in, int max) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0 && out.size() < max) out.write(buf, 0, n);
        in.close();
        return out.toString("UTF-8");
    }

    // ------------------------------------------------------------------ זיהוי דיבור
    @JavascriptInterface
    public void listen(String lang) {
        main.post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) { emit(obj("type", "stt", "state", "error", "text", "אין במכשיר שירות לזיהוי דיבור. אפשר להשתמש בהכתבה של המקלדת.")); return; }
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                pendingLang = lang;
                activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            startRecognizer(lang);
        });
    }

    void onPermissionResult(int code, boolean granted) {
        if (code != REQ_MIC) return;
        if (granted && pendingLang != null) startRecognizer(pendingLang);
        else if (!granted) emit(obj("type", "stt", "state", "error", "text", "אין הרשאה למיקרופון. אפשר לאשר בהגדרות של הטלפון."));
        pendingLang = null;
    }

    private void startRecognizer(String lang) {
        if (recognizer != null) recognizer.destroy();
        recognizer = SpeechRecognizer.createSpeechRecognizer(activity);
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle b) { emit(obj("type", "stt", "state", "listening")); }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float db) { }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { emit(obj("type", "stt", "state", "processing")); }
            @Override public void onError(int err) {
                String msg = err == SpeechRecognizer.ERROR_NO_MATCH || err == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "לא שמעתי כלום. אפשר לנסות שוב."
                        : err == SpeechRecognizer.ERROR_NETWORK || err == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "זיהוי הדיבור צריך חיבור לאינטרנט."
                        : err == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "אין הרשאה למיקרופון." : "זיהוי הדיבור נכשל (" + err + ").";
                emit(obj("type", "stt", "state", "error", "text", msg));
            }
            @Override public void onResults(Bundle b) {
                ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                emit(obj("type", "stt", "state", "final", "text", r != null && !r.isEmpty() ? r.get(0) : ""));
            }
            @Override public void onPartialResults(Bundle b) {
                ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (r != null && !r.isEmpty()) emit(obj("type", "stt", "state", "partial", "text", r.get(0)));
            }
            @Override public void onEvent(int t, Bundle b) { }
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang == null || lang.isEmpty() ? "he-IL" : lang);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        recognizer.startListening(i);
    }

    @JavascriptInterface
    public void stopListening() { main.post(() -> { if (recognizer != null) recognizer.stopListening(); }); }

    // ------------------------------------------------------------------ דיבור
    @JavascriptInterface
    public boolean canSpeak() { return ttsReady; }

    @JavascriptInterface
    public void speak(String text) {
        if (!ttsReady || text == null) return;
        String t = text.length() > 3900 ? text.substring(0, 3900) : text;
        tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "jarvis");
    }

    @JavascriptInterface
    public void stopSpeaking() { if (ttsReady) tts.stop(); }

    // ------------------------------------------------------------------ שונות
    @JavascriptInterface
    public void openExternal(String url) {
        if (url != null && url.startsWith("https://")) main.post(() -> activity.openExternal(url));
    }

    /** פותח את ג'רוויס שבמחשב (רשת ביתית) בחלון נפרד, בלי גישה לגשר ולמפתחות. */
    @JavascriptInterface
    public boolean openRemote(String url) {
        if (url == null || !url.matches("^https://[\\w.\\-]+(:\\d{2,5})?(/.*)?$")) return false;
        main.post(() -> activity.startActivity(new Intent(activity, RemoteActivity.class).putExtra("url", url)));
        return true;
    }

    // ------------------------------------------------------------------ קבצים (מודלים בתלת־ממד, תמונות)
    /**
     * שומר קובץ בתיקייה הורדות/Jarvis (MediaStore, בלי הרשאות נוספות). שם בטוח בלבד, עד 50MB.
     * מחזיר {"ok":true,"path":"Download/Jarvis/x.glb","uri":"content://…"} או {"ok":false,"error":"…"}.
     */
    @JavascriptInterface
    public String saveFile(String name, String mime, String base64) {
        try {
            if (name == null || !name.matches("^[\\p{L}\\p{N} _.\\-]{1,80}\\.(glb|stl|obj|png)$")) return obj("ok", false, "error", "שם קובץ לא תקין").toString();
            if (mime == null || !mime.matches("^(model/gltf-binary|model/stl|model/obj|image/png|application/octet-stream|text/plain)$")) return obj("ok", false, "error", "סוג קובץ לא תקין").toString();
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            if (data.length == 0 || data.length > 50_000_000) return obj("ok", false, "error", "הקובץ ריק או גדול מדי").toString();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.RELATIVE_PATH, "Download/Jarvis");
            ContentResolver cr = activity.getContentResolver();
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) return obj("ok", false, "error", "לא הצלחתי ליצור את הקובץ").toString();
            try (OutputStream os = cr.openOutputStream(uri)) { os.write(data); }
            return obj("ok", true, "path", "Download/Jarvis/" + name, "uri", uri.toString()).toString();
        } catch (Exception e) {
            return obj("ok", false, "error", "השמירה נכשלה: " + e.getClass().getSimpleName()).toString();
        }
    }

    /** משתף קובץ ששמרנו (רק content:// של האפליקציה, מ־saveFile) לאפליקציה אחרת: וואטסאפ, Blender, מדפסת תלת־ממד… */
    @JavascriptInterface
    public void shareFile(String uri, String mime) {
        if (uri == null || !uri.startsWith("content://media/")) return;
        main.post(() -> {
            Intent send = new Intent(Intent.ACTION_SEND).setType(mime == null ? "application/octet-stream" : mime)
                    .putExtra(Intent.EXTRA_STREAM, Uri.parse(uri)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try { activity.startActivity(Intent.createChooser(send, "שיתוף")); } catch (Exception ignored) { }
        });
    }

    @JavascriptInterface
    public String version() { return "1.1.0"; }

    void destroy() {
        for (HttpURLConnection c : open.values()) c.disconnect();
        open.clear();
        pool.shutdownNow();
        if (recognizer != null) recognizer.destroy();
        if (tts != null) tts.shutdown();
    }
}
