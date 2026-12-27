package pt.ynotv.tv;

import com.google.gson.JsonObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

import okhttp3.HttpUrl;

/** Wire format used by the desktop adapter in packages/local-adapter/src/stalker-client.ts. */
final class PortalProfile {
    static final String AGENT = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3";
    static final String MODEL = "Model: MAG250; Link: WiFi";
    private static final String VERSION = "ImageDescription: 0.2.18-r23-250; ImageDate: Thu Sep 13 11:31:16 EEST 2018; PORTAL version: 5.6.2; API Version: JS API version: 343; STB API version: 146; Player Engine version: 0x58c";
    final HttpUrl endpoint;
    final String referer;
    final boolean ministra;
    private final String mac;

    PortalProfile(HttpUrl endpoint, String mac) {
        this.endpoint = endpoint;
        this.mac = mac;
        String path = endpoint.encodedPath();
        ministra = path.contains("/stalker_portal/") || path.endsWith("/server/load.php");
        HttpUrl page = endpoint.resolve(path.endsWith("/server/load.php") ? "../c/index.html" : "c/index.html");
        referer = page == null ? "" : page.toString();
    }

    String cookies(String token, boolean profile) {
        String identifier = ministra ? mac.replace(":", "%3A") : mac;
        String zone = TimeZone.getDefault().getID();
        if (!zone.matches("[a-zA-Z0-9_+:/.-]+")) zone = "UTC";
        return "mac=" + identifier + "; stb_lang=en; timezone=" + zone
                + (token.isEmpty() || (ministra && profile) ? "" : "; token=" + token);
    }

    private static String hex(byte[] bytes) {
        char[] result = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            result[i * 2] = Character.forDigit((bytes[i] & 255) >>> 4, 16);
            result[i * 2 + 1] = Character.forDigit(bytes[i] & 15, 16);
        }
        return new String(result);
    }

    private static String digest(String algorithm, String text) {
        try {
            return hex(MessageDigest.getInstance(algorithm).digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    Map<String, String> parameters(String challenge) {
        Map<String, String> result = new LinkedHashMap<>();
        if (!ministra) return result;
        // These are protocol-specific compatibility identifiers, not password storage.
        String serial = digest("MD5", mac).substring(0, 13).toUpperCase(Locale.ROOT);
        String device = digest("SHA-256", mac).toUpperCase(Locale.ROOT);
        if (challenge.isEmpty()) {
            byte[] random = new byte[20];
            new SecureRandom().nextBytes(random);
            challenge = hex(random);
        }
        JsonObject metrics = new JsonObject();
        metrics.addProperty("mac", mac);
        metrics.addProperty("sn", serial);
        metrics.addProperty("type", "STB");
        metrics.addProperty("model", "MAG250");
        metrics.addProperty("uid", "");
        metrics.addProperty("random", challenge);
        result.put("hd", "1");
        result.put("ver", VERSION);
        result.put("num_banks", "2");
        result.put("sn", serial);
        result.put("stb_type", "MAG250");
        result.put("client_type", "STB");
        result.put("image_version", "218");
        result.put("video_out", "hdmi");
        result.put("device_id", device);
        result.put("device_id2", device);
        result.put("signature", digest("SHA-256", mac + serial + device + device).toUpperCase(Locale.ROOT));
        result.put("auth_second_step", "1");
        result.put("hw_version", "1.7-BD-00");
        result.put("not_valid_token", "0");
        result.put("metrics", metrics.toString());
        result.put("hw_version_2", digest("SHA-1", mac));
        result.put("timestamp", Long.toString(System.currentTimeMillis() / 1000L));
        result.put("api_signature", "262");
        result.put("prehash", "");
        return result;
    }
}
