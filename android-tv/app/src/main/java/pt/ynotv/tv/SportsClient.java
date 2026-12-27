package pt.ynotv.tv;

import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/** ESPN schedules only. Independent of portal cookies, accounts and stream headers. */
final class SportsClient {
    private static final String BASE = "https://site.web.api.espn.com/apis/site/v2/sports/";
    private static final ZoneId EASTERN = ZoneId.of("America/New_York");
    private static final OkHttpClient HTTP = Network.HTTP.newBuilder()
            .callTimeout(14, TimeUnit.SECONDS).build();
    private final HttpUrl base;

    SportsClient() { this(HttpUrl.get(BASE)); }
    SportsClient(HttpUrl base) { this.base = base; }

    private static final class CachedPage {
        final long expires;
        final List<SportsEvent> events;

        CachedPage(List<SportsEvent> events, long expires) {
            this.events = events;
            this.expires = expires;
        }
    }

    private final Map<String, CachedPage> cache = new LinkedHashMap<String, CachedPage>(32, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, CachedPage> eldest) {
            return size() > 48;
        }
    };

    static final class Result {
        final List<SportsEvent> events;
        final boolean failed, incomplete;
        Result(List<SportsEvent> events, boolean failed, boolean incomplete) {
            this.events = events;
            this.failed = failed;
            this.incomplete = incomplete;
        }
    }

    /** Fetch the US scoreboard dates intersecting this TV's local day, including DST changes. */
    Result load(League league, LocalDate day, ZoneId zone, boolean refresh, Network.Operation operation)
            throws IOException {
        Instant first = day.atStartOfDay(zone).toInstant();
        Instant end = day.plusDays(1).atStartOfDay(zone).toInstant();
        LocalDate from = first.atZone(EASTERN).toLocalDate();
        LocalDate to = end.minusMillis(1).atZone(EASTERN).toLocalDate();
        Map<String, SportsEvent> matches = new LinkedHashMap<>();
        boolean success = false, missing = false;
        // The requested date first, so that a second request never shadows an updated score.
        for (LocalDate current = to; !current.isBefore(from); current = current.minusDays(1)) {
            operation.check();
            String date = current.format(DateTimeFormatter.BASIC_ISO_DATE);
            String key = league.key + "/" + date;
            CachedPage entry;
            synchronized (cache) { entry = cache.get(key); }
            if (refresh || entry == null || System.nanoTime() >= entry.expires) {
                try {
                    List<SportsEvent> rows = fetch(league, date, operation);
                    operation.check();
                    long seconds = current.equals(LocalDate.now(EASTERN)) ? 50 : 600;
                    for (SportsEvent row : rows) if (row.live) { seconds = 50; break; }
                    entry = new CachedPage(rows, System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds));
                    if (rows.size() <= 300) synchronized (cache) { cache.put(key, entry); }
                    success = true;
                } catch (IOException e) {
                    operation.check();
                    missing = true;
                    if (entry == null) continue;
                }
            } else success = true;
            for (SportsEvent row : entry.events) {
                if (row.startMillis < end.toEpochMilli() && row.endMillis >= first.toEpochMilli()
                        && !matches.containsKey(row.id)) matches.put(row.id, row);
            }
        }
        List<SportsEvent> result = new ArrayList<>(matches.values());
        sort(result);
        return new Result(result, !success, missing);
    }

    static void sort(List<SportsEvent> events) {
        Collections.sort(events, (a, b) -> {
            int time = Long.compare(a.startMillis, b.startMillis);
            if (time != 0) return time;
            int byLeague = a.league.name.compareTo(b.league.name);
            return byLeague != 0 ? byLeague : a.name.compareTo(b.name);
        });
    }

    List<SportsEvent> fetch(League league, String date, Network.Operation operation)
            throws IOException {
        HttpUrl url = base.newBuilder().addPathSegment(league.sport).addPathSegment(league.code)
                .addPathSegment("scoreboard").addQueryParameter("dates", date).build();
        Request request = new Request.Builder().url(url).header("User-Agent", Network.AGENT)
                .header("Accept", "application/json").header("Accept-Language", "en").build();
        try (Response response = operation.call(HTTP, request).execute()) {
            if (!response.isSuccessful()) throw new IOException("Schedule unavailable.");
            return Network.json(response.body(), 8 * 1024 * 1024, reader -> SportsEvent.parse(reader, league));
        }
    }
}
