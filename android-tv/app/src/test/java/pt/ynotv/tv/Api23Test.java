package pt.ynotv.tv;

import android.app.AlertDialog;
import android.content.Context;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.ListView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;

import java.net.InetAddress;
import java.util.Collections;

import okhttp3.HttpUrl;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

/** Compatibility checks for the oldest supported Android TV platform. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 23, qualifiers = "pt-rPT-w960dp-h540dp-land-television-tvdpi")
public class Api23Test {
    private static HttpUrl base;

    public static class Api23Activity extends MainActivity {
        @Override SportsClient createSportsClient() { return new SportsClient(base); }
        @Override protected void onCreate(android.os.Bundle state) {
            setTheme(R.style.Theme_YnoTV);
            super.onCreate(state);
        }
    }

    @SuppressWarnings("deprecation")
    @Test public void opensEnglishCalendarAndPortalFormOnAndroidSix() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start(InetAddress.getByName("127.0.0.1"), 0);
            base = server.url("/sports/");
            server.setDispatcher(new Dispatcher() {
                @Override public MockResponse dispatch(RecordedRequest request) {
                    return new MockResponse().setBody("{\"events\":[]}");
                }
            });
            try (var controller = Robolectric.buildActivity(Api23Activity.class).setup()) {
                MainActivity tv = controller.get();
                for (int i = 0; i < 120 && !tv.findViewById(R.id.add).isShown(); i++) {
                    Thread.sleep(10);
                    shadowOf(Looper.getMainLooper()).idle();
                }
                assertEquals("en", tv.getResources().getConfiguration().locale.getLanguage());
                assertTrue(tv.findViewById(R.id.add).isShown());
                tv.getSharedPreferences("sports", Context.MODE_PRIVATE).edit()
                        .putStringSet("leagues", Collections.singleton("nba")).apply();
                Button calendar = tv.findViewById(R.id.sports);
                assertEquals("Sports calendar", calendar.getText().toString());
                calendar.performClick();
                for (int i = 0; i < 200 && tv.findViewById(R.id.sports_progress).isShown(); i++) {
                    Thread.sleep(10);
                    shadowOf(Looper.getMainLooper()).idle();
                }
                assertTrue(server.getRequestCount() > 0);
                assertTrue(tv.findViewById(R.id.events_empty).isShown());
                assertEquals(View.GONE, tv.findViewById(R.id.sports_progress).getVisibility());
                tv.getOnBackPressedDispatcher().onBackPressed();
                tv.findViewById(R.id.add).performClick();
                AlertDialog choices = ShadowAlertDialog.getLatestAlertDialog();
                ListView list = choices.getListView();
                assertEquals("Stalker portal · MAC address", list.getItemAtPosition(2));
                list.performItemClick(list.getChildAt(2), 2, 2);
                AlertDialog form = ShadowAlertDialog.getLatestAlertDialog();
                assertEquals("Connect", form.getButton(AlertDialog.BUTTON_POSITIVE).getText().toString());
                form.dismiss();
            }
        }
    }
}
