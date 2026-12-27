package pt.ynotv.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.widget.EditText;
import org.robolectric.shadows.ShadowAlertDialog;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.widget.Button;
import android.widget.ListView;
import android.widget.TextView;
import android.os.Looper;
import android.view.KeyEvent;
import java.util.ArrayList;
import java.util.List;
import java.util.Date;
import java.util.Locale;
import java.text.SimpleDateFormat;
import java.net.InetAddress;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import static org.robolectric.Shadows.shadowOf;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.io.FileOutputStream;

import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "w960dp-h540dp-land-television-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class LayoutTest {
    static void render(View root, String file) throws Exception {
        root.measure(View.MeasureSpec.makeMeasureSpec(960, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(540, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, 960, 540);
        Bitmap pixels = Bitmap.createBitmap(960, 540, Bitmap.Config.ARGB_8888);
        pixels.eraseColor(0xFF080F1D);
        root.draw(new Canvas(pixels));
        File output = new File("build/screens/" + file + ".png");
        output.getParentFile().mkdirs();
        try (FileOutputStream stream = new FileOutputStream(output)) {
            assertTrue(pixels.compress(Bitmap.CompressFormat.PNG, 100, stream));
        }
    }

    @Test public void welcomeActionsReachable() throws Exception {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        activity.setTheme(R.style.Theme_YnoTV);
        View root = activity.getLayoutInflater().inflate(R.layout.home, null);
        root.findViewById(R.id.welcome).setVisibility(View.VISIBLE);
        root.findViewById(R.id.busy).setVisibility(View.GONE);
        ((TextView) root.findViewById(R.id.clock)).setText(android.text.format.DateFormat.format("HH:mm", System.currentTimeMillis()));
        ((android.widget.TextView) root.findViewById(R.id.status)).setText(R.string.welcome_note);
        Button add = root.findViewById(R.id.add);
        activity.setContentView(root);
        add.requestFocusFromTouch();
        render(root, "welcome");
        assertTrue(add.hasFocus());
        assertTrue(root.findViewById(R.id.demo).getRight() <= 490);
        assertTrue(root.findViewById(R.id.channels) instanceof ListView);
        assertEquals(View.GONE, root.findViewById(R.id.library).getVisibility());
    }

    @Test public void browseWithRemoteAndRemoveFavorite() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup();
             MockWebServer server = new MockWebServer()) {
            MainActivity activity = controller.get();
            for (int i = 0; i < 80 && !activity.findViewById(R.id.welcome).isShown(); i++) {
                Thread.sleep(10);
                shadowOf(Looper.getMainLooper()).idle();
            }
            assertTrue(activity.findViewById(R.id.welcome).isShown());
            List<Channel> channels = new ArrayList<>();
            String[] stations = {"Horizon", "North TV", "Weather", "Arena", "Atlântico", "South TV", "Cinema", "Junior"};
            String[] groups = {"News", "Regional", "News", "Sports", "Documentaries", "Regional", "Movies", "Kids"};
            for (int i = 0; i < stations.length; i++) {
                channels.add(new Channel(stations[i], "https://example.test/" + i, groups[i], "", "c" + i, "", ""));
            }
            activity.findViewById(R.id.add).requestFocusFromTouch();
            server.start(InetAddress.getByName("127.0.0.1"), 0);
            long now = System.currentTimeMillis();
            SimpleDateFormat stamp = new SimpleDateFormat("yyyyMMddHHmmss Z", Locale.ROOT);
            String start = stamp.format(new Date(now - 20 * 60_000L));
            String end = stamp.format(new Date(now + 10 * 60_000L));
            String later = stamp.format(new Date(now + 40 * 60_000L));
            String[] programs = {"World News", "City Life", "Weekly Forecast", "Live Sports",
                    "Atlantic Islands", "Southern Kitchen", "Home Cinema", "The Explorers"};
            StringBuilder xml = new StringBuilder("<tv>");
            for (int i = 0; i < programs.length; i++) {
                xml.append("<programme channel='c").append(i).append("' start='").append(start)
                        .append("' stop='").append(end).append("'><title>").append(programs[i]).append("</title></programme>");
            }
            xml.append("<programme channel='c0' start='").append(end).append("' stop='").append(later)
                    .append("'><title>Special Report</title></programme></tv>");
            server.enqueue(new MockResponse().setBody(xml.toString()));
            activity.display(new Catalogue(channels), SourceSpec.playlist("https://example.test/list",
                    "http://127.0.0.1:" + server.getPort() + "/guide.xml"), null);
            TextView current = activity.findViewById(R.id.program);
            for (int i = 0; i < 150 && !current.getText().toString().equals(programs[0]); i++) {
                Thread.sleep(10);
                shadowOf(Looper.getMainLooper()).idle();
            }
            assertEquals(programs[0], current.getText().toString());
            assertTrue(((TextView) activity.findViewById(R.id.next)).getText().toString().contains("Special Report"));
            View root = activity.findViewById(android.R.id.content);
            ListView list = activity.findViewById(R.id.channels);
            activity.favorite(1);
            render(root, "library");
            // Draw into an uncleared buffer, as an older TV might do after an import.
            Bitmap previous = Bitmap.createBitmap(960, 540, Bitmap.Config.ARGB_8888);
            previous.eraseColor(0xffff00ff);
            root.draw(new Canvas(previous));
            assertEquals(0xff080f1d, previous.getPixel(12, 340));
            assertEquals(0xff080f1d, previous.getPixel(55, 457));
            assertEquals(8, list.getCount());
            assertEquals("Horizon", ((TextView) activity.findViewById(R.id.name)).getText().toString());
            assertTrue(list.hasFocus());
            press(activity, KeyEvent.KEYCODE_DPAD_RIGHT);
            assertTrue(activity.findViewById(R.id.watch).hasFocus());
            press(activity, KeyEvent.KEYCODE_DPAD_LEFT);
            assertTrue(list.hasFocus());
            press(activity, KeyEvent.KEYCODE_DPAD_LEFT);
            assertTrue(activity.findViewById(R.id.groups).hasFocus());
            activity.chooseGroup(Catalogue.FAVORITES);
            render(root, "favorites");
            assertEquals(1, list.getCount());
            assertEquals("North TV", ((TextView) activity.findViewById(R.id.name)).getText().toString());
            activity.favorite(0);
            assertEquals(0, list.getCount());
            activity.getOnBackPressedDispatcher().onBackPressed();
            assertEquals(8, list.getCount());
            activity.searchFor("atlantico");
            for (int i = 0; i < 80 && list.getCount() != 1; i++) {
                Thread.sleep(10);
                shadowOf(Looper.getMainLooper()).idle();
            }
            assertEquals(1, list.getCount());
            assertEquals("Atlântico", ((TextView) activity.findViewById(R.id.name)).getText().toString());
            activity.removeList();
            assertEquals(View.VISIBLE, activity.findViewById(R.id.welcome).getVisibility());
            assertEquals(0, list.getCount());
        }
    }

    @Test public void testSignalCanOpenAndCloseWithoutAProvider() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            activity.demo();
            PlayerHost player = activity.findViewById(R.id.player);
            assertEquals(View.VISIBLE, player.getVisibility());
            assertTrue(player.playback.active());
            player.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_CENTER));
            player.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER));
            activity.getOnBackPressedDispatcher().onBackPressed();
            if (player.playback.active()) activity.getOnBackPressedDispatcher().onBackPressed();
            assertEquals(View.GONE, player.getVisibility());
            assertEquals(0, player.getChildCount());
            assertFalse(player.playback.active());
        }
    }

    @Test public void sourceFormRejectsInvalidAddressesAndSubmitsToImporter() {
        try (var controller = Robolectric.buildActivity(Activity.class).setup()) {
            String[] captured = new String[2];
            SourceDialogs options = new SourceDialogs(controller.get(), new SourceDialogs.Actions() {
                public void importSource(SourceSpec source) {
                    captured[0] = source.url;
                    captured[1] = source.epg;
                }
                public void searchFor(String text) { fail(); }
                public void demo() { fail(); }
                public void removeList() { fail(); }
            });
            options.options(null);
            AlertDialog menu = ShadowAlertDialog.getLatestAlertDialog();
            ListView choices = menu.getListView();
            choices.performItemClick(choices.getChildAt(0), 0, 0);
            AlertDialog form = ShadowAlertDialog.getLatestAlertDialog();
            ArrayList<View> inputs = form.getWindow().getDecorView().getFocusables(View.FOCUS_FORWARD);
            List<EditText> fields = new ArrayList<>();
            for (View input : inputs) if (input instanceof EditText) fields.add((EditText) input);
            assertEquals(2, fields.size());
            Button submit = form.getButton(DialogInterface.BUTTON_POSITIVE);
            fields.get(0).setText("example.test");
            submit.performClick();
            assertTrue(form.isShowing());
            assertNull(captured[0]);
            fields.get(0).setText(" https://example.test/tv ");
            fields.get(1).setText("https://example.test/guide.gz");
            submit.performClick();
            assertArrayEquals(new String[]{"https://example.test/tv","https://example.test/guide.gz"}, captured);
        }
    }

    static void press(Activity activity, int key) {
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, key));
        activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, key));
        shadowOf(Looper.getMainLooper()).idle();
    }
}
