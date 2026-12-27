package pt.ynotv.tv;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.DialogInterface;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ListView;
import android.widget.TextView;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.shadows.ShadowDialog;

import java.io.File;
import java.io.FileOutputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

import okhttp3.HttpUrl;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;
import static pt.ynotv.tv.StalkerPortalTest.*;

/** TV-sized UI with loopback HTTP, real view inflation and an ephemeral AndroidKeyStore substitute. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "pt-rPT-w960dp-h540dp-land-television-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class TvIntegrationTest {
    private static SecretKey key;
    private static HttpUrl base;
    private MockWebServer server;
    private final AtomicBoolean denied = new AtomicBoolean();
    private final AtomicBoolean firstLink = new AtomicBoolean();
    private final AtomicBoolean nextLink = new AtomicBoolean();
    private final AtomicInteger schedules = new AtomicInteger();

    public static class TestActivity extends MainActivity {
        @Override public LibraryStore createStore() { return new LibraryStore(this, create -> key); }
        @Override SportsClient createSportsClient() { return new SportsClient(base); }
        @Override protected void onCreate(Bundle bundle) {
            setTheme(R.style.Theme_YnoTV);
            super.onCreate(bundle);
        }
    }

    private ActivityController<TestActivity> start() {
        return Robolectric.buildActivity(TestActivity.class).setup();
    }

    private static void waitFor(String message, BooleanSupplier ready) throws Exception {
        for (int i = 0; i < 350 && !ready.getAsBoolean(); i++) {
            Thread.sleep(10);
            shadowOf(Looper.getMainLooper()).idle();
        }
        assertTrue(message, ready.getAsBoolean());
    }

    @Before public void setup() throws Exception {
        key = KeyGenerator.getInstance("AES").generateKey();
        server = new MockWebServer();
        server.start(InetAddress.getByName("127.0.0.1"), 0);
        base = HttpUrl.get("http://127.0.0.1:" + server.getPort() + "/sports/");
        server.setDispatcher(new Dispatcher() {
            @Override public MockResponse dispatch(RecordedRequest request) {
                HttpUrl url = request.getRequestUrl();
                if (url.encodedPath().startsWith("/sports/")) {
                    schedules.incrementAndGet();
                    return schedule(url);
                }
                String action = url.queryParameter("action");
                if (action == null) return new MockResponse().setResponseCode(404);
                switch (action) {
                    case "handshake": return denied.get() ? new MockResponse().setResponseCode(403) : json(HELLO);
                    case "get_profile": return json(PROFILE);
                    case "get_genres": return json(GROUPS);
                    case "get_all_channels": return json(LIST.replace("/play/live.php?stream=102", "/ch/102_"));
                    case "get_epg_info":
                        long now = System.currentTimeMillis() / 1000;
                        return json("""
                                {"js":{"data":{"101":[{"name":"City Cup","start_timestamp":%d,"duration":7200}],
                                "102":[{"name":"News update","start_timestamp":%d,"duration":7200}]}}}
                                """.formatted(now - 3600, now - 3600));
                    case "create_link":
                        if (url.queryParameter("cmd").contains("101")) {
                            firstLink.set(true);
                            return json("{\"js\":{\"cmd\":\"/old.ts\"}}").setBodyDelay(2, TimeUnit.SECONDS);
                        }
                        nextLink.set(true);
                        return json("{\"js\":{\"cmd\":\"/new.ts\"}}");
                    default: return new MockResponse().setResponseCode(404);
                }
            }
        });
    }

    @After public void close() throws Exception {
        server.shutdown();
        key = null;
        base = null;
    }

    private final AtomicInteger liveScore = new AtomicInteger(1);

    private MockResponse schedule(HttpUrl url) {
        LocalDate board = LocalDate.parse(url.queryParameter("dates"), DateTimeFormatter.BASIC_ISO_DATE);
        if (!url.encodedPath().contains("/por.1/")) return json("{\"events\":[]}");
        // Synthetic names, scores and broadcasts are exclusive to this test.
        String[] home = {"River United", "Sporting Hills", "North City", "Westport", "Kingsbridge", "South Town"};
        String[] away = {"Cliffside SC", "Eastside", "Seaside FC", "Blue Rovers", "Central FC", "Old Town"};
        List<String> rows = new ArrayList<>();
        for (int i = 0; i < home.length; i++) {
            String state = i == 0 ? "post" : i == 1 ? "in" : "pre";
            String clock = i == 1 ? "57'" : i == 0 ? "FT" : "Scheduled";
            String start = board.atTime(12 + i * 2, i % 2 == 0 ? 0 : 30)
                    .atZone(ZoneId.systemDefault()).toInstant().toString();
            rows.add("""
                    {"id":"%s-%d","date":"%s","name":"Football","competitions":[
                    {"status":{"type":{"state":"%s","shortDetail":"%s","description":"Scheduled"}},
                    "venue":{"fullName":"City Stadium"},
                    "competitors":[{"team":{"displayName":"%s"},"score":%d},{"team":{"displayName":"%s"},"score":"1"}],
                    "broadcasts":[{"names":["Arena"]}]}]}
                    """.formatted(board, i, start, state, clock, home[i], i == 0 ? 3 : liveScore.get(), away[i]));
        }
        return json("{\"events\":[" + String.join(",", rows) + "]}");
    }

    private static AlertDialog choose(int index) {
        AlertDialog menu = ShadowAlertDialog.getLatestAlertDialog();
        ListView list = menu.getListView();
        list.performItemClick(list.getChildAt(index), index, index);
        return ShadowAlertDialog.getLatestAlertDialog();
    }

    private static List<EditText> inputs(AlertDialog form) {
        List<EditText> fields = new ArrayList<>();
        for (View input : form.getWindow().getDecorView().getFocusables(View.FOCUS_FORWARD))
            if (input instanceof EditText) fields.add((EditText) input);
        return fields;
    }

    private static void dialogScreen(TestActivity activity, Dialog dialog, String file, int width) throws Exception {
        View root = activity.findViewById(android.R.id.content);
        root.measure(View.MeasureSpec.makeMeasureSpec(960, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(540, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, 960, 540);
        Bitmap pixels = Bitmap.createBitmap(960, 540, Bitmap.Config.ARGB_8888);
        pixels.eraseColor(0xff080f1d);
        Canvas canvas = new Canvas(pixels);
        root.draw(canvas);
        canvas.drawColor(0xb0000000);
        View window = dialog.getWindow().getDecorView();
        window.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(520, View.MeasureSpec.AT_MOST));
        int height = window.getMeasuredHeight();
        window.layout(0, 0, width, height);
        assertTrue(height > 0 && height <= 520);
        canvas.translate((960 - width) / 2f, (540 - height) / 2f);
        window.draw(canvas);
        File output = new File("build/screens/" + file + ".png");
        output.getParentFile().mkdirs();
        try (FileOutputStream stream = new FileOutputStream(output)) {
            assertTrue(pixels.compress(Bitmap.CompressFormat.PNG, 100, stream));
        }
    }

    private static void waitForWelcome(TestActivity a) throws Exception {
        waitFor("Welcome screen", () -> a.findViewById(R.id.welcome).isShown());
        a.findViewById(R.id.add).requestFocusFromTouch();
    }

    private static void importPortal(TestActivity a) throws Exception {
        a.importSource(SourceSpec.portal(base.resolve("/c/").toString(), MAC, ""));
        waitFor("Imported channels with native guide", () ->
                ((TextView) a.findViewById(R.id.program)).getText().toString().equals("City Cup"));
    }

    private static void waitForGames(TestActivity a) throws Exception {
        waitFor("Sports request finished", () -> a.findViewById(R.id.sports_progress).getVisibility() == View.GONE);
        ListView events = a.findViewById(R.id.events);
        assertEquals(6, events.getCount());
    }

    @Test public void connectsWithMacFromEnglishFormAndRestoresAfterRestart() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            assertEquals("en", a.getResources().getConfiguration().getLocales().get(0).getLanguage());
            assertEquals("Sports calendar", ((Button) a.findViewById(R.id.sports)).getText().toString());
            assertEquals("Add source", ((Button) a.findViewById(R.id.add)).getText().toString());
            a.findViewById(R.id.add).performClick();
            AlertDialog form = choose(2);
            List<EditText> fields = inputs(form);
            assertEquals(3, fields.size());
            assertEquals("Registered MAC address", fields.get(1).getHint().toString());
            assertFalse(fields.get(1).isSaveEnabled());
            assertNotEquals(0, form.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE);
            dialogScreen(a, form, "portal", 560);
            Button connect = form.getButton(DialogInterface.BUTTON_POSITIVE);
            fields.get(0).setText(base.resolve("/c/").toString());
            fields.get(1).setText("001");
            connect.performClick();
            assertTrue(form.isShowing());
            assertEquals(0, server.getRequestCount());
            fields.get(1).setText("020000123456");
            fields.get(1).requestFocusFromTouch();
            fields.get(2).requestFocus();
            assertEquals(MAC, fields.get(1).getText().toString());
            connect.performClick();
            assertFalse(form.isShowing());
            waitFor("Native TV guide", () -> ((TextView) a.findViewById(R.id.program)).getText().toString().equals("City Cup"));
            assertEquals(2, ((ListView) a.findViewById(R.id.channels)).getCount());
            assertEquals("Arena", ((TextView) a.findViewById(R.id.name)).getText().toString());
            a.favorite(0);
            File file = new File(a.getNoBackupFilesDir(), "library.bin");
            assertTrue(file.exists());
            assertFalse(new String(Files.readAllBytes(file.toPath()), StandardCharsets.ISO_8859_1).contains(MAC));
            assertEquals(MAC, a.createStore().load().connection.mac);
            assertEquals(0, schedules.get());
        }
        try (var restarted = start()) {
            TestActivity a = restarted.get();
            waitFor("Restored portal", () -> ((TextView) a.findViewById(R.id.program)).getText().toString().equals("City Cup"));
            a.chooseGroup(Catalogue.FAVORITES);
            assertEquals(1, ((ListView) a.findViewById(R.id.channels)).getCount());
            a.findViewById(R.id.manage).performClick();
            AlertDialog edit = choose(1);
            assertEquals(MAC, inputs(edit).get(1).getText().toString());
            edit.dismiss();
            a.removeList();
            waitFor("Source removed", () -> !new File(a.getNoBackupFilesDir(), "library.bin").exists());
            assertTrue(a.findViewById(R.id.welcome).isShown());
        }
    }

    @Test public void deniedReplacementKeepsTheOldPortalAndFavorites() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            importPortal(a);
            a.favorite(0);
            denied.set(true);
            a.importSource(SourceSpec.portal(base.resolve("/c/").toString(), "02:00:00:12:34:57", ""));
            waitFor("Access denied", () -> ((TextView) a.findViewById(R.id.status)).getText()
                    .toString().equals(a.getString(R.string.portal_denied)));
            assertEquals(MAC, a.createStore().load().connection.mac);
            AlertDialog failure = ShadowAlertDialog.getLatestAlertDialog();
            assertTrue(failure.isShowing());
            failure.getButton(DialogInterface.BUTTON_POSITIVE).performClick();
            shadowOf(Looper.getMainLooper()).idle();
            AlertDialog fix = ShadowAlertDialog.getLatestAlertDialog();
            assertEquals("02:00:00:12:34:57", inputs(fix).get(1).getText().toString());
            fix.dismiss();
            a.chooseGroup(Catalogue.FAVORITES);
            assertEquals(1, ((ListView) a.findViewById(R.id.channels)).getCount());
        }
    }

    @Test public void receivedAccountRequiresSelectionAndPreservesLocalLibrary() throws Exception {
        Context context = org.robolectric.RuntimeEnvironment.getApplication();
        DesktopAccounts inbox = new DesktopAccounts(context, create -> key);
        byte[] token = DesktopAccountsTest.pair(inbox);
        org.json.JSONObject account = new org.json.JSONObject()
                .put("id", "from-pc").put("kind", "stalker").put("name", "Office")
                .put("mac", "02:00:00:12:34:57").put("url", base.resolve("/c/").toString());
        assertEquals("ok", DesktopAccountsTest.request(inbox, token, new org.json.JSONObject()
                .put("op", "send").put("sources", new org.json.JSONArray().put(account))));
        inbox.disconnect();
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            assertEquals(0, server.getRequestCount());
            importPortal(a);
            a.favorite(0);
            a.findViewById(R.id.manage).performClick();
            AlertDialog options = ShadowAlertDialog.getLatestAlertDialog();
            choose(6);
            waitFor("Account list", () -> ShadowAlertDialog.getLatestAlertDialog() != options);
            assertEquals("", a.activeSlot());
            AlertDialog selection = choose(0);
            assertEquals("", a.activeSlot());
            selection.getButton(DialogInterface.BUTTON_POSITIVE).performClick();
            waitFor("Explicit import", () -> !a.activeSlot().isEmpty());
            assertEquals(inbox.accounts().get(0).slot, a.activeSlot());
            assertEquals(MAC, a.createStore().load().connection.mac);
            assertEquals("02:00:00:12:34:57", a.createStore().forSlot(a, a.activeSlot()).load().connection.mac);
            a.chooseGroup(Catalogue.FAVORITES);
            assertEquals(0, ((ListView) a.findViewById(R.id.channels)).getCount());
            assertEquals(1, a.getSharedPreferences("navigation", Context.MODE_PRIVATE)
                    .getStringSet("favorites", Collections.emptySet()).size());
        }
    }

    @Test public void rapidChannelChangeCancelsOutstandingLinkWithoutClosingPlayer() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            importPortal(a);
            a.watch(0);
            waitFor("First link pending", firstLink::get);
            PlayerHost player = a.findViewById(R.id.player);
            assertTrue(player.playback.active());
            player.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_CHANNEL_UP));
            player.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_CHANNEL_UP));
            waitFor("Next link requested", nextLink::get);
            assertTrue(player.playback.active());
            a.exit();
            assertEquals(View.GONE, player.getVisibility());
            assertFalse(player.playback.active());
            assertEquals(0, player.getChildCount());
            assertEquals(1, ((ListView) a.findViewById(R.id.channels)).getSelectedItemPosition());
        }
    }

    @Test public void calendarWorksBeforeAddingChannelsAndSupportsMonthAndRemoteNavigation() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            assertNull(a.findViewById(R.id.calendar_screen));
            assertEquals(0, schedules.get());
            View root = a.findViewById(android.R.id.content);
            LayoutTest.render(root, "welcome-tv");
            LayoutTest.press(a, KeyEvent.KEYCODE_DPAD_UP);
            assertTrue(a.findViewById(R.id.sports).hasFocus());
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            ListView leagues = a.findViewById(R.id.leagues);
            ListView events = a.findViewById(R.id.events);
            Button date = a.findViewById(R.id.selected_date);
            assertTrue(date.hasFocus());
            assertEquals(42, leagues.getCount());
            LayoutTest.render(root, "calendar");
            LayoutTest.press(a, KeyEvent.KEYCODE_DPAD_DOWN);
            assertTrue(events.hasFocus());
            LayoutTest.press(a, KeyEvent.KEYCODE_DPAD_LEFT);
            assertTrue(leagues.hasFocus());
            LayoutTest.press(a, KeyEvent.KEYCODE_DPAD_RIGHT);
            assertTrue(events.hasFocus());
            events.performItemClick(events.getChildAt(0), 0, 0);
            AlertDialog details = ShadowAlertDialog.getLatestAlertDialog();
            assertEquals("Add source", details.getButton(DialogInterface.BUTTON_POSITIVE).getText().toString());
            details.dismiss();
            date.performClick();
            Dialog month = ShadowDialog.getLatestDialog();
            assertNotNull(month.findViewById(R.id.month_grid));
            dialogScreen(a, month, "month", 500);
            TextView label = month.findViewById(R.id.month_title);
            String current = label.getText().toString();
            month.findViewById(R.id.next_month).performClick();
            assertNotEquals(current, label.getText().toString());
            month.findViewById(R.id.prev_month).performClick();
            assertEquals(current, label.getText().toString());
            month.findViewById(R.id.tomorrow).performClick();
            assertFalse(month.isShowing());
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200));
            waitForGames(a);
            String tomorrow = LocalDate.now().plusDays(1).format(DateTimeFormatter.ofPattern("EEE, d MMM yyyy", Locale.ENGLISH));
            assertEquals(tomorrow, date.getText().toString());
            int before = schedules.get();
            a.findViewById(R.id.prev_day).performClick();
            a.findViewById(R.id.next_day).performClick();
            a.findViewById(R.id.today).performClick();
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200));
            waitForGames(a);
            assertEquals(before, schedules.get());
            a.getOnBackPressedDispatcher().onBackPressed();
            assertFalse(a.findViewById(R.id.calendar_screen).isShown());
            assertTrue(a.findViewById(R.id.sports).hasFocus());
            assertTrue(a.findViewById(R.id.welcome).isShown());
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(70));
            assertEquals(before, schedules.get());
        }
    }

    @Test @Config(qualifiers="sw360dp-w360dp-h800dp-port-mdpi")
    public void phoneCanFollowFromCalendarAndOpenChannelByTouch() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            assertFalse(DeviceUi.television(a));
            importPortal(a);
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            UniversalLayoutTest.render(a, 360, 760, "phone-games");
            ListView events = a.findViewById(R.id.events);
            assertTrue(events.getWidth() >= 320);
            events.performItemClick(events.getChildAt(1), 1, 1);
            Button follow = ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_NEUTRAL);
            assertEquals("Follow game", follow.getText().toString());
            liveScore.set(2);
            follow.performClick();
            a.findViewById(R.id.sports_back).performClick();
            ListView channels = a.findViewById(R.id.channels);
            channels.performItemClick(channels.getChildAt(0), 0, 0);
            TextView notice = a.findViewById(R.id.game_alert);
            waitFor("New goal", notice::isShown);
            assertTrue(notice.getText().toString().contains("2 – 1"));
            assertTrue(a.watching());
            a.exit();
        }
    }

    @Test public void followShowsGoalOverAnotherStreamAndUnfollowStopsUpdates() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            importPortal(a);
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            ListView events = a.findViewById(R.id.events);
            events.performItemClick(events.getChildAt(1), 1, 1);
            Button follow = ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_NEUTRAL);
            assertEquals("Follow game", follow.getText().toString());
            liveScore.set(2);
            follow.performClick();
            a.findViewById(R.id.sports_back).performClick();
            a.watch(0);
            TextView notice = a.findViewById(R.id.game_alert);
            waitFor("New goal", notice::isShown);
            assertTrue(notice.getText().toString().contains("Goal · Sporting Hills"));
            assertTrue(notice.getText().toString().contains("2 – 1"));
            assertFalse(notice.isFocusable());
            assertTrue(((PlayerHost) a.findViewById(R.id.player)).playback.active());
            LayoutTest.render(a.findViewById(android.R.id.content), "game-alert");
            a.exit();
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            events.performItemClick(events.getChildAt(1), 1, 1);
            Button unfollow = ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_NEUTRAL);
            assertEquals("Unfollow", unfollow.getText().toString());
            unfollow.performClick();
            shadowOf(Looper.getMainLooper()).idle();
            assertFalse(notice.isShown());
            assertEquals("[]", a.getSharedPreferences("sports", Context.MODE_PRIVATE).getString("followed_games_v1", ""));
        }
    }

    @Test public void eventSearchReturnsMatchingPortalChannelAndBackReturnsToCalendar() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            importPortal(a);
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            ListView events = a.findViewById(R.id.events);
            events.performItemClick(events.getChildAt(0), 0, 0);
            AlertDialog details = ShadowAlertDialog.getLatestAlertDialog();
            Button find = details.getButton(DialogInterface.BUTTON_POSITIVE);
            assertEquals("Find channel", find.getText().toString());
            find.performClick();
            ListView channels = a.findViewById(R.id.channels);
            waitFor("Network match", () -> channels.isShown() && channels.getCount() == 1);
            assertEquals("Arena", ((TextView) a.findViewById(R.id.name)).getText().toString());
            a.getOnBackPressedDispatcher().onBackPressed();
            assertTrue(a.findViewById(R.id.calendar_screen).isShown());
            waitForGames(a);
            a.findViewById(R.id.sports_back).performClick();
            assertEquals(2, channels.getCount());
        }
    }

    @Test public void leagueSelectionSurvivesRestartAndSourceRemoval() throws Exception {
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            a.findViewById(R.id.sports).performClick();
            waitForGames(a);
            a.findViewById(R.id.edit_leagues).performClick();
            AlertDialog choices = ShadowAlertDialog.getLatestAlertDialog();
            ListView list = choices.getListView();
            assertEquals(41, list.getCount());
            dialogScreen(a, choices, "leagues", 520);
            assertTrue(list.isItemChecked(1));
            list.performItemClick(list.getChildAt(1), 1, 1);
            assertFalse(list.isItemChecked(1));
            choices.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            assertFalse(choices.isShowing());
            waitForGames(a);
            a.closeCalendar();
            a.removeList();
        }
        try (var controller = start()) {
            TestActivity a = controller.get();
            waitForWelcome(a);
            var favorites = a.getSharedPreferences("sports", Context.MODE_PRIVATE).getStringSet("leagues", Collections.emptySet());
            assertEquals(5, favorites.size());
            assertFalse(favorites.contains("soccer-eng.1"));
            assertTrue(favorites.contains("soccer-por.1"));
        }
    }
}
