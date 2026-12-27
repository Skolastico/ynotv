package pt.ynotv.tv;

import com.google.gson.JsonParser;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.InetAddress;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;

import okhttp3.HttpUrl;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

import static org.junit.Assert.*;

/** No external portal or real account is used. */
public class StalkerPortalTest {
    static final String MAC = "02:00:00:12:34:56";
    static final String HELLO = "{\"js\":{\"token\":\"initial\",\"random\":\"challenge\"}}";
    static final String PROFILE = "{\"js\":{\"token\":\"renewed\",\"id\":1,\"blocked\":0}}";
    static final String GROUPS = "{\"js\":[{\"id\":\"7\",\"title\":\"Sports\"},{\"id\":9,\"title\":\"News\"}]}";
    static final String LIST = """
            {"js":{"data":[
            {"id":"101","name":"Arena","cmd":"ffrt http://localhost/ch/101_","tv_genre_id":7,"xmltv_id":"arena.us"},
            {"id":102,"name":"Studio","url":"/play/live.php?stream=102","genre_id":"9"},
            {"id":"103","cmd":"http://example.test/hidden","locked":1},
            {"id":104,"cmd":"http://example.test/hidden","censored":true},
            {"id":102,"name":"Duplicate","cmd":"http://example.test/duplicate"},
            {"id":"broken"}]}}
            """;

    private MockWebServer server;
    private StalkerPortal portal;
    private Network.Operation op;

    @Before public void setup() throws Exception {
        server = new MockWebServer();
        server.start(InetAddress.getByName("127.0.0.1"), 0);
        portal = client("/c/");
        op = new Network.Operation();
    }

    @After public void close() throws Exception { server.shutdown(); }

    private StalkerPortal client(String path) {
        return new StalkerPortal(SourceSpec.portal("http://127.0.0.1:" + server.getPort() + path, MAC, ""));
    }

    static MockResponse json(String body) {
        return new MockResponse().setHeader("Content-Type","application/json").setBody(body);
    }

    private void login() {
        server.enqueue(json(HELLO).addHeader("Set-Cookie", "session=unit-test; Path=/"));
        server.enqueue(json(PROFILE));
    }

    private RecordedRequest take(String action) throws InterruptedException {
        RecordedRequest r = server.takeRequest(2, TimeUnit.SECONDS);
        assertNotNull(r);
        assertEquals(action, r.getRequestUrl().queryParameter("action"));
        assertEquals("1-xml", r.getRequestUrl().queryParameter("JsHttpRequest"));
        return r;
    }

    private static Channel tokenChannel() {
        return Channel.portal("101", "Arena", "", "", "", "ffrt http://localhost/ch/101_", true);
    }

    @Test public void acceptsCommonMacFormatsAndRejectsJunk() {
        String normal = "02:AA:BC:01:23:EF";
        for (String value : new String[]{normal, "02-aa-bc-01-23-ef", "02aabc0123ef", " 02AA.BC01.23ef "})
            assertEquals(normal, SourceSpec.normalizedMac(value));
        for (String value : new String[]{null, "", "000000000000", "FFFFFFFFFFFF", "0:1:2:3:4:5",
                "02:AA:BC:DD:EE", "AA-BB:CC-DD-EE-FF", "02:GG:00:AA:BB:CC", MAC + "; token=fake"})
            assertThrows(IllegalArgumentException.class, () -> SourceSpec.normalizedMac(value));
    }

    @Test public void normalizesPortalAndRecognizesSameAccountAfterEditingGuide() {
        SourceSpec source = SourceSpec.portal("  provider.test:8080/c/ ", MAC, "");
        assertEquals("https://provider.test:8080/c", source.url);
        assertTrue(source.sameConnection(source.withGuide("https://example.test/g.xml")));
        assertFalse(source.sameConnection(SourceSpec.portal(source.url, "02:00:00:12:34:57", "")));
        assertFalse(source.sameConnection(null));
        for (String value : new String[]{"ftp://p.test", "https://u:pw@p.test", "https://p.test/?user=1",
                "https://p.test/#fragment", "bad host", ""})
            assertThrows(IllegalArgumentException.class, () -> SourceSpec.portal(value, MAC, ""));
    }

