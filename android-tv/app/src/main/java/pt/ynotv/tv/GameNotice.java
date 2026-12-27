package pt.ynotv.tv;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.AttributeSet;
import android.util.LruCache;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** One transient scoreboard. The score is visible even if both crests fail. */
public final class GameNotice extends LinearLayout {
    private final Crest home = new Crest(), away = new Crest();
    Call.Factory images = request -> Images.HTTP.newCall(request);

    public GameNotice(Context context, AttributeSet attrs) { super(context, attrs); }

    @Override protected void onMeasure(int width, int height) {
        int limit = Math.min(MeasureSpec.getSize(width), DeviceUi.dp(getContext(), 390));
        super.onMeasure(MeasureSpec.makeMeasureSpec(limit, MeasureSpec.EXACTLY), height);
    }

    private void label(int id, String text) { ((TextView) findViewById(id)).setText(text); }

    void show(String change, SportsEvent game) {
        label(R.id.notice_event, change);
        label(R.id.notice_league, game.league.name);
        boolean teams = !game.home.isEmpty() && !game.away.isEmpty();
        findViewById(R.id.notice_teams).setVisibility(teams ? VISIBLE : GONE);
        findViewById(R.id.notice_title).setVisibility(teams ? GONE : VISIBLE);
        home.clear();
        away.clear();
        if (teams) {
            label(R.id.notice_home, game.homeLabel);
            label(R.id.notice_away, game.awayLabel);
            label(R.id.notice_score, game.score.isEmpty() ? "vs" : game.score);
            home.bind(findViewById(R.id.notice_home_crest), game.home, game.homeLogo);
            away.bind(findViewById(R.id.notice_away_crest), game.away, game.awayLogo);
        } else {
            label(R.id.notice_title, game.name);
        }
        setContentDescription(change + " · " + game.league.name + " · " + game.name + " " + game.score);
        setVisibility(VISIBLE);
    }

    void hide() {
        setVisibility(GONE);
        home.clear();
        away.clear();
    }

    static HttpUrl imageUrl(String raw) {
        HttpUrl url = raw.isEmpty() || raw.length() > 2048 ? null : HttpUrl.parse(raw);
        return url != null && url.isHttps() && url.port() == 443 && url.host().endsWith(".espncdn.com")
                && url.username().isEmpty() && url.password().isEmpty() ? url : null;
    }

    // Only the two visible teams may request images. No redirects, no player cookies.
    private static final class Images {
        static final OkHttpClient HTTP = Network.HTTP.newBuilder().followRedirects(false)
                .callTimeout(4, TimeUnit.SECONDS).build();
        static final LruCache<HttpUrl, Bitmap> CACHE = new LruCache<>(1024 * 1024) {
            @Override protected int sizeOf(HttpUrl key, Bitmap value) { return value.getByteCount(); }
        };
    }

    static Bitmap decode(ResponseBody body) throws IOException {
        int limit = 512 * 1024;
        if (body == null || body.contentLength() > limit || body.source().request(limit + 1L)) return null;
        byte[] bytes = body.bytes();
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        int size = Math.max(options.outWidth, options.outHeight);
        if (size <= 0 || size > 4096) return null;
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (size / options.inSampleSize > 160) options.inSampleSize *= 2;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
    }

    private final class Crest {
        private Call request;
        private ImageView image;
        private TextView initials;

        void clear() {
            if (request != null) request.cancel();
            request = null;
            if (image != null) image.setImageDrawable(null);
        }

        void bind(View holder, String name, String raw) {
            initials = holder.findViewById(R.id.crest_initials);
            image = holder.findViewById(R.id.crest_image);
            String[] parts = name.trim().split("\\s+", 3);
            StringBuilder letters = new StringBuilder();
            for (int i = 0; i < Math.min(2, parts.length); i++)
                if (!parts[i].isEmpty()) letters.appendCodePoint(parts[i].codePointAt(0));
            initials.setText(letters.toString().toUpperCase(Locale.ROOT));
            HttpUrl url = imageUrl(raw);
            if (url == null) return;
            Bitmap cached = Images.CACHE.get(url);
            if (cached != null) { display(cached); return; }
            request = images.newCall(new Request.Builder().url(url).build());
            request.enqueue(new Callback() {
                @Override public void onFailure(Call call, IOException error) { /* Keep initials. */ }

                @Override public void onResponse(Call call, Response response) {
                    try (response) {
                        if (!response.isSuccessful() || call.isCanceled()) return;
                        Bitmap bitmap = decode(response.body());
                        if (bitmap == null || call.isCanceled()) return;
                        Images.CACHE.put(url, bitmap);
                        image.post(() -> {
                            if (call == request) display(bitmap);
                        });
                    } catch (IOException | RuntimeException ignored) { /* Keep initials. */ }
                }
            });
        }

        private void display(Bitmap bitmap) {
            initials.setText("");
            image.setImageBitmap(bitmap);
        }
    }
}
