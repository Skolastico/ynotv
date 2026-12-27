package pt.ynotv.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import static android.view.View.GONE;
import static android.view.View.VISIBLE;

final class SportsCalendar {
    interface Actions {
        void closeCalendar();
        boolean hasChannels();
        void findChannels(SportsEvent event);
    }

    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("EEE, d MMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm", Locale.ENGLISH);
    private static final DateTimeFormatter DETAIL = DateTimeFormatter.ofPattern("EEE, d MMM yyyy · HH:mm", Locale.ENGLISH);
    private final Activity host;
    private final Actions actions;
    private final View root, progress, edit;
    private final ListView leagues, events;
    private final Button date;
    private final TextView heading, empty, note, local;
    private final SharedPreferences preferences;
    private final Set<String> favorites;
    private final ScheduleLoader loader;
    private final GameAlerts alerts;
    private final LeagueRows options = new LeagueRows();
    private final EventRows games = new EventRows();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable timer = () -> load(false, false);
    private final Runnable change = () -> load(false, true);
    private List<SportsEvent> rows = Collections.emptyList();
    private ZoneId zone = ZoneId.systemDefault();
    private LocalDate day = LocalDate.now(zone);
    private Dialog dialog;
    private int selected;
    private boolean focusEvents;
    private final boolean touch;

    SportsCalendar(Activity activity, View root, Actions actions, SportsClient client, GameAlerts alerts) {
        this.alerts = alerts;
        this.host = activity;
        touch = !DeviceUi.television(activity);
        this.root = root;
        this.actions = actions;
        loader = new ScheduleLoader(client);
        preferences = host.getSharedPreferences("sports", Context.MODE_PRIVATE);
        favorites = new HashSet<>(preferences.getStringSet("leagues", League.DEFAULTS));
        if (League.selected(favorites).isEmpty()) favorites.addAll(League.DEFAULTS);
        date = root.findViewById(R.id.selected_date);
        leagues = root.findViewById(R.id.leagues);
        events = root.findViewById(R.id.events);
        heading = root.findViewById(R.id.event_heading);
        empty = root.findViewById(R.id.events_empty);
        note = root.findViewById(R.id.sports_note);
        progress = root.findViewById(R.id.sports_progress);
        local = root.findViewById(R.id.event_local);
        edit = root.findViewById(R.id.edit_leagues);

        leagues.setAdapter(options);
        leagues.setOnItemClickListener((parent, view, index, id) -> chooseLeague(index));
        events.setAdapter(games);
        events.setEmptyView(empty);
        events.setOnItemClickListener((parent, view, index, id) -> details(rows.get(index)));
        events.setOnKeyListener((v, key, ev) -> {
            if (ev.getAction() != KeyEvent.ACTION_DOWN) return false;
            if (key == KeyEvent.KEYCODE_DPAD_LEFT) {
                leagues.requestFocus();
                leagues.setSelection(selected);
                return true;
            }
            return key == KeyEvent.KEYCODE_DPAD_UP && events.getSelectedItemPosition() <= 0 && date.requestFocus();
        });
        leagues.setOnKeyListener((v, key, ev) -> {
            if (ev.getAction() != KeyEvent.ACTION_DOWN) return false;
            if (key == KeyEvent.KEYCODE_DPAD_RIGHT) {
                chooseLeague(leagues.getSelectedItemPosition());
                return true;
            }
            return key == KeyEvent.KEYCODE_DPAD_UP && leagues.getSelectedItemPosition() <= 0 && edit.requestFocus();
        });
        edit.setOnClickListener(v -> editLeagues());
        root.findViewById(R.id.sports_back).setOnClickListener(v -> actions.closeCalendar());
        if (touch) {
            heading.setOnClickListener(v -> {
                String[] names = new String[options.getCount()];
                for (int i=0; i<names.length; i++) names[i] = options.getItem(i);
                dialog = new AlertDialog.Builder(host).setTitle(R.string.touch_leagues)
                        .setSingleChoiceItems(names, selected, (d,i) -> {
                            d.dismiss();
                            chooseLeague(i);
                        }).show();
            });
            ((AdaptiveColumn) root).onResize((width, height) -> columns(width >= DeviceUi.dp(host, 600)));
            date.setOnClickListener(v -> {
                dialog = new android.app.DatePickerDialog(host, (picker, y, m, d) ->
                        chooseDate(LocalDate.of(y,m+1,d)), day.getYear(), day.getMonthValue()-1, day.getDayOfMonth());
                dialog.show();
            });
        } else date.setOnClickListener(v -> dialog = new MonthDialog(host, day, this::chooseDate).show());
        root.findViewById(R.id.prev_day).setOnClickListener(v -> chooseDate(day.minusDays(1)));
        root.findViewById(R.id.next_day).setOnClickListener(v -> chooseDate(day.plusDays(1)));
        root.findViewById(R.id.today).setOnClickListener(v -> chooseDate(LocalDate.now(zone)));
        root.findViewById(R.id.refresh_sports).setOnClickListener(v -> load(true, false));
        for (int id : new int[]{R.id.prev_day, R.id.selected_date, R.id.next_day, R.id.today, R.id.refresh_sports}) {
            root.findViewById(id).setOnKeyListener((v, key, ev) -> {
                if (ev.getAction() != KeyEvent.ACTION_DOWN || key != KeyEvent.KEYCODE_DPAD_DOWN) return false;
                return (rows.isEmpty() ? leagues : events).requestFocus();
            });
        }
    }

