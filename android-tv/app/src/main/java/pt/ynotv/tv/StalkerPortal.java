package pt.ynotv.tv;

import com.google.gson.JsonObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import okhttp3.Cookie;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

import static pt.ynotv.tv.Network.text;

/** Single-account client. Only server-issued links reach Media3, never the portal command line. */
final class StalkerPortal {
    private static final OkHttpClient API = Network.HTTP.newBuilder().followRedirects(false).build();
    private static final int SMALL = 512 * 1024;
    private static final int CHANNELS = 64 * 1024 * 1024;
    private static final int GUIDE = 96 * 1024 * 1024;
    private static final Pattern PLAYER = Pattern.compile("(?i)^(?:ffmpeg|ffrt|auto|mpegts|hls)\\s+");
    private static final long SESSION_NANOS = TimeUnit.MINUTES.toNanos(50);
    private final SourceSpec source;
    private volatile Session active;

    static final class AccessDenied extends IOException {
        AccessDenied() { super("The portal denied access."); }
    }
    static final class EmptyPortal extends IOException {
        EmptyPortal() { super("The portal returned no playable channels."); }
    }
    private static final class MissingAction extends IOException {}

    StalkerPortal(SourceSpec source) {
        if (!source.isPortal()) throw new IllegalArgumentException("Expected a Stalker source.");
        this.source = source;
    }

    void expire() { active = null; }

    static List<HttpUrl> endpoints(String address) {
        HttpUrl url = HttpUrl.get(address);
        String path = url.encodedPath().replaceFirst("/+$", "").replaceFirst("(?i)/c/index\\.html?$", "/c");
        Set<HttpUrl> choices = new LinkedHashSet<>();
        if (path.endsWith(".php")) {
            choices.add(url);
        } else {
            if (path.endsWith("/c")) path = path.substring(0, path.length() - 2);
            if (path.endsWith("/stalker_portal")) {
                choices.add(url.newBuilder().encodedPath(path + "/server/load.php").build());
                choices.add(url.newBuilder().encodedPath(path.substring(0, path.length() - "/stalker_portal".length()) + "/portal.php").build());
            } else {
                HttpUrl classic = url.newBuilder().encodedPath(path + "/portal.php").build();
                HttpUrl ministra = url.newBuilder().encodedPath(path + "/stalker_portal/server/load.php").build();
                if (path.isEmpty() && !url.encodedPath().contains("/c")) choices.add(ministra);
                choices.add(classic);
                choices.add(ministra);
                if (!path.isEmpty()) choices.add(url.newBuilder().encodedPath(path + "/server/load.php").build());
            }
        }
        return new ArrayList<>(choices);
    }

    private static boolean sameOrigin(HttpUrl a, HttpUrl b) {
        return a.scheme().equals(b.scheme()) && a.host().equals(b.host()) && a.port() == b.port();
    }

    private static final class Session {
        final PortalProfile profile;
        final long created = System.nanoTime();
        volatile String token = "";
        private final Map<String, Cookie> cookies = new LinkedHashMap<>();

        Session(PortalProfile profile) { this.profile = profile; }

        void setToken(String next) throws AccessDenied {
            if (next.isEmpty() || next.length() > 4096 || !next.matches("[A-Za-z0-9+_./=~%:-]+")) {
                throw new AccessDenied();
            }
            token = next;
        }

        synchronized void remember(Response response) {
            for (Cookie cookie : Cookie.parseAll(response.request().url(), response.headers())) {
                String name = cookie.name();
                if (cookies.size() < 12 && !name.equalsIgnoreCase("mac") && !name.equalsIgnoreCase("token")
                        && !name.equals("timezone") && !name.equals("stb_lang")
                        && cookie.value().length() < 2048) cookies.put(name, cookie);
            }
        }

        synchronized String cookie(HttpUrl url, boolean profileRequest) {
            StringBuilder result = new StringBuilder(profile.cookies(token, profileRequest));
            for (Cookie cookie : cookies.values()) {
                if (cookie.expiresAt() > System.currentTimeMillis() && cookie.matches(url)) {
                    result.append("; ").append(cookie.name()).append('=').append(cookie.value());
                }
            }
            return result.toString();
        }

        Request.Builder headers(Request.Builder request, HttpUrl url, boolean isProfile) {
            request.header("User-Agent", PortalProfile.AGENT).header("X-User-Agent", PortalProfile.MODEL)
                    .header("Accept-Language", "en-US,en;q=0.8").header("Referer", profile.referer)
                    .header("Cookie", cookie(url, isProfile));
            if (!token.isEmpty()) request.header("Authorization", "Bearer " + token);
            return request;
        }
    }

