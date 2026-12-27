package pt.ynotv.tv;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Same ESPN sport and competition identifiers as the desktop sports service. */
final class League {
    final String key, sport, code, name;

    private League(String key, String sport, String code, String name) {
        this.key = key;
        this.sport = sport;
        this.code = code;
        this.name = name;
    }

    static final List<League> ALL = Collections.unmodifiableList(Arrays.asList(
            new League("soccer-por.1", "soccer", "por.1", "Primeira Liga"),
            new League("soccer-eng.1", "soccer", "eng.1", "Premier League"),
            new League("soccer-uefa.champions", "soccer", "uefa.champions", "Champions League"),
            new League("soccer-esp.1", "soccer", "esp.1", "La Liga"),
            new League("nba", "basketball", "nba", "NBA"),
            new League("f1", "racing", "f1", "Formula 1"),
            new League("soccer-uefa.europa", "soccer", "uefa.europa", "Europa League"),
            new League("soccer-uefa.europa.conf", "soccer", "uefa.europa.conf", "Conference League"),
            new League("soccer-ger.1", "soccer", "ger.1", "Bundesliga"),
            new League("soccer-ita.1", "soccer", "ita.1", "Serie A"),
            new League("soccer-fra.1", "soccer", "fra.1", "Ligue 1"),
            new League("soccer-fifa.world", "soccer", "fifa.world", "FIFA World Cup"),
            new League("soccer-fifa.wwc", "soccer", "fifa.wwc", "FIFA Women's World Cup"),
            new League("soccer-uefa.nations", "soccer", "uefa.nations", "UEFA Nations League"),
            new League("soccer-ned.1", "soccer", "ned.1", "Eredivisie"),
            new League("soccer-eng.2", "soccer", "eng.2", "Championship"),
            new League("soccer-usa.1", "soccer", "usa.1", "MLS"),
            new League("soccer-usa.nwsl", "soccer", "usa.nwsl", "NWSL"),
            new League("soccer-usa.nwsl.cup", "soccer", "usa.nwsl.cup", "NWSL Challenge Cup"),
            new League("soccer-mex.1", "soccer", "mex.1", "Liga MX"),
            new League("nfl", "football", "nfl", "NFL"),
            new League("college-football", "football", "college-football", "NCAAF"),
            new League("mens-college-basketball", "basketball", "mens-college-basketball", "NCAAM"),
            new League("womens-college-basketball", "basketball", "womens-college-basketball", "NCAAW"),
            new League("wnba", "basketball", "wnba", "WNBA"),
            new League("mlb", "baseball", "mlb", "MLB"),
            new League("nhl", "hockey", "nhl", "NHL"),
            new League("ufc", "mma", "ufc", "UFC"),
            new League("pga", "golf", "pga", "PGA Tour"),
            new League("lpga", "golf", "lpga", "LPGA"),
            new League("atp", "tennis", "atp", "ATP Tour"),
            new League("wta", "tennis", "wta", "WTA Tour"),
            new League("nascar", "racing", "nascar-premier", "NASCAR Cup"),
            new League("indycar", "racing", "irl", "IndyCar"),
            new League("rugby-180659", "rugby", "180659", "Six Nations"),
            new League("rugby-164205", "rugby", "164205", "Rugby World Cup"),
            new League("rugby-267979", "rugby", "267979", "Premiership"),
            new League("rugby-242041", "rugby", "242041", "Super Rugby"),
            new League("rugby-270559", "rugby", "270559", "Top 14"),
            new League("rugby-league-3", "rugby-league", "3", "NRL"),
            new League("afl", "australian-football", "afl", "AFL")
    ));

    static final Set<String> DEFAULTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "soccer-por.1", "soccer-eng.1", "soccer-uefa.champions", "soccer-esp.1", "nba", "f1")));

    static List<League> selected(Set<String> keys) {
        List<League> result = new ArrayList<>();
        for (League league : ALL) if (keys.contains(league.key)) result.add(league);
        return result;
    }
}
