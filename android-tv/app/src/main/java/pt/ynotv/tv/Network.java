package pt.ynotv.tv;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonParseException;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.ResponseBody;

/** Shared HTTP resources. Authentication is added by the portal client only. */
final class Network {
    static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .connectTimeout(9, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS)
            .callTimeout(35, TimeUnit.SECONDS).followSslRedirects(false).build();
    static final String AGENT = "ynoTV-AndroidTV/0.2";

    private Network() {}

    /** One operation may span several sequential calls. Cancel closes an active read too. */
    static final class Operation {
        private volatile boolean cancelled;
        private volatile Call call;

        Call call(OkHttpClient client, Request request) throws InterruptedIOException {
            Call result = client.newCall(request);
            call = result;
            check();
            return result;
        }

        void check() throws InterruptedIOException {
            if (cancelled || Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Cancelled.");
        }

        void cancel() {
            cancelled = true;
            Call active = call;
            if (active != null) active.cancel();
        }
    }

    interface Parser<T> { T read(JsonReader reader) throws IOException; }

    static <T> T json(ResponseBody body, int limit, Parser<T> parser) throws IOException {
        if (body == null || body.contentLength() > limit) throw new IOException("Missing or oversized response.");
        try (JsonReader reader = new JsonReader(new InputStreamReader(
                new Feeds.Bounded(body.byteStream(), limit, -1), StandardCharsets.UTF_8))) {
            reader.setStrictness(Strictness.STRICT);
            reader.setNestingLimit(64);
            T result = parser.read(reader);
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new IOException("Unexpected trailing data.");
            return result;
        } catch (IllegalStateException | JsonParseException | NumberFormatException e) {
            throw new IOException("Invalid JSON response.");
        }
    }

    static JsonElement read(JsonReader in) throws IOException {
        try {
            return JsonParser.parseReader(in);
        } catch (JsonParseException e) {
            throw new IOException("Invalid JSON object.");
        }
    }

    static String text(JsonObject item, String... names) {
        if (item != null) for (String name : names) {
            JsonElement value = item.get(name);
            if (value != null && value.isJsonPrimitive()) {
                String s = value.getAsString().trim();
                if (!s.isEmpty() && !"null".equalsIgnoreCase(s)) return s;
            }
        }
        return "";
    }

    static boolean yes(JsonObject item, String key) {
        String value = text(item, key);
        return "1".equals(value) || "true".equalsIgnoreCase(value);
    }

    static JsonObject object(JsonElement value) {
        return value != null && value.isJsonObject() ? value.getAsJsonObject() : null;
    }
}
