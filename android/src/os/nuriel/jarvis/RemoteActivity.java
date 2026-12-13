package os.nuriel.jarvis;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.security.MessageDigest;
import java.security.cert.X509Certificate;

/**
 * ג'רוויס שבמחשב (השרת המוצפן ברשת הביתית). התעודה שלו נוצרת במחשב, ולכן היא לא "מוכרת":
 * בפעם הראשונה מציגים את טביעת האצבע שלה (SHA-1 ו־SHA-256), והמשתמש משווה למה שמופיע בהגדרות ג'רוויס במחשב.
 * אחרי אישור, רק התעודה הזו מתקבלת מהכתובת הזו; תעודה אחרת נחסמת עם אזהרה.
 * לחלון הזה אין גשר: הדף שבמחשב לא יכול לגשת למפתחות שבטלפון.
 */
public class RemoteActivity extends Activity {
    private WebView web;
    private PermissionRequest pendingMic;
    private SharedPreferences pins;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        pins = getSharedPreferences("pins", MODE_PRIVATE);
        String url = getIntent().getStringExtra("url");
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setBackgroundColor(0xFF05070D);
        final String host = Uri.parse(url).getAuthority();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                X509Certificate cert = error.getCertificate().getX509Certificate();
                String sha256 = fingerprint(cert, "SHA-256"), sha1 = fingerprint(cert, "SHA-1");
                if (sha256 == null || !host.equals(Uri.parse(error.getUrl()).getAuthority())) { handler.cancel(); return; }
                String pinned = pins.getString(host, null);
                if (sha256.equals(pinned)) { handler.proceed(); return; }
                if (pinned != null) {
                    handler.cancel();
                    new AlertDialog.Builder(RemoteActivity.this)
                            .setTitle("התעודה של המחשב השתנתה")
                            .setMessage("התעודה בכתובת " + host + " שונה מזו שאישרת. אם לא יצרת אותה מחדש בג'רוויס במחשב, ייתכן שמישהו מתחזה אליו.\n\nSHA-1:\n" + sha1 + "\n\nSHA-256:\n" + sha256)
                            .setPositiveButton("לאשר את החדשה", (d, w) -> { pins.edit().putString(host, sha256).apply(); web.reload(); })
                            .setNegativeButton("ביטול", (d, w) -> finish())
                            .setCancelable(false).show();
                    return;
                }
                new AlertDialog.Builder(RemoteActivity.this)
                        .setTitle("חיבור לג'רוויס במחשב")
                        .setMessage("כדי לוודא שזה באמת המחשב שלך, משווים את טביעת האצבע למה שמופיע בג'רוויס במחשב (הגדרות › ג'רוויס בטלפון, בתחתית הכרטיס):\n\nSHA-1:\n" + sha1 + "\n\nSHA-256:\n" + sha256)
                        .setPositiveButton("זהה, להתחבר", (d, w) -> { pins.edit().putString(host, sha256).apply(); handler.proceed(); })
                        .setNegativeButton("ביטול", (d, w) -> { handler.cancel(); finish(); })
                        .setCancelable(false).show();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !host.equals(req.getUrl().getAuthority()); // נשארים רק במחשב של המשתמש
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest req) {
                // המיקרופון בדף של המחשב (הקלטה שמתומללת במחשב)
                for (String r : req.getResources()) {
                    if (!PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) { req.deny(); return; }
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else { pendingMic = req; requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 9); }
            }
        });
        setContentView(web);
        web.loadUrl(url);
    }

    static String fingerprint(X509Certificate cert, String alg) {
        try {
            byte[] d = MessageDigest.getInstance(alg).digest(cert.getEncoded());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < d.length; i++) { if (i > 0) sb.append(':'); sb.append(String.format("%02x", d[i])); }
            return sb.toString();
        } catch (Exception e) { return null; }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (pendingMic == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) pendingMic.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else pendingMic.deny();
        pendingMic = null;
    }

    @Override
    public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    @Override
    protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
