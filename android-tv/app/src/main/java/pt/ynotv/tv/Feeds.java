package pt.ynotv.tv;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.InterruptedIOException;
import java.io.PushbackReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.GZIPInputStream;

/** Network imports. Call on a worker thread. Neither feed is buffered in full. */
public final class Feeds {
    private static final int PLAYLIST_BYTES = 32 * 1024 * 1024;
    private static final int GUIDE_BYTES = 128 * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;

    private Feeds() {}

    public static boolean validUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        try {
            URI uri = new URI(url);
            return ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))
                    && uri.getHost() != null && !uri.getRawAuthority().endsWith(":")
                    && uri.getPort() != 0 && uri.getPort() <= 65535;
        } catch (URISyntaxException invalid) {
            return false;
        }
    }

    public static List<Channel> playlist(String url) throws IOException {
        return fetch(url, PLAYLIST_BYTES, (input, finalUrl) -> {
            PushbackReader text = new PushbackReader(new InputStreamReader(input, StandardCharsets.UTF_8));
            // Some providers return a login page with status 200 and no useful content type.
            int first;
            do {
                first = text.read();
            } while (first == '\uFEFF' || Character.isWhitespace(first));
            if (first < 0 || first == '<' || first == '{' || first == 0) {
                throw new IOException("Invalid M3U response.");
            }
            text.unread(first);
            return PlaylistParser.parse(text, finalUrl);
        });
    }

    public static Guide guide(String url, Set<String> ids, long now) throws IOException {
        return fetch(url, GUIDE_BYTES, (input, finalUrl) -> Guide.parse(input, ids, now));
    }

    private interface Parser<T> {
        T parse(InputStream input, String finalUrl) throws IOException;
    }

    private static <T> T fetch(String address, int limit, Parser<T> parser) throws IOException {
        if (!validUrl(address)) throw new IOException("Invalid address.");
        URL url = new URL(address);
        for (int hops = 0; ; hops++) {
            checkCancelled();
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            try {
                connection.setConnectTimeout(10_000);
                connection.setReadTimeout(15_000);
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept-Encoding", "gzip");
                connection.setRequestProperty("User-Agent", Network.AGENT);
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    if (hops >= MAX_REDIRECTS) throw new IOException("Too many redirects.");
                    url = redirect(url, connection.getHeaderField("Location"));
                    continue;
                }
                if (status != HttpURLConnection.HTTP_OK) throw new IOException("HTTP error " + status);
                String type = connection.getHeaderField("Content-Type");
                if (type != null && type.toLowerCase(Locale.ROOT).contains("html")) {
                    throw new IOException("The server returned HTML.");
                }
                String encoding = connection.getContentEncoding();
                if (encoding != null && !"identity".equalsIgnoreCase(encoding)
                        && !"gzip".equalsIgnoreCase(encoding) && !"x-gzip".equalsIgnoreCase(encoding)) {
                    throw new IOException("Unsupported HTTP encoding.");
                }
                int length = connection.getContentLength();
                if (length == 0 || length > limit) throw new IOException("Invalid response size.");
                // Identify gzip by bytes, even if Android has decoded the transfer already.
                // A server can also gzip an already-compressed XMLTV file a second time.
                try (InputStream raw = new Bounded(connection.getInputStream(), limit, length);
                     InputStream transfer = decode(raw, limit);
                     InputStream body = decode(transfer, limit)) {
                    T value = parser.parse(body, url.toExternalForm());
                    checkCancelled();
                    return value;
                }
            } finally {
                connection.disconnect();
            }
        }
    }

    static URL redirect(URL from, String location) throws IOException {
        if (location == null || location.trim().isEmpty()) throw new IOException("Missing destination.");
        String path = location.trim();
        if (path.startsWith("?")) path = from.getPath() + path;
        URL next = new URL(from, path);
        if (!validUrl(next.toExternalForm()) ||
                ("https".equalsIgnoreCase(from.getProtocol()) && !"https".equalsIgnoreCase(next.getProtocol()))) {
            throw new IOException("Invalid redirect.");
        }
        return next;
    }

    static InputStream decode(InputStream input, int limit) throws IOException {
        BufferedInputStream peek = new BufferedInputStream(input);
        peek.mark(2);
        boolean gzip = peek.read() == 0x1f && peek.read() == 0x8b;
        peek.reset();
        return gzip ? new Bounded(new GZIPInputStream(peek, 8192), limit, -1) : peek;
    }

    private static void checkCancelled() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Import cancelled.");
    }

    /** Enforce the budget while reading, including gzip and chunked responses. */
    static final class Bounded extends FilterInputStream {
        private final int limit;
        private final int expected;
        private int total;

        Bounded(InputStream in, int limit, int expected) {
            super(in);
            this.limit = limit;
            this.expected = expected;
        }

        private void count(int amount) throws IOException {
            if (amount < 0) {
                if (total < expected) throw new EOFException("Incomplete response.");
            } else {
                total += amount;
                if (total > limit) throw new IOException("Response too large.");
            }
        }

        @Override public int read() throws IOException {
            checkCancelled();
            int value = in.read();
            count(value < 0 ? -1 : 1);
            return value;
        }

        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
            checkCancelled();
            int n = in.read(bytes, offset, Math.min(length, limit - total + 1));
            count(n);
            return n;
        }

        @Override public long skip(long n) {
            return 0; // Do not bypass byte accounting via FilterInputStream.skip.
        }
    }
}