    private static <T> T call(Session session, Network.Operation operation, String action,
                              Map<String, String> params, int budget, Network.Parser<T> parser) throws IOException {
        boolean profile = "get_profile".equals(action);
        boolean handshake = "handshake".equals(action);
        HttpUrl.Builder builder = session.profile.endpoint.newBuilder()
                .addQueryParameter("type", handshake || profile ? "stb" : "itv")
                .addQueryParameter("action", action).addQueryParameter("JsHttpRequest", "1-xml");
        for (Map.Entry<String, String> e : params.entrySet()) builder.addQueryParameter(e.getKey(), e.getValue());
        HttpUrl url = builder.build();
        for (int hop = 0; hop <= 3; hop++) {
            operation.check();
            Request request = session.headers(new Request.Builder().url(url), url, profile)
                    .header("Accept", "application/json, */*").header("Pragma", "no-cache").build();
            try (Response response = operation.call(API, request).execute()) {
                session.remember(response);
                if (response.isRedirect()) {
                    String target = response.header("Location");
                    HttpUrl next = target == null ? null : url.resolve(target);
                    if (next == null || !sameOrigin(url, next) || !next.username().isEmpty() || !next.password().isEmpty()) {
                        throw new IOException("Please use the final portal address.");
                    }
                    url = next;
                    continue;
                }
                int status = response.code();
                if (status == 401 || status == 403) throw new AccessDenied();
                if (status == 404 || status == 405 || status == 501) throw new MissingAction();
                if (status != 200) throw new IOException("Portal request failed.");
                String head = response.peekBody(512).string().trim();
                if (!head.startsWith("{") && !head.startsWith("[")) {
                    if (PortalJson.authMessage(head)) throw new AccessDenied();
                    if (head.startsWith("<") || head.isEmpty()) throw new MissingAction();
                }
                return Network.json(response.body(), budget, parser);
            }
        }
        throw new IOException("Too many portal redirects.");
    }

    /** Serialize sign-in, not the guide download. Playback can start while the guide is loading. */
    private synchronized Session session(Network.Operation op, Session expired) throws IOException {
        op.check();
        Session current = active;
        if (current != null && current != expired && System.nanoTime() - current.created < SESSION_NANOS) return current;
        active = null;
        List<HttpUrl> candidates = current == null ? endpoints(source.url)
                : Collections.singletonList(current.profile.endpoint);
        for (HttpUrl endpoint : candidates) {
            Session next = new Session(new PortalProfile(endpoint, source.mac));
            JsonObject hello;
            try {
                hello = call(next, op, "handshake", Collections.emptyMap(), SMALL, PortalJson::reply);
            } catch (MissingAction missing) {
                continue;
            }
            next.setToken(text(hello, "token"));
            JsonObject profile = call(next, op, "get_profile", next.profile.parameters(text(hello, "random")),
                    SMALL, PortalJson::reply);
            String renewed = text(profile, "token");
            if (!renewed.isEmpty()) next.setToken(renewed);
            op.check();
            active = next;
            return next;
        }
        throw new IOException("Portal endpoint not found.");
    }

    private <T> T request(Network.Operation op, String action, Map<String, String> params,
                          int budget, Network.Parser<T> parser) throws IOException {
        Session current = session(op, null);
        try {
            return call(current, op, action, params, budget, parser);
        } catch (AccessDenied expired) {
            // Only refresh the same account, once. Never try another MAC or continue after login denial.
            return call(session(op, current), op, action, params, budget, parser);
        }
    }

    List<Channel> channels(Network.Operation op) throws IOException {
        Map<String, String> groups;
        try {
            groups = request(op, "get_genres", Collections.emptyMap(), 4 * 1024 * 1024, PortalJson::groups);
        } catch (MissingAction unsupported) {
            groups = Collections.emptyMap();
        }
        Map<String, String> names = groups;
        Network.Parser<PortalJson.Page> parse = reader -> PortalJson.channels(reader, names);
        try {
            PortalJson.Page all = request(op, "get_all_channels", Collections.emptyMap(), CHANNELS, parse);
            // Some portals return every channel together with page metadata for the STB.
            boolean complete = all.total() > 0 ? all.size() >= all.total() : all.pages() <= 1;
            if (all.found() && complete && all.size() > 0) {
                if (all.channels.isEmpty()) throw new EmptyPortal();
                return all.channels;
            }
        } catch (MissingAction unsupported) {
            // Some providers only offer the paginated live channel API.
        }
        return ordered(op, parse);
    }

