package pt.ynotv.tv;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.io.Reader;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Streaming M3U reader. A direct HLS manifest belongs to the player as a single URL. */
public final class PlaylistParser {
    private static final int MAX_LINE = 16 * 1024;
    private static final int MAX_CHARS = 16 * 1024 * 1024;
    private static final int MAX_CHANNELS = 50_000;

    // Match complete attributes before looking for the comma that introduces the title.
    private static final Pattern ATTRIBUTE = Pattern.compile(
            "\\s([\\w-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s,]+))|,");
    private static final Pattern HTTP = Pattern.compile(
            "\"(user-agent|referer|referrer)\"\\s*:\\s*\"([^\"\\r\\n]*)\"",
            Pattern.CASE_INSENSITIVE);

    private final URI base;
    private final List<Channel> channels = new ArrayList<>();
    private final Set<String> seen = new HashSet<>();
    private Entry pending = new Entry();
    private int resolvedChars;

    private PlaylistParser(URI base) {
        this.base = base;
    }

    /** The caller owns the Reader and supplies its final URL after redirects. */
    public static List<Channel> parse(Reader input, String baseUrl) throws IOException {
        URI base = httpUrl(null, baseUrl);
        if (base == null) throw new IOException("Invalid playlist address.");
        PlaylistParser parser = new PlaylistParser(base);
        // BufferedReader.readLine() can allocate an entire response for a malformed single line.
        char[] block = new char[8192];
        StringBuilder line = new StringBuilder(256);
        int total = 0;
        while (true) {
            if (Thread.currentThread().isInterrupted()) {
                throw new InterruptedIOException("Import cancelled.");
            }
            int count = input.read(block);
            if (count < 0) break;
            total += count;
            if (total > MAX_CHARS) throw new IOException("Playlist is too large.");
            for (int i = 0; i < count; i++) {
                char c = block[i];
                if (c == '\uFEFF' && total == count && i == 0) continue;
                if (c == '\n' || c == '\r') {
                    if (line.length() != 0 && parser.accept(line.toString().trim())) {
                        return parser.channels;
                    }
                    line.setLength(0);
                } else {
                    if (line.length() >= MAX_LINE) throw new IOException("Line too long.");
                    line.append(c);
                }
            }
        }
        if (line.length() > 0) parser.accept(line.toString().trim());
        if (parser.channels.isEmpty()) throw new IOException("No HTTP or HTTPS channels in this playlist.");
        return parser.channels;
    }

    // Returns true once we can hand an HLS manifest directly to the player.
    private boolean accept(String line) throws IOException {
        if (line.isEmpty()) return false;
        if (line.charAt(0) == '#') {
            int colon = line.indexOf(':');
            String tag = (colon < 0 ? line : line.substring(0, colon)).toUpperCase(Locale.ROOT);
            switch (tag) {
                case "#EXT-X-STREAM-INF":
                case "#EXT-X-I-FRAME-STREAM-INF":
                case "#EXT-X-TARGETDURATION":
                case "#EXT-X-MEDIA-SEQUENCE":
                case "#EXT-X-ENDLIST":
                    channels.clear();
                    channels.add(new Channel(base.getHost(), base.toString(), "", "", "", "", "", true));
                    return true;
                case "#EXTINF":
                    // Some sources put EXTGRP and player options before EXTINF.
                    if (pending.hasInfo) pending = new Entry();
                    pending.info(line);
                    break;
                case "#EXTGRP":
                    if (colon >= 0) pending.group = line.substring(colon + 1).trim();
                    break;
                case "#EXTVLCOPT":
                    int equals = line.indexOf('=');
                    if (colon >= 0 && equals > colon) {
                        pending.header(line.substring(colon + 1, equals).trim(), line.substring(equals + 1));
                    }
                    break;
                case "#EXTHTTP":
                    Matcher headers = HTTP.matcher(line);
                    while (headers.find()) pending.header(headers.group(1), headers.group(2).replace("\\/", "/"));
                    break;
            }
            return false;
        }

        Entry entry = pending;
        pending = new Entry();
        // Avoid interpreting plain error responses (e.g. "Unauthorized") as relative streams.
        if (!entry.hasInfo && line.indexOf('/') < 0 && line.indexOf('.') < 0 && !line.startsWith("?")) {
            return false;
        }
        URI uri = httpUrl(base, line);
        if (uri == null || !seen.add(uri.toString())) return false;
        if (channels.size() >= MAX_CHANNELS) throw new IOException("Playlist exceeds 50 000 channels.");
        URI logo = httpUrl(base, entry.logo);
        String icon = logo == null ? "" : logo.toString();
        // Very short relative paths may resolve to a much longer prefix for every channel.
        resolvedChars += uri.toString().length() + icon.length();
        if (resolvedChars > MAX_CHARS) throw new IOException("Too much URL data in this playlist.");
        String name = entry.name.isEmpty() ? "Channel " + (channels.size() + 1) : entry.name;
        channels.add(new Channel(name, uri.toString(), entry.group, icon, entry.id, entry.agent, entry.referer));
        return false;
    }

    private static URI httpUrl(URI base, String value) {
        if (value == null || value.isEmpty()) return null;
        try {
            URI uri = new URI(value);
            if (!uri.isAbsolute() && base != null) {
                // URI.resolve("?channel=1") can lose the last component of the path.
                if (value.startsWith("?")) {
                    uri = new URI(base.getScheme() + "://" + base.getRawAuthority() + base.getRawPath() + value);
                } else {
                    uri = base.resolve(uri);
                }
            }
            String scheme = uri.getScheme();
            if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return null;
            if (uri.getHost() == null || uri.getPort() == 0 || uri.getPort() > 65535) return null;
            return uri;
        } catch (URISyntaxException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private static final class Entry {
        boolean hasInfo;
        String name = "", id = "", group = "", logo = "", agent = "", referer = "";

        void info(String line) {
            hasInfo = true;
            Matcher attrs = ATTRIBUTE.matcher(line);
            while (attrs.find()) {
                String key = attrs.group(1);
                if (key == null) {
                    String title = line.substring(attrs.end()).trim();
                    if (!title.isEmpty()) name = title;
                    return;
                }
                String value = attrs.group(2);
                if (value == null) value = attrs.group(3);
                if (value == null) value = attrs.group(4);
                value = value.trim();
                switch (key.toLowerCase(Locale.ROOT)) {
                    case "tvg-id": id = value; break;
                    case "tvg-name": name = value; break;
                    case "group":
                    case "group-title": group = value; break;
                    case "logo":
                    case "tvg-icon":
                    case "tvg-logo": logo = value; break;
                    default: header(key, value);
                }
            }
        }

        void header(String key, String rawValue) {
            String value = rawValue.trim();
            for (int i = 0; i < value.length(); i++) {
                char c = value.charAt(i);
                if (c < 32 || c > 126 || c == '\\') return;
            }
            switch (key.toLowerCase(Locale.ROOT)) {
                case "http-user-agent":
                case "user-agent": agent = value; break;
                case "http-referer":
                case "http-referrer":
                case "referer":
                case "referrer":
                    if (httpUrl(null, value) != null) referer = value;
                    break;
            }
        }
    }
}