    private void columns(boolean rail) {
        leagues.setVisibility(rail ? VISIBLE : GONE);
        local.setVisibility(rail ? VISIBLE : GONE);
        DeviceUi.picker(heading, !rail);
    }

    boolean visible() { return root.getVisibility() == VISIBLE; }

    void open() {
        root.setVisibility(VISIBLE);
        zone = ZoneId.systemDefault();
        date.requestFocus();
        load(false, false);
    }

    void pause() {
        focusEvents = false;
        ui.removeCallbacksAndMessages(null);
        loader.cancel();
    }

    void hide() {
        pause();
        if (dialog != null) dialog.dismiss();
        root.setVisibility(GONE);
    }

    void destroy() {
        hide();
        loader.destroy();
    }

    private void chooseDate(LocalDate next) {
        if (next.getYear() < 1900 || next.getYear() > 2100) return;
        day = next;
        pause();
        startLoading(true);
        // Rapid day changes should not launch a request for every intermediate day.
        ui.postDelayed(change, 160);
    }

    private void chooseLeague(int index) {
        if (index < 0 || index > League.ALL.size()) return;
        if (index == selected && !rows.isEmpty()) {
            events.requestFocus();
            return;
        }
        selected = index;
        options.notifyDataSetChanged();
        focusEvents = true;
        load(false, true);
    }

    private void startLoading(boolean clear) {
        date.setText(day.format(touch ? DateTimeFormatter.ofPattern(host.getString(R.string.touch_date), Locale.ENGLISH) : DATE));
        date.setContentDescription(host.getString(R.string.show_calendar, day.format(DATE)));
        local.setText(host.getString(R.string.time_zone, zone.getId().replace('_', ' ')));
        if (clear) {
            rows = Collections.emptyList();
            games.notifyDataSetChanged();
        }
        showStatus(true, false, false);
    }

    private void load(boolean refresh, boolean clear) {
        ui.removeCallbacks(timer);
        ui.removeCallbacks(change);
        startLoading(clear);
        List<League> chosen = selected == 0 ? League.selected(favorites)
                : Collections.singletonList(League.ALL.get(selected - 1));
        loader.request(chosen, day, zone, refresh, (updated, loading, failed, incomplete) -> {
            // Keep the entire previous schedule on screen during an automatic refresh.
            if (!clear && !rows.isEmpty() && loading) return;
            int index = events.getSelectedItemPosition();
            String old = index >= 0 && index < rows.size() ? rows.get(index).id : "";
            rows = updated;
            games.notifyDataSetChanged();
            if (!old.isEmpty()) {
                for (int i = 0; i < rows.size(); i++) if (old.equals(rows.get(i).id)) {
                    if (index != i) events.setSelection(i);
                    break;
                }
            }
            showStatus(loading, failed, incomplete);
            if (!rows.isEmpty() && focusEvents) {
                focusEvents = false;
                if (leagues.hasFocus() && leagues.getSelectedItemPosition() == selected) events.requestFocus();
            }
            if (!loading) {
                focusEvents = false;
                if (day.equals(LocalDate.now(zone))) ui.postDelayed(timer, 60_000L);
            }
        });
    }

    private void showStatus(boolean loading, boolean failed, boolean incomplete) {
        progress.setVisibility(loading ? VISIBLE : GONE);
        String filter = options.getItem(selected).toUpperCase(Locale.ENGLISH);
        String count = host.getResources().getQuantityString(R.plurals.event_count, rows.size(), rows.size());
        heading.setText(loading && rows.isEmpty() ? filter : TextUtils.join("   /   ", new String[]{filter, count}));
        empty.setText(loading ? R.string.sports_loading : failed ? R.string.sports_failed
                : incomplete ? R.string.sports_partial : R.string.sports_empty);
        note.setText(loading ? R.string.sports_loading : incomplete && !rows.isEmpty()
                ? R.string.sports_partial : touch ? R.string.touch_schedule : R.string.sports_help);
    }

