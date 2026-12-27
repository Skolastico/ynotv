package pt.ynotv.tv;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;

import java.io.IOException;
import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import static pt.ynotv.tv.Network.object;
import static pt.ynotv.tv.Network.text;

/** A single match, ceremony, race session or multi-day tournament. Times are UTC instants. */
final class SportsEvent {
    final League league;
    final String id, name, home, away, score, status, venue, tournament, phase, period;
    final String homeLogo, awayLogo, homeLabel, awayLabel;
    final boolean live, finished;
    final long startMillis, endMillis;
    final List<String> networks;

    private SportsEvent(League league, String id, String name, String home, String away,
                        String score, String state, String status, String venue, String tournament,
                        long start, long end, Set<String> networks, String phase, String period,
                        JsonObject homeTeam, JsonObject awayTeam) {
        this.league = league;
        this.id = league.key + "/" + id;
        this.name = name;
        this.home = home;
        this.away = away;
        homeLabel = first(text(homeTeam, "abbreviation", "shortDisplayName"), home);
        awayLabel = first(text(awayTeam, "abbreviation", "shortDisplayName"), away);
        homeLogo = crest(homeTeam, league);
        awayLogo = crest(awayTeam, league);
        this.score = score;
        this.status = status;
        this.phase = phase;
        this.period = period;
        this.live = "in".equals(state);
        this.finished = "post".equals(state);
        this.venue = venue;
        this.tournament = tournament;
        this.startMillis = start;
        this.endMillis = end;
        this.networks = Collections.unmodifiableList(new ArrayList<>(networks));
    }

    static List<SportsEvent> parse(JsonReader reader, League league) throws IOException {
        boolean found = false;
        List<SportsEvent> result = new ArrayList<>();
        reader.beginObject();
        while (reader.hasNext()) {
            if (!"events".equals(reader.nextName()) || reader.peek() != JsonToken.BEGIN_ARRAY) {
                reader.skipValue();
                continue;
            }
            found = true;
            reader.beginArray();
            while (reader.hasNext()) {
                JsonObject event = object(Network.read(reader));
                if (event == null) continue;
                JsonArray groups = array(event, "groupings");
                if (groups != null && groups.size() > 0) {
                    // Tennis groups singles and doubles under the same tournament.
                    for (JsonElement group : groups)
                        add(result, league, event, array(object(group), "competitions"));
                } else add(result, league, event, array(event, "competitions"));
            }
            reader.endArray();
        }
        reader.endObject();
        if (!found) throw new IOException("Missing sports schedule.");
        return Collections.unmodifiableList(result);
    }

    private static void add(List<SportsEvent> out, League league, JsonObject event, JsonArray games)
            throws IOException {
        if (games == null || games.size() == 0) {
            SportsEvent row = match(league, event, event);
            if (row != null) out.add(row);
        } else {
            for (JsonElement element : games) {
                if (out.size() >= 2000) throw new IOException("Too many competitions.");
                SportsEvent row = match(league, event, object(element));
                if (row != null) out.add(row);
            }
        }
        if (out.size() > 2000) throw new IOException("Too many events.");
    }

