package pt.ynotv.tv;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.zip.GZIPOutputStream;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okio.Buffer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class FeedsTest {
    private static final byte[] M3U = ("\uFEFF#EXTM3U\n#EXTINF:-1,Notícias\nlive.m3u8\n")
            .getBytes(StandardCharsets.UTF_8);
    private static final byte[] XML = ("<tv><programme channel='pt' start='20260101120000 UTC' "
            + "stop='20260101130000 UTC'><title>Jornal</title></programme></tv>")
            .getBytes(StandardCharsets.UTF_8);
    private final MockWebServer server = new MockWebServer();
    private String base;

    @Before public void start() throws IOException {
        server.start(InetAddress.getByName("127.0.0.1"), 0);
        base = "http://127.0.0.1:" + server.getPort();
    }

    @After public void stop() throws IOException {
        server.shutdown();
    }

    private void serve(int status, String encoding, byte[] bytes) {
        MockResponse response = new MockResponse().setResponseCode(status).setBody(new Buffer().write(bytes));
        if (encoding != null) response.setHeader("Content-Encoding", encoding);
        server.enqueue(response);
    }

    private void redirect(String target) {
        server.enqueue(new MockResponse().setResponseCode(302).setHeader("Location", target));
    }

    private static byte[] gzip(byte[] bytes) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        try (GZIPOutputStream out = new GZIPOutputStream(result)) {
            out.write(bytes);
        }
        return result.toByteArray();
    }

    @Test public void acceptsHttpAndLocalNetworkOnlyWithValidHostAndPort() {
        assertTrue(Feeds.validUrl("http://box.local:8080/tv"));
        assertTrue(Feeds.validUrl("https://[::1]:443/a?token=abc%201"));
        assertTrue(Feeds.validUrl("http://192.168.1.1/list.m3u"));
        for (String invalid : new String[]{null, "", "ftp://server/list", "file:///list", "https:///list",
                "http://site:0", "http://site:65536", "http://site:", "https://box/a b"}) {
            assertFalse(Feeds.validUrl(invalid));
        }
    }

    @Test public void followsRelativeRedirectAndResolvesStreamsAgainstFinalUrl() throws Exception {
        redirect("feeds/main.m3u?token=a");
        serve(200, "gzip", gzip(M3U));
        List<Channel> channels = Feeds.playlist(base + "/request");
        assertEquals("/request", server.takeRequest().getPath());
        assertEquals("/feeds/main.m3u?token=a", server.takeRequest().getPath());
        assertEquals(1, channels.size());
        assertEquals("Notícias", channels.get(0).name);
        assertEquals(base + "/feeds/live.m3u8", channels.get(0).url);
    }

    @Test public void usesMagicBytesForPlainCompressedAndDoubleCompressedGuides() throws IOException {
        serve(200, null, XML);
        serve(200, null, gzip(XML));
        serve(200, "gzip", gzip(gzip(XML)));
        long now = 1_767_268_800_000L;
        for (String path : new String[]{"/plain.gz", "/compressed", "/guide.gz"}) {
            Guide guide = Feeds.guide(base + path, Collections.singleton("pt"), now);
            assertEquals("Jornal", guide.current("pt", now).title);
        }
    }

    @Test public void rejectsLoopsSchemeChangesAndHttpsDowngrade() throws IOException {
        for (int i = 0; i < 6; i++) redirect("/loop");
        assertThrows(IOException.class, () -> Feeds.playlist(base + "/loop"));
        assertEquals(6, server.getRequestCount());
        URL secure = new URL("https://example.test/tv/list?key=old");
        assertThrows(IOException.class, () -> Feeds.redirect(secure, "http://example.test/new"));
        assertThrows(IOException.class, () -> Feeds.redirect(secure, "file:///test"));
        assertEquals("https://example.test/tv/list?key=new",
                Feeds.redirect(secure, "?key=new").toExternalForm());
    }

    @Test public void rejectsHttpErrorsPartialContentAndDisguisedLoginPages() {
        serve(403, null, M3U);
        serve(206, null, M3U);
        serve(200, "br", M3U);
        serve(200, null, "  <html>\n/live\n</html>".getBytes(StandardCharsets.UTF_8));
        for (String path : new String[]{"/denied", "/partial", "/unsupported", "/login"}) {
            assertThrows(IOException.class, () -> Feeds.playlist(base + path));
        }
    }

    @Test public void rejectsIncompleteGzipEvenAfterAValidChannel() throws IOException {
        byte[] bytes = gzip(M3U);
        serve(200, "gzip", Arrays.copyOf(bytes, bytes.length - 4));
        assertThrows(IOException.class, () -> Feeds.playlist(base + "/broken"));
    }

    @Test public void readsChunkedPlaylistWithoutContentLength() throws IOException {
        server.enqueue(new MockResponse().setChunkedBody(new Buffer().write(M3U), 1));
        assertEquals("Notícias", Feeds.playlist(base + "/chunked").get(0).name);
    }

    @Test public void enforcesDecompressedLimitExactly() throws IOException {
        byte[] bytes = gzip(new byte[4096]);
        try (InputStream input = Feeds.decode(new ByteArrayInputStream(bytes), 4096)) {
            byte[] buffer = new byte[511];
            int total = 0;
            for (int n; (n = input.read(buffer)) != -1; ) total += n;
            assertEquals(4096, total);
        }
        try (InputStream input = Feeds.decode(new ByteArrayInputStream(bytes), 4095)) {
            assertThrows(IOException.class, () -> {
                while (input.read() != -1) { /* consume */ }
            });
        }
    }

    @Test public void interruptedImportDoesNotStartANetworkRequest() {
        Thread.currentThread().interrupt();
        try {
            assertThrows(InterruptedIOException.class, () -> Feeds.playlist(base + "/absent"));
            assertTrue(Thread.currentThread().isInterrupted());
            assertEquals(0, server.getRequestCount());
        } finally {
            Thread.interrupted();
        }
    }
}
