package pt.ynotv.tv;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;

import java.io.IOException;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground score updates. Separate from player, calendar requests and portal accounts. */
final class GameAlerts {
    private static final long DAY = 86_400_000L;
    private static final String KEY = "followed_games_v1";
    private final Map<String, Follow> games = new LinkedHashMap<>();
    private final Map<String, String> pending = new LinkedHashMap<>();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final SportsClient client;
    private final TextView banner;
    private final SharedPreferences preferences;
    private Network.Operation operation;
    private boolean active;
    private String current;
    private final Runnable tick = this::refresh;
    private final Runnable next = this::showNext;

    static boolean terminal(SportsEvent event) {
        return event.finished || event.phase.contains("POSTPON") || event.phase.contains("CANCEL")
                || event.phase.contains("ABANDON");
    }

    private static boolean intermission(String phase) {
        return phase.contains("HALFTIME") || phase.contains("INTERMISSION")
                || phase.contains("END_PERIOD") || phase.contains("END_OF_PERIOD");
    }

    static final class Follow {
        final League league;
        final String id, score, period;
        final long start;
        final boolean live, pause;

        Follow(SportsEvent event, Follow old) {
            league = event.league;
            id = event.id;
            start = event.startMillis;
            live = event.live;
            pause = intermission(event.phase);
            score = event.score.isEmpty() && old != null && old.live ? old.score : event.score;
            period = event.period.isEmpty() && old != null ? old.period : event.period;
        }

        Follow(League league, JSONArray entry) throws JSONException {
            this.league = league;
            id = entry.getString(0);
            start = entry.getLong(1);
            live = entry.getBoolean(2);
            score = entry.getString(3);
            period = entry.getString(4);
            pause = entry.getBoolean(5);
        }

        JSONArray encode() {
            return new JSONArray().put(id).put(start).put(live).put(score).put(period).put(pause);
        }

        long due() { return live ? 0 : start - 60_000L; }

        String date() {
            Instant time = Instant.ofEpochMilli(start);
            String first = time.atZone(ZoneId.of("America/New_York")).toLocalDate()
                    .format(DateTimeFormatter.BASIC_ISO_DATE);
            String last = time.atZone(ZoneId.of("UTC")).toLocalDate().format(DateTimeFormatter.BASIC_ISO_DATE);
            return first.equals(last) ? first : first + "-" + last;
        }

        String change(SportsEvent event) {
            if (event.phase.contains("CANCEL") || event.phase.contains("ABANDON")) return "Cancelled";
            if (event.phase.contains("POSTPON")) return "Postponed";
            if (event.finished) return "Final";
            if (!event.live) return "";
            if (!live) return "Game started";
            if (!event.score.isEmpty() && !score.isEmpty() && !score.equals(event.score)) {
                String[] before = score.split(" – "), after = event.score.split(" – ");
                if (before.length == 2 && after.length == 2) {
                    try {
                        int h = Integer.parseInt(after[0]) - Integer.parseInt(before[0]);
                        int a = Integer.parseInt(after[1]) - Integer.parseInt(before[1]);
                        if (h < 0 || a < 0) return "Score corrected";
                        if ((h > 0) != (a > 0)) {
                            String side = h > 0 ? event.home : event.away;
                            if ("soccer".equals(league.sport) || "hockey".equals(league.sport))
                                return "Goal · " + side;
                            return side + " +" + (h + a);
                        }
                    } catch (NumberFormatException ignored) { /* Non-numeric score. */ }
                }
                return "Score update";
            }
            if (pause != intermission(event.phase)) return pause ? "Play resumed" : "Break";
            if (!period.isEmpty() && !event.period.isEmpty() && !period.equals(event.period))
                return "Period " + event.period;
            return "";
        }
    }

    GameAlerts(Activity host, SportsClient client) {
        this.client = client;
        banner = host.findViewById(R.id.game_alert);
        preferences = host.getSharedPreferences("sports", Activity.MODE_PRIVATE);
        String saved = preferences.getString(KEY, null);
        if (saved == null) return;
        try {
            JSONArray data = new JSONArray(saved);
            for (int i = 0; i < data.length(); ++i) {
                JSONArray entry = data.getJSONArray(i);
                for (League league : League.ALL) {
                    if (entry.getString(0).startsWith(league.key + "/")) {
                        Follow game = new Follow(league, entry);
                        if (game.start + DAY > System.currentTimeMillis()) games.put(game.id, game);
                        break;
                    }
                }
            }
            if (games.size() != data.length()) save();
        } catch (JSONException ignored) { save(); }
    }