    private static SportsEvent match(League league, JsonObject event, JsonObject game) {
        if (game == null) return null;
        long start = instant(first(text(game, "date", "startDate"), text(event, "date")));
        if (start == Long.MIN_VALUE) return null;
        long end = "golf".equals(league.sport) ? instant(text(event, "endDate")) : start;
        String title = text(event, "name", "shortName");
        String name = title, home = "", away = "", score = "", tournament = "";
        JsonObject info = child(game, "status");
        if (info == null) info = child(event, "status");
        JsonObject type = child(info, "type");
        String state = text(type, "state");
        String status = text(type, "description", "name");
        boolean underway = "in".equals(state) || "post".equals(state);
        if ("in".equals(state)) status = first(text(type, "shortDetail"), "Live");
        if ("post".equals(state)) status = first(text(type, "shortDetail"), "Final");
        if ("pre".equals(state) && "Scheduled".equalsIgnoreCase(status)) status = "";
        String internal = text(type, "name").toUpperCase(Locale.ROOT);
        if (internal.contains("POSTPON") || internal.contains("CANCEL") || internal.contains("DELAY")) {
            status = text(type, "description", "shortDetail");
            state = "pre";
            underway = false;
        }
        JsonArray sides = array(game, "competitors");
        JsonObject homeTeam = null, awayTeam = null;
        if ("racing".equals(league.sport)) {
            String session = text(child(game, "type"), "abbreviation", "text");
            if (!session.isEmpty()) name += " · " + session;
        } else if (sides != null && sides.size() == 2 && !"golf".equals(league.sport)) {
            JsonObject one = object(sides.get(0)), two = object(sides.get(1));
            if ("away".equals(text(one, "homeAway")) || "home".equals(text(two, "homeAway"))) {
                JsonObject swap = one; one = two; two = swap;
            }
            home = sideName(one);
            away = sideName(two);
            homeTeam = child(one, "team");
            awayTeam = child(two, "team");
            if (!home.isEmpty() && !away.isEmpty()) name = home + " vs " + away;
            if ("tennis".equals(league.sport) || "mma".equals(league.sport)) tournament = title;
            if (underway) {
                String a = points(one), b = points(two);
                if (!a.isEmpty() && !b.isEmpty()) score = a + " – " + b;
                else if ("tennis".equals(league.sport) && array(one, "linescores") != null
                        && array(two, "linescores") != null)
                    score = sets(one) + " – " + sets(two);
            }
        }
        if (name.isEmpty()) return null;
        String venue = first(text(child(game, "venue"), "fullName", "displayName"),
                text(child(event, "venue"), "fullName", "displayName"),
                text(child(event, "circuit"), "fullName", "shortName"));
        Set<String> networks = new LinkedHashSet<>();
        JsonArray broadcasts = array(game, "broadcasts");
        if (broadcasts != null) for (JsonElement broadcast : broadcasts) {
            JsonArray names = array(object(broadcast), "names");
            if (names != null) for (JsonElement n : names)
                if (n.isJsonPrimitive()) addNetwork(networks, n.getAsString());
        }
        JsonArray geo = array(game, "geoBroadcasts");
        if (geo != null) for (JsonElement b : geo)
            addNetwork(networks, text(child(object(b), "media"), "shortName", "displayName"));
        if (networks.isEmpty()) addNetwork(networks, text(game, "broadcast"));
        String id = first(text(game, "id"), text(event, "id") + "/" + name + "/" + start);
        return new SportsEvent(league, id, name, home, away, score, state, status, venue,
                tournament, start, Math.max(start, end), networks, internal, text(info, "period"), homeTeam, awayTeam);
    }

    private static String crest(JsonObject team, League league) {
        if (team == null) return "";
        String logo = text(team, "logo");
        if (!logo.isEmpty()) return logo;
        JsonArray logos = array(team, "logos");
        if (logos != null) for (JsonElement entry : logos) {
            logo = text(object(entry), "href");
            if (!logo.isEmpty()) return logo;
        }
        String id = text(team, "id");
        if (id.isEmpty() || id.length() > 20) return "";
        for (int i = 0; i < id.length(); i++) if (!Character.isDigit(id.charAt(i))) return "";
        String path = "soccer".equals(league.sport) ? "soccer" : switch (league.key) {
            case "nfl", "nba", "wnba", "nhl", "mlb" -> league.key;
            case "college-football", "mens-college-basketball", "womens-college-basketball" -> "ncaa";
            default -> "";
        };
        return path.isEmpty() ? "" : "https://a.espncdn.com/i/teamlogos/" + path + "/500/" + id + ".png";
    }

    private static String sideName(JsonObject side) {
        return first(text(child(side, "team"), "displayName", "name", "shortDisplayName", "abbreviation"),
                text(child(side, "athlete"), "displayName", "fullName"), text(side, "displayName", "name"));
    }

    private static String points(JsonObject side) {
        return first(text(side, "score"), text(child(side, "score"), "displayValue", "value"));
    }

    private static int sets(JsonObject side) {
        int n = 0;
        for (JsonElement set : array(side, "linescores")) if (Network.yes(object(set), "winner")) n++;
        return n;
    }

    private static void addNetwork(Set<String> names, String name) {
        String clean = name.trim();
        if (names.size() < 12 && !clean.isEmpty() && clean.length() <= 80) names.add(clean);
    }

    private static String first(String... options) {
        for (String value : options) if (!value.isEmpty()) return value;
        return "";
    }

    private static JsonObject child(JsonObject parent, String key) {
        return parent == null ? null : object(parent.get(key));
    }

    private static JsonArray array(JsonObject parent, String key) {
        JsonElement element = parent == null ? null : parent.get(key);
        return element == null || !element.isJsonArray() ? null : element.getAsJsonArray();
    }

    private static long instant(String iso) {
        try {
            return OffsetDateTime.parse(iso).toInstant().toEpochMilli();
        } catch (DateTimeException | ArithmeticException e) {
            return Long.MIN_VALUE;
        }
    }
}
