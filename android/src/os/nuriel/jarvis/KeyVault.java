package os.nuriel.jarvis;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * מפתחות ה־API מוצפנים ב־AES-GCM עם מפתח שנוצר ונשמר ב־Android Keystore (לא ניתן להוציא אותו מהמכשיר).
 * בקבצי האפליקציה נשמר רק הטקסט המוצפן. הממשק (JavaScript) אף פעם לא מקבל את המפתח עצמו.
 */
final class KeyVault {
    private static final String ALIAS = "jarvis_api_keys";
    private final SharedPreferences prefs;

    KeyVault(Context ctx) { prefs = ctx.getSharedPreferences("vault", Context.MODE_PRIVATE); }

    private SecretKey secret() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return g.generateKey();
    }

    synchronized void put(String name, String value) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, secret());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, all, 0, iv.length);
        System.arraycopy(ct, 0, all, iv.length, ct.length);
        prefs.edit().putString("k_" + name, Base64.encodeToString(all, Base64.NO_WRAP)).apply();
    }

    synchronized String get(String name) {
        String b64 = prefs.getString("k_" + name, null);
        if (b64 == null) return null;
        try {
            byte[] all = Base64.decode(b64, Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, all, 0, 12));
            return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null; // מפתח פגום (למשל אחרי שחזור מגיבוי): מתנהגים כאילו אין מפתח
        }
    }

    synchronized void remove(String name) { prefs.edit().remove("k_" + name).apply(); }

    boolean has(String name) { return prefs.contains("k_" + name); }
}
