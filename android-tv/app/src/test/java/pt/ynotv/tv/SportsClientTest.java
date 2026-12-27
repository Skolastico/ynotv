package pt.ynotv.tv;

import com.google.gson.stream.JsonReader;

import org.junit.Test;

import java.io.IOException;
import java.io.StringReader;
import java.net.InetAddress;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

import static org.junit.Assert.*;

public class SportsClientTest {
    private static final League LEAGUE = League.ALL.get(0);
    private static final ZoneId LISBON = ZoneId.of("Europe/Lisbon");
    private static final String BLANK = "{\"events\":[]}";
    private static final String DAY = """
            {"events":[
            {"id":"a","date":"2026-03-29T00:01Z","name":"Near midnight"},
            {"id":"b","date":"2026-03-28T23:59Z","name":"Last night"},
            {"id":"c","date":"2026-03-29T22:59Z","name":"Before midnight"},
            {"id":"d","date":"2026-03-29T23:00Z","name":"Next day"},
            {"id":"e","date":"not a date","name":"Ignore this"}
            ]}
            """;
    private static final String MATCH = """
            {"events":[{"id":"a","date":"2026-12-27T15:00Z","name":"Blue at Green",
            "competitions":[{"id":"a","venue":{"fullName":"City Stadium"},
            "status":{"type":{"name":"STATUS_FINAL","state":"post","shortDetail":"FT"}},
            "competitors":[
            {"homeAway":"away","team":{"displayName":"Blue"},"score":{"value":1}},
            {"homeAway":"home","team":{"displayName":"Green"},"score":"2"}],
            "broadcasts":[{"names":["Arena HD","Arena HD"]}],"geoBroadcasts":[{"media":{"shortName":"TV Net"}}]}]}]}
            """;

    static League league(String code) {
        for (League league : League.ALL) if (code.equals(league.code)) return league;
        throw new AssertionError(code);
    }

    private static List<SportsEvent> parse(String json, League league) throws Exception {
        try (JsonReader reader = new JsonReader(new StringReader(json))) {
            return SportsEvent.parse(reader, league);
        }
    }

    @Test public void allDesktopLeaguesHaveUniqueKeysAndFavorites() {
        Set<String> keys = new HashSet<>();
        for (League league : League.ALL) assertTrue(keys.add(league.key));
        assertEquals(41, keys.size());
        assertEquals(6, League.selected(League.DEFAULTS).size());
        assertEquals(Collections.singletonList(LEAGUE), League.selected(Collections.singleton("soccer-por.1")));
    }

    @Test public void aLateGameUsesOneEasternDateAndCorrectionsAreNotGoals() throws Exception {
        String live = MATCH.replace("2026-12-27T15:00Z", "2026-12-27T01:00Z")
                .replace("STATUS_FINAL", "STATUS_IN_PROGRESS").replace("\"post\"", "\"in\"");
        SportsEvent event = parse(live, LEAGUE).get(0);
        GameAlerts.Follow follow = new GameAlerts.Follow(event, null);
        assertEquals("20261226", follow.date());
        assertEquals("", follow.change(event));
        assertEquals("Score corrected", follow.change(parse(live.replace("\"2\"", "\"1\""), LEAGUE).get(0)));
        assertEquals("Final", follow.change(parse(MATCH, LEAGUE).get(0)));
    }

    @Test public void badgesStayWithTheirTeamWhenProviderReversesOrder() throws Exception {
        String game = MATCH.replace("\"Blue\"", "\"Blue\",\"logos\":[{\"href\":\"https://a.espncdn.com/b.png\"}]")
                .replace("\"Green\"", "\"Green\",\"abbreviation\":\"GRN\",\"id\":\"17\"");
        SportsEvent match = parse(game, LEAGUE).get(0);
        assertEquals("GRN", match.homeLabel);
        assertEquals("Blue", match.awayLabel);
        assertEquals("https://a.espncdn.com/i/teamlogos/soccer/500/17.png", match.homeLogo);
        assertEquals("https://a.espncdn.com/b.png", match.awayLogo);
        assertEquals("2 – 1", match.score);
    }

    @Test public void scoresFollowHomeAwayOrderAndNetworksAreUnique() throws Exception {
        SportsEvent match = parse(MATCH, LEAGUE).get(0);
        assertEquals("Green vs Blue", match.name);
        assertTrue(match.finished);
        assertFalse(match.live);
        assertEquals("2 – 1", match.score);
        assertEquals("FT", match.status);
        assertEquals("City Stadium", match.venue);
        assertEquals(Arrays.asList("Arena HD","TV Net"), match.networks);
        assertEquals(Instant.parse("2026-12-27T15:00:00Z").toEpochMilli(), match.startMillis);
    }

    @Test public void scheduledAndPostponedMatchesHaveNoInventedScore() throws Exception {
        SportsEvent upcoming = parse(MATCH.replace("\"post\"", "\"pre\""), LEAGUE).get(0);
        assertFalse(upcoming.finished);
        assertEquals("", upcoming.score);
        SportsEvent cancelled = parse(MATCH.replace("STATUS_FINAL", "STATUS_POSTPONED")
                .replace("\"FT\"", "\"Postponed\""), LEAGUE).get(0);
        assertFalse(cancelled.finished);
        assertEquals("Postponed", cancelled.status);
        assertEquals("", cancelled.score);
        SportsEvent live = parse(MATCH.replace("\"post\"", "\"in\"").replace("\"FT\"", "\"56'\""), LEAGUE).get(0);
        assertTrue(live.live);
        assertEquals("56'", live.status);
    }