    private void editLeagues() {
        int count = League.ALL.size();
        String[] labels = new String[count];
        boolean[] checked = new boolean[count];
        for (int i = 0; i < count; i++) {
            labels[i] = League.ALL.get(i).name;
            checked[i] = favorites.contains(League.ALL.get(i).key);
        }
        AlertDialog choices = new AlertDialog.Builder(host).setTitle(R.string.choose_leagues)
                .setMultiChoiceItems(labels, checked, (d, index, state) -> checked[index] = state)
                .setPositiveButton(R.string.save, null).setNegativeButton(R.string.cancel, null).create();
        dialog = choices;
        choices.show();
        choices.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            Set<String> next = new HashSet<>();
            for (int i = 0; i < count; i++) if (checked[i]) next.add(League.ALL.get(i).key);
            if (next.isEmpty()) {
                Toast.makeText(host, R.string.need_league, Toast.LENGTH_SHORT).show();
                return;
            }
            favorites.clear();
            favorites.addAll(next);
            preferences.edit().putStringSet("leagues", next).apply();
            choices.dismiss();
            selected = 0;
            leagues.setSelection(0);
            options.notifyDataSetChanged();
            load(false, true);
        });
    }

    private void details(SportsEvent event) {
        List<String> info = new ArrayList<>();
        info.add(event.league.name);
        if (!event.tournament.isEmpty()) info.add(event.tournament);
        info.add(DETAIL.format(Instant.ofEpochMilli(event.startMillis).atZone(zone)));
        if (!event.venue.isEmpty()) info.add(event.venue);
        if (!event.status.isEmpty() || !event.score.isEmpty())
            info.add((event.score + "   " + event.status).trim());
        if (!event.networks.isEmpty()) {
            info.add("\n" + TextUtils.join("  ·  ", event.networks));
            info.add(host.getString(R.string.event_station));
        }
        boolean connected = actions.hasChannels();
        info.add("\n" + host.getString(connected ? R.string.event_watch : R.string.event_source));
        AlertDialog.Builder builder = new AlertDialog.Builder(host).setTitle(event.name).setMessage(TextUtils.join("\n", info))
                .setPositiveButton(connected ? R.string.event_find : R.string.add_list,
                        (d, which) -> actions.findChannels(event))
                .setNegativeButton(R.string.close, null);
        if (alerts.follows(event) || !GameAlerts.terminal(event)) {
            builder.setNeutralButton(alerts.follows(event) ? R.string.unfollow_game : R.string.follow_game,
                    (d, which) -> {
                        alerts.toggle(event);
                        games.notifyDataSetChanged();
                    });
        }
        dialog = builder.show();
    }

    private final class LeagueRows extends BaseAdapter {
        @Override public int getCount() { return League.ALL.size() + 1; }
        @Override public String getItem(int i) {
            return i == 0 ? host.getString(R.string.my_leagues) : League.ALL.get(i - 1).name;
        }
        @Override public long getItemId(int i) { return i; }
        @Override public View getView(int i, View reuse, ViewGroup parent) {
            TextView label = reuse == null ? (TextView) host.getLayoutInflater().inflate(
                    R.layout.group, parent, false) : (TextView) reuse;
            if (touch) label.getLayoutParams().height = DeviceUi.dp(host, 50);
            label.setText(getItem(i));
            label.setTextColor(i == selected ? 0xff89e0ff : 0xfff5f8ff);
            label.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0,
                    i > 0 && favorites.contains(League.ALL.get(i - 1).key) ? R.drawable.league_star : 0, 0);
            return label;
        }
    }

    private static final class Holder {
        final TextView time, state, title, info, score;
        Holder(View view) {
            time = view.findViewById(R.id.event_time);
            state = view.findViewById(R.id.event_state);
            title = view.findViewById(R.id.event_title);
            info = view.findViewById(R.id.event_info);
            score = view.findViewById(R.id.event_score);
        }
    }

    private final class EventRows extends BaseAdapter {
        @Override public int getCount() { return rows.size(); }
        @Override public SportsEvent getItem(int i) { return rows.get(i); }
        @Override public long getItemId(int i) { return i; }
        @Override public View getView(int i, View view, ViewGroup parent) {
            if (view == null) {
                view = host.getLayoutInflater().inflate(touch ? R.layout.touch_event : R.layout.event, parent, false);
                view.setTag(new Holder(view));
            }
            Holder line = (Holder) view.getTag();
            SportsEvent event = getItem(i);
            String time = TIME.format(Instant.ofEpochMilli(event.startMillis).atZone(zone));
            line.time.setText(event.live ? host.getString(R.string.event_live) : time);
            line.time.setTextColor(event.live ? 0xff60efbb : 0xfff5f8ff);
            String state = event.finished ? host.getString(R.string.event_final) : event.status;
            line.state.setVisibility(state.isEmpty() ? GONE : VISIBLE);
            line.state.setText(state);
            line.title.setText(event.name);
            List<String> caption = new ArrayList<>();
            if (alerts.follows(event)) caption.add(host.getString(R.string.following_game));
            caption.add(event.league.name);
            if (!event.tournament.isEmpty()) caption.add(event.tournament);
            caption.addAll(event.networks);
            line.info.setText(TextUtils.join("   ·   ", caption));
            line.score.setText(event.score);
            line.score.setTextColor(event.live ? 0xff60efbb : 0xfff5f8ff);
            return view;
        }
    }
}