    @Test public void acceptsPortalPathVariantsWithoutChangingHostOrPort() {
        String root = "https://tv.example:8443";
        assertEquals(root + "/portal.php", StalkerPortal.endpoints(root + "/c/").get(0).toString());
        assertEquals(root + "/custom/portal.php", StalkerPortal.endpoints(root + "/custom/c").get(0).toString());
        assertEquals(root + "/stalker_portal/server/load.php",
                StalkerPortal.endpoints(root + "/stalker_portal/c/").get(0).toString());
        assertEquals(root + "/stalker_portal/server/load.php",
                StalkerPortal.endpoints(root + "/stalker_portal/c/index.html").get(0).toString());
        assertEquals(root + "/portal.php", StalkerPortal.endpoints(root + "/c/index.html").get(0).toString());
        assertEquals(1, StalkerPortal.endpoints(root + "/service/server/load.php").size());
        assertEquals(root + "/nested/c/index.html", new PortalProfile(
                HttpUrl.get(root + "/nested/server/load.php"), MAC).referer);
    }

    @Test public void classicServerUsesMacProfileSessionGroupsDirectAndDynamicCommands() throws Exception {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json(LIST));
        server.enqueue(json("{\"js\":{\"cmd\":\"ffmpeg http://localhost/live/game.m3u8?ticket=abc\"}}"));
        List<Channel> channels = portal.channels(op);
        assertEquals(2, channels.size());
        Channel arena = channels.get(0);
        assertEquals("101", arena.portalId);
        assertEquals("Sports", arena.group);
        assertEquals("arena.us", arena.tvgId);
        assertEquals("News", channels.get(1).group);
        RecordedRequest hello = take("handshake");
        assertEquals("/portal.php", hello.getRequestUrl().encodedPath());
        assertEquals("stb", hello.getRequestUrl().queryParameter("type"));
        assertTrue(hello.getHeader("Cookie").contains("mac=" + MAC + "; stb_lang=en"));
        assertNull(hello.getHeader("Authorization"));
        RecordedRequest profile = take("get_profile");
        assertEquals("Bearer initial", profile.getHeader("Authorization"));
        assertTrue(profile.getHeader("Cookie").contains("session=unit-test"));
        assertTrue(profile.getHeader("Cookie").contains("token=initial"));
        assertEquals("Bearer renewed", take("get_genres").getHeader("Authorization"));
        assertEquals("itv", take("get_all_channels").getRequestUrl().queryParameter("type"));
        String origin = "http://127.0.0.1:" + server.getPort();
        assertEquals(origin + "/play/live.php?stream=102", portal.resolve(channels.get(1), op).url);
        assertEquals(origin + "/live/game.m3u8?ticket=abc", portal.resolve(arena, op).url);
        assertEquals(arena.command, take("create_link").getRequestUrl().queryParameter("cmd"));
        assertEquals(5, server.getRequestCount());
    }

    @Test public void ministraProfileUsesChallengeAndEncodedMac() throws Exception {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json(LIST));
        assertEquals(2, client("/stalker_portal/c/").channels(op).size());
        RecordedRequest hello = take("handshake");
        assertEquals("/stalker_portal/server/load.php", hello.getRequestUrl().encodedPath());
        assertTrue(hello.getHeader("Cookie").contains("mac=02%3A00%3A00%3A12%3A34%3A56;"));
        RecordedRequest profile = take("get_profile");
        assertFalse(profile.getHeader("Cookie").contains("token="));
        assertEquals("Bearer initial", profile.getHeader("Authorization"));
        assertEquals("challenge", JsonParser.parseString(profile.getRequestUrl().queryParameter("metrics"))
                .getAsJsonObject().get("random").getAsString());
        assertTrue(profile.getHeader("Referer").endsWith("/stalker_portal/c/index.html"));
        assertTrue(take("get_genres").getHeader("Cookie").contains("token=renewed"));
    }

    @Test public void missingEndpointCanFallBackButLoginDenialStopsImmediately() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(404));
        server.enqueue(new MockResponse().setResponseCode(403));
        assertThrows(StalkerPortal.AccessDenied.class, () -> client("/").channels(op));
        assertEquals("/stalker_portal/server/load.php", take("handshake").getRequestUrl().encodedPath());
        assertEquals("/portal.php", take("handshake").getRequestUrl().encodedPath());
        assertEquals(2, server.getRequestCount());
    }

    @Test public void rejectedProfileNeverRetrievesChannels() {
        server.enqueue(json(HELLO));
        server.enqueue(json("{\"js\":{\"blocked\":1}}"));
        assertThrows(StalkerPortal.AccessDenied.class, () -> portal.channels(op));
        assertEquals(2, server.getRequestCount());
    }

    @Test public void expiredSessionRenewsOnceWithSameMacAndFreshStreamLink() throws Exception {
        login();
        server.enqueue(json("{\"js\":{\"error\":\"invalid token\"}}"));
        server.enqueue(json("{\"js\":{\"token\":\"another\"}}"));
        server.enqueue(json("{\"js\":{\"id\":\"7\"}}"));
        server.enqueue(json("{\"js\":\"https://video.test/play.ts\"}"));
        assertEquals("https://video.test/play.ts", portal.resolve(tokenChannel(), op).url);
        String firstCookie = take("handshake").getHeader("Cookie");
        take("get_profile");
        assertEquals("Bearer renewed", take("create_link").getHeader("Authorization"));
        assertEquals(firstCookie, take("handshake").getHeader("Cookie"));
        take("get_profile");
        assertEquals("Bearer another", take("create_link").getHeader("Authorization"));
        server.enqueue(new MockResponse().setResponseCode(401));
        login();
        server.enqueue(new MockResponse().setResponseCode(401));
        assertThrows(StalkerPortal.AccessDenied.class, () -> portal.resolve(tokenChannel(), op));
        assertEquals(10, server.getRequestCount());
    }

    @Test public void apiNeverFollowsRedirectOutsidePortal() throws Exception {
        try (MockWebServer other = new MockWebServer()) {
            other.start(InetAddress.getByName("127.0.0.1"), 0);
            other.enqueue(json(HELLO));
            server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location", other.url("/other")));
            assertThrows(IOException.class, () -> portal.channels(op));
            assertEquals(0, other.getRequestCount());
        }
    }

    @Test public void cdnRedirectDropsAllAccountAndPortalHeaders() throws Exception {
        try (MockWebServer cdn = new MockWebServer()) {
            cdn.start(InetAddress.getByName("127.0.0.1"), 0);
            login();
            server.enqueue(json("{\"js\":{\"cmd\":\"/media/1.m3u8\"}}"));
            server.enqueue(new MockResponse().setResponseCode(302)
                    .addHeader("Location", "http://127.0.0.1:" + cdn.getPort() + "/cdn/media"));
            cdn.enqueue(new MockResponse().setBody("ok"));
            StalkerPortal.Stream stream = portal.resolve(tokenChannel(), op);
            try (Response response = stream.http.newCall(new Request.Builder().url(stream.url).build()).execute()) {
                assertEquals(200, response.code());
                assertEquals("ok", response.body().string());
            }
            take("handshake"); take("get_profile"); take("create_link");
            RecordedRequest protectedLink = server.takeRequest(1, TimeUnit.SECONDS);
            assertEquals("Bearer renewed", protectedLink.getHeader("Authorization"));
            assertTrue(protectedLink.getHeader("Cookie").contains("mac=" + MAC));
            RecordedRequest redirected = cdn.takeRequest(1, TimeUnit.SECONDS);
            for (String name : new String[]{"Authorization", "Cookie", "X-User-Agent", "Referer"})
                assertNull(name, redirected.getHeader(name));
        }
    }

    @Test public void paginatedFallbackSupportsOneBasedServersAndNoGenres() throws Exception {
        login();
        server.enqueue(new MockResponse().setResponseCode(404));
        server.enqueue(new MockResponse().setResponseCode(404));
        String first = "{\"js\":{\"total_items\":2,\"data\":[{\"id\":\"1\",\"cmd\":\"/one\"}]}}";
        String last = "{\"js\":{\"total_items\":2,\"data\":[{\"id\":\"2\",\"cmd\":\"/two\"}]}}";
        server.enqueue(json(first));
        server.enqueue(json(first));
        server.enqueue(json(last));
        List<Channel> result = portal.channels(op);
        assertEquals(2, result.size());
        assertEquals("Channel 2", result.get(1).name);
        take("handshake"); take("get_profile"); take("get_genres"); take("get_all_channels");
        for (int i = 0; i < 3; i++)
            assertEquals(Integer.toString(i), take("get_ordered_list").getRequestUrl().queryParameter("p"));
    }

    @Test public void completeListWithPageHintsNeedsNoSecondDownload() throws Exception {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json(LIST.replace("\"data\":[", "\"total_items\":6,\"pages\":3,\"data\":[")));
        server.enqueue(new MockResponse().setResponseCode(404));
        assertEquals(2, portal.channels(op).size());
        assertEquals(4, server.getRequestCount());
    }

    @Test public void emptyBulkResponseCanFallBackToPagedChannels() throws Exception {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json("{\"js\":[]}"));
        server.enqueue(json("{\"js\":{\"total_items\":1,\"data\":[{\"id\":\"7\",\"cmd\":\"/stream\"}]}}"));
        assertEquals("7", portal.channels(op).get(0).portalId);
        assertEquals(5, server.getRequestCount());
    }

    @Test public void incompletePaginatedListDoesNotOverwriteGoodLibrary() {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json("{\"js\":{\"total_items\":5,\"data\":[]}}"));
        server.enqueue(json("{\"js\":{\"total_items\":5,\"data\":[{\"id\":1,\"cmd\":\"/live\"}]}}"));
        server.enqueue(json("{\"js\":{\"total_items\":5,\"data\":[]}}"));
        assertThrows(IOException.class, () -> portal.channels(op));
        assertEquals(6, server.getRequestCount());
    }

    @Test public void noPlayableChannelsIsReportedDistinctly() {
        login();
        server.enqueue(json(GROUPS));
        server.enqueue(json("{\"data\":[{\"id\":2,\"cmd\":\"/locked\",\"locked\":1}]}"));
        assertThrows(StalkerPortal.EmptyPortal.class, () -> portal.channels(op));
    }

    @Test public void nativeGuideMatchesPortalIdAndHandlesSecondsMillisAndLocalDates() throws Exception {
        login();
        long now = 1_800_000_000_000L;
        String next = LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(now + 600_000L),
                ZoneId.systemDefault()).toString().replace('T', ' ');
        server.enqueue(json("""
                {"js":{"data":{"101":[
                {"name":"Current","start_timestamp":1799999700,"stop_timestamp":"1800000600000"},
                {"title":"Next","time":"%s","duration":1800}],
                "999":[{"name":"Other","start_timestamp":1799999700,"stop_timestamp":1800000600}]}}}
                """.formatted(next)));
        Guide guide = portal.guide(op, Collections.singleton("101"), now);
        assertEquals("101", guide.key(tokenChannel()));
        assertEquals("Current", guide.current("101", now).title);
        assertEquals("Next", guide.next("101", now).title);
        assertNull(guide.current("999", now));
        take("handshake"); take("get_profile");
        assertEquals("12", take("get_epg_info").getRequestUrl().queryParameter("period"));
    }

    @Test public void relativeAndPlaceholderMediaUrlsAreResolvedButCommandsNeverRun() throws Exception {
        HttpUrl api = HttpUrl.get("https://tv.example:8443/path/portal.php");
        for (String raw : new String[]{"/video.ts","http://localhost/video.ts","http://:80/video.ts"})
            assertEquals("https://tv.example:8443/video.ts", StalkerPortal.streamUrl(api, raw).toString());
        for (String raw : new String[]{"", "file:///test", "http://u:p@some.test/1", "?foo",
                "http://localhost/ch/1_", "ffmpeg -i whatever", "https://example.test/1 -flag"})
            assertThrows(IOException.class, () -> StalkerPortal.streamUrl(api, raw));
    }

    @Test public void cancellationPreventsLoginAndNetworkUse() {
        op.cancel();
        assertThrows(InterruptedIOException.class, () -> portal.channels(op));
        assertEquals(0, server.getRequestCount());
    }
}