    private List<Channel> ordered(Network.Operation op, Network.Parser<PortalJson.Page> parser) throws IOException {
        Map<String, Channel> channels = new LinkedHashMap<>();
        int count = 0, expected = -1, pages = 0, expectedPages = 0;
        String lastId = "";
        for (int p = 0; p < 5000; p++) {
            op.check();
            Map<String, String> params = new LinkedHashMap<>();
            params.put("genre", "*");
            params.put("p", Integer.toString(p));
            params.put("sortby", "number");
            PortalJson.Page page = request(op, "get_ordered_list", params, CHANNELS, parser);
            if (page.pages() > 0) expectedPages = page.pages();
            if (page.total() >= 0) expected = page.total();
            if (page.size() == 0) {
                if (p == 0) continue;
                if (count < expected || pages < expectedPages) {
                    throw new IOException("Incomplete channel list.");
                }
                break;
            }
            if (expected > 50_000) throw new IOException("Channel limit exceeded.");
            String id = page.channels.isEmpty() ? "" : page.channels.get(0).portalId;
            if (!id.isEmpty() && id.equals(lastId)) {
                if (p == 1) continue;  // A 1-based service repeated page one for p=0.
                if (expected > count || pages < expectedPages) throw new IOException("Incomplete channel list.");
                break;
            }
            lastId = id;
            count += page.size();
            pages++;
            for (Channel channel : page.channels) channels.put(channel.portalId, channel);
            if (count > 50_000) throw new IOException("Channel limit exceeded.");
            if (expected > 0 && count >= expected) break;
            if (expectedPages > 0 && pages >= expectedPages && count >= expected) break;
            if (expected < 0 && expectedPages <= 0 && page.size() < page.pageSize()) break;
            if (p == 4999) throw new IOException("Incomplete channel list.");
        }
        if (channels.isEmpty()) throw new EmptyPortal();
        return new ArrayList<>(channels.values());
    }

    Guide guide(Network.Operation op, Set<String> ids, long now) throws IOException {
        return request(op, "get_epg_info", Collections.singletonMap("period", "12"), GUIDE,
                reader -> PortalJson.guide(reader, ids, now));
    }

    static final class Stream {
        final String url;
        final OkHttpClient http;
        Stream(String url, OkHttpClient http) { this.url = url; this.http = http; }
    }

    Stream resolve(Channel channel, Network.Operation operation) throws IOException {
        if (!channel.isPortal()) throw new IOException("Expected a portal channel.");
        Session current = session(operation, null);
        String raw = PLAYER.matcher(channel.command.trim()).replaceFirst("").trim();
        boolean link = channel.needsLink || raw.contains("/ch/") || (!Feeds.validUrl(raw) && !raw.startsWith("/"));
        if (link) {
            Map<String, String> params = new LinkedHashMap<>();
            params.put("cmd", channel.command);
            params.put("series", "0");
            params.put("forced_storage", "0");
            params.put("disable_ad", "0");
            params.put("download", "0");
            JsonObject reply = request(operation, "create_link", params, SMALL, PortalJson::reply);
            raw = PLAYER.matcher(text(reply, "cmd", "url")).replaceFirst("").trim();
            current = session(operation, null);
        }
        HttpUrl endpoint = current.profile.endpoint;
        HttpUrl stream = streamUrl(endpoint, raw);
        Session streamSession = current;
        // Called on every HTTP hop, including media segments and CDN redirects. The
        // portal cookie and bearer token are limited to the exact original origin.
        OkHttpClient media = Network.HTTP.newBuilder().callTimeout(0, TimeUnit.MILLISECONDS)
                .addNetworkInterceptor(chain -> {
                    Request request = chain.request();
                    HttpUrl url = request.url();
                    Request.Builder headers = request.newBuilder()
                            .removeHeader("Authorization").removeHeader("Cookie")
                            .removeHeader("Referer").removeHeader("X-User-Agent");
                    if (sameOrigin(endpoint, url)) streamSession.headers(headers, url, false);
                    return chain.proceed(headers.build());
                }).build();
        operation.check();
        return new Stream(stream.toString(), media);
    }

    static HttpUrl streamUrl(HttpUrl api, String raw) throws IOException {
        if (raw.isEmpty() || raw.startsWith("?") || raw.contains("load.php?token=")
                || raw.contains("portal.php?token=") || raw.matches(".*\\s+.*")) {
            throw new IOException("No playable portal link.");
        }
        if (raw.matches("(?i)^https?://:[0-9]*/.*")) {
            raw = raw.substring(raw.indexOf('/', raw.indexOf("://") + 3));
        }
        HttpUrl url = raw.startsWith("/") ? api.resolve(raw) : HttpUrl.parse(raw);
        if (url == null || !url.username().isEmpty() || !url.password().isEmpty()) {
            throw new IOException("Invalid media URL.");
        }
        if (url.host().equals("localhost") || url.host().equals("127.0.0.1") || url.host().equals("::1")) {
            url = url.newBuilder().scheme(api.scheme()).host(api.host()).port(api.port()).build();
        }
        if (url.encodedPath().startsWith("/ch/") && url.encodedPath().endsWith("_") && url.query() == null) {
            throw new IOException("The portal returned an unresolved link.");
        }
        return url;
    }
}