    private void save() {
        JSONArray data = new JSONArray();
        for (Follow game : games.values()) data.put(game.encode());
        preferences.edit().putString(KEY, data.toString()).apply();
    }

    boolean follows(SportsEvent game) { return games.containsKey(game.id); }

    void toggle(SportsEvent game) {
        if (games.remove(game.id) != null) {
            pending.remove(game.id);
            if (game.id.equals(current)) showNext();
        } else if (!terminal(game) && game.startMillis + DAY > System.currentTimeMillis()) {
            games.put(game.id, new Follow(game, null));
        }
        save();
        cancel();
        schedule(0);
    }

    private void schedule(long delay) {
        ui.removeCallbacks(tick);
        if (!active || games.isEmpty()) return;
        long first = Long.MAX_VALUE;
        for (Follow game : games.values()) first = Math.min(first, game.due());
        ui.postDelayed(tick, Math.min(DAY, Math.max(delay, first - System.currentTimeMillis())));
    }

    private void refresh() {
        if (!active || games.isEmpty()) return;
        List<Follow> snapshot = new ArrayList<>(games.values());
        Network.Operation request = new Network.Operation();
        operation = request;
        worker.execute(() -> {
            Map<String, SportsEvent> results = new LinkedHashMap<>();
            Map<String, List<Follow>> batches = new LinkedHashMap<>();
            long now = System.currentTimeMillis();
            for (Follow game : snapshot) {
                if (game.due() > now || game.start + DAY <= now) continue;
                String key = game.league.key + "/" + game.date();
                if (!batches.containsKey(key)) batches.put(key, new ArrayList<>());
                batches.get(key).add(game);
            }
            for (List<Follow> batch : batches.values()) {
                Follow first = batch.get(0);
                try {
                    request.check();
                    for (SportsEvent event : client.fetch(first.league, first.date(), request)) {
                        for (Follow match : batch) if (match.id.equals(event.id)) results.put(event.id, event);
                    }
                } catch (IOException ignored) {
                    if (Thread.currentThread().isInterrupted()) return;
                    // Keep the last confirmed state and allow other leagues to update.
                }
            }
            ui.post(() -> {
                if (!active || request != operation) return;
                operation = null;
                accept(results);
                schedule(15_000L);
            });
        });
    }

    void accept(Map<String, SportsEvent> results) {
        boolean dirty = false;
        for (Follow old : new ArrayList<>(games.values())) {
            if (old.start + DAY <= System.currentTimeMillis()) {
                games.remove(old.id);
                dirty = true;
                continue;
            }
            SportsEvent event = results.get(old.id);
            if (event == null || (old.live && !event.live && !terminal(event))) continue;
            String change = old.change(event);
            if (!change.isEmpty()) {
                pending.put(old.id, change + "  ·  " + event.league.name + "\n" + event.name + "   " + event.score);
            }
            if (terminal(event)) {
                games.remove(old.id);
                dirty = true;
            } else {
                Follow updated = new Follow(event, old);
                if (updated.live != old.live || updated.pause != old.pause || updated.start != old.start
                        || !updated.score.equals(old.score) || !updated.period.equals(old.period)) {
                    games.put(old.id, updated);
                    dirty = true;
                }
            }
        }
        if (dirty) save();
        if (current == null && !pending.isEmpty()) showNext();
    }

    private void showNext() {
        ui.removeCallbacks(next);
        if (pending.isEmpty()) {
            current = null;
            banner.setVisibility(View.GONE);
            return;
        }
        current = pending.keySet().iterator().next();
        banner.setText(pending.remove(current));
        banner.setVisibility(View.VISIBLE);
        ui.postDelayed(next, 6000L);
    }

    private void cancel() {
        ui.removeCallbacks(tick);
        if (operation != null) operation.cancel();
        operation = null;
    }

    void start() { active = true; schedule(0); }
    void stop() { active = false; cancel(); pending.clear(); showNext(); }
    void destroy() { stop(); worker.shutdownNow(); }
}