    @Test public void racingSessionsAndTennisMatchesAreSeparateEvents() throws Exception {
        String racing = """
                {"events":[{"id":"gp","date":"2026-06-05T11:00Z","name":"Grand Prix",
                "circuit":{"fullName":"Street Circuit"},"competitions":[
                 {"id":"1","type":{"abbreviation":"FP1"},"date":"2026-06-05T11:00Z"},
                 {"id":"2","type":{"abbreviation":"Race"},"date":"2026-06-07T13:00Z"}]}]}
                """;
        List<SportsEvent> sessions = parse(racing, league("f1"));
        assertEquals(2, sessions.size());
        assertEquals("Grand Prix · Race", sessions.get(1).name);
        assertEquals("Street Circuit", sessions.get(1).venue);
        assertNotEquals(sessions.get(0).id, sessions.get(1).id);
        String tennis = """
                {"events":[{"id":"t","name":"City Open","groupings":[{"competitions":[
                {"id":"1","date":"2026-06-07T14:00Z","status":{"type":{"state":"post"}},
                 "competitors":[{"athlete":{"displayName":"A. Green"},"linescores":[{"winner":true},{"winner":true}]},
                 {"athlete":{"displayName":"B. Blue"},"linescores":[{"winner":false},{"winner":false}]}]}]}]}]}
                """;
        SportsEvent match = parse(tennis, league("atp")).get(0);
        assertEquals("City Open", match.tournament);
        assertEquals("A. Green vs B. Blue", match.name);
        assertEquals("2 – 0", match.score);
    }

    @Test public void localDayDeduplicatesOverlappingBoardsAndRespectsDst() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start(InetAddress.getByName("127.0.0.1"), 0);
            server.enqueue(new MockResponse().setBody(DAY));
            server.enqueue(new MockResponse().setBody(DAY));
            SportsClient client = new SportsClient(server.url("/sports/"));
            SportsClient.Result result = client.load(LEAGUE, LocalDate.of(2026,3,29), LISBON,
                    false, new Network.Operation());
            assertFalse(result.incomplete);
            assertFalse(result.failed);
            assertEquals(2, result.events.size());
            assertEquals("Near midnight", result.events.get(0).name);
            assertEquals("Before midnight", result.events.get(1).name);
            for (String date : new String[]{"20260329", "20260328"}) {
                RecordedRequest call = server.takeRequest();
                assertEquals("/sports/soccer/por.1/scoreboard?dates=" + date, call.getPath());
                assertNull(call.getHeader("Cookie"));
                assertNull(call.getHeader("Authorization"));
            }
            client.load(LEAGUE, LocalDate.of(2026,3,29), LISBON, false, new Network.Operation());
            assertEquals(2, server.getRequestCount());
            server.enqueue(new MockResponse().setResponseCode(503));
            server.enqueue(new MockResponse().setBody("not json"));
            SportsClient.Result stale = client.load(LEAGUE, LocalDate.of(2026,3,29), LISBON,
                    true, new Network.Operation());
            assertEquals(2, stale.events.size());
            assertTrue(stale.incomplete);
            assertTrue(stale.failed);
            assertEquals(4, server.getRequestCount());
        }
    }

    @Test public void distinguishesEmptySchedulePartialFailureAndUnavailableData() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start(InetAddress.getByName("127.0.0.1"), 0);
            SportsClient client = new SportsClient(server.url("/sports/"));
            LocalDate day = LocalDate.of(2026,12,27);
            server.enqueue(new MockResponse().setBody(MATCH));
            server.enqueue(new MockResponse().setResponseCode(500));
            SportsClient.Result partial = client.load(LEAGUE, day, LISBON, false, new Network.Operation());
            assertEquals(1, partial.events.size());
            assertFalse(partial.failed);
            assertTrue(partial.incomplete);
            server.enqueue(new MockResponse().setBody(BLANK));
            server.enqueue(new MockResponse().setBody(BLANK));
            SportsClient.Result empty = client.load(LEAGUE, day, LISBON, true, new Network.Operation());
            assertFalse(empty.failed);
            assertFalse(empty.incomplete);
            assertTrue(empty.events.isEmpty());
            server.enqueue(new MockResponse().setBody("{\"error\":\"not available\"}"));
            SportsClient.Result failure = client.load(league("nba"), day, ZoneId.of("America/New_York"),
                    false, new Network.Operation());
            assertTrue(failure.failed);
            assertTrue(failure.events.isEmpty());
        }
    }

    private static Channel station(String name, String id) {
        return new Channel(name, "https://tv.test/" + id, "TV Net", "", id, "", "");
    }

    @Test public void localGuideOutranksNetworkHintsAndNeverMatchesOnlyTheGroup() throws Exception {
        Channel broadcast = station("PT | Arena HD", "1");
        Channel other = station("TV Network", "2");
        Channel guide = station("Stadium", "3");
        Channel blank = station("Movies", "4");
        Catalogue catalogue = new Catalogue(Arrays.asList(broadcast, other, guide, blank));
        SportsEvent event = parse(MATCH, LEAGUE).get(0);
        Guide.Builder builder = new Guide.Builder(false, event.startMillis - 30_000);
        builder.add("3", "Live · Blue - Green", event.startMillis, event.startMillis + 60_000);
        builder.add("4", "Blue Sky", event.startMillis, event.startMillis + 60_000);
        assertEquals(Arrays.asList(guide, broadcast), catalogue.matches(event, builder.build()));
        assertEquals(Collections.singletonList(broadcast), catalogue.matches(event, Guide.empty()));
    }

    @Test public void malformedDataIsNotMistakenForEmptySchedule() {
        assertThrows(IOException.class, () -> parse("{\"message\":\"Unavailable\"}", LEAGUE));
    }
}
