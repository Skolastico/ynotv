package pt.ynotv.tv;

import android.app.AlertDialog;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.View;
import android.widget.ListView;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;

import okhttp3.HttpUrl;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAlertDialog;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34, qualifiers="sw360dp-w360dp-h800dp-port-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class UniversalLayoutTest {
    public static class TouchActivity extends MainActivity {
        boolean miniRequested;
        @Override public boolean enterPictureInPictureMode(android.app.PictureInPictureParams params) {
            miniRequested = true;
            return true;
        }

        @Override SportsClient createSportsClient() {
            return new SportsClient(HttpUrl.get("http://127.0.0.1:1/"));
        }
    }

    private static void ready(MainActivity host) throws Exception {
        for (int i=0; i<200 && !host.findViewById(R.id.welcome).isShown(); i++) {
            Thread.sleep(10);
            shadowOf(Looper.getMainLooper()).idle();
        }
        assertTrue(host.findViewById(R.id.welcome).isShown());
        assertFalse(DeviceUi.television(host));
    }

    private static void channels(MainActivity host) {
        List<Channel> stations = new ArrayList<>();
        String[] names = {"Horizon", "North TV", "Arena", "Weather", "City Life", "South TV", "Cinema", "Junior", "Waves"};
        String[] groups = {"World News", "Regional", "Sports", "News", "Documentaries", "Regional", "Movies", "Kids", "Music"};
        for (int i=0; i<names.length; i++) {
            stations.add(new Channel(names[i], "https://example.test/" + i, groups[i], "", "c"+i, "", ""));
        }
        host.display(new Catalogue(stations), SourceSpec.playlist("https://example.test/list",""), null);
    }

    static void render(MainActivity host, int w, int h, String file) throws Exception {
        View root=host.findViewById(R.id.shell);
        for (int pass=0; pass<3; pass++) {
            root.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
            root.layout(0,0,w,h);
        }
        Bitmap pixels=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
        pixels.eraseColor(0xff080f1d);
        root.draw(new Canvas(pixels));
        File output=new File("build/screens/"+file+".png");
        output.getParentFile().mkdirs();
        try (FileOutputStream stream=new FileOutputStream(output)) {
            assertTrue(pixels.compress(Bitmap.CompressFormat.PNG,100,stream));
        }
    }

    @Test public void phoneCanFilterFavoriteInspectAndSearch() throws Exception {
        try (var controller=Robolectric.buildActivity(TouchActivity.class).setup()) {
            MainActivity a=controller.get();
            ready(a);
            render(a,360,760,"phone-welcome");
            assertTrue(a.findViewById(R.id.add).getHeight()>=48);
            channels(a);
            render(a,360,760,"phone-library");
            assertFalse(a.findViewById(R.id.group_pane).isShown());
            assertFalse(a.findViewById(R.id.detail).isShown());
            ListView rows=a.findViewById(R.id.channels);
            assertEquals(9,rows.getCount());
            View first=rows.getChildAt(0);
            assertTrue(first.findViewById(R.id.star).performClick());
            assertEquals("★",((TextView)first.findViewById(R.id.star)).getText().toString());
            assertTrue(rows.getOnItemLongClickListener().onItemLongClick(rows, first, 0, 0));
            AlertDialog info=ShadowAlertDialog.getLatestAlertDialog();
            assertTrue(info.isShowing());
            info.dismiss();
            a.findViewById(R.id.heading).performClick();
            AlertDialog groups=ShadowAlertDialog.getLatestAlertDialog();
            assertTrue(groups.isShowing());
            groups.getListView().performItemClick(null, Catalogue.FAVORITES, Catalogue.FAVORITES);
            assertEquals(1,rows.getCount());
            a.findViewById(R.id.search).performClick();
            assertTrue(ShadowAlertDialog.getLatestAlertDialog().isShowing());
            ShadowAlertDialog.getLatestAlertDialog().dismiss();
        }
    }

    @Test @Config(qualifiers="sw800dp-w1200dp-h800dp-land-mdpi")
    public void tabletResizesWithoutLosingChannelDetails() throws Exception {
        try (var controller=Robolectric.buildActivity(TouchActivity.class).setup()) {
            MainActivity a=controller.get();
            ready(a);
            channels(a);
            render(a,1200,800,"tablet-library");
            TextView status = a.findViewById(R.id.status);
            assertEquals(a.getString(R.string.touch_tablet_hint), status.getText().toString());
            assertTrue(a.findViewById(R.id.group_pane).isShown());
            assertTrue(a.findViewById(R.id.detail).isShown());
            ListView rows=a.findViewById(R.id.channels);
            rows.performItemClick(rows.getChildAt(2),2,2);
            assertFalse(a.watching());
            assertEquals("Arena",((TextView)a.findViewById(R.id.name)).getText().toString());
            View groups = a.findViewById(R.id.group_pane);
            View stations = a.findViewById(R.id.station_pane);
            View details = a.findViewById(R.id.detail);
            render(a,800,1024,"tablet-portrait");
            assertTrue(groups.getRight() <= stations.getLeft());
            assertTrue(stations.getWidth() > 475);
            assertEquals(a.getString(R.string.touch_hint), status.getText().toString());
            assertTrue(a.findViewById(R.id.group_pane).isShown());
            assertFalse(a.findViewById(R.id.detail).isShown());
            render(a,420,710,"tablet-split");
            assertEquals(0, stations.getLeft());
            assertTrue(stations.getWidth() >= 380);
            assertFalse(a.findViewById(R.id.group_pane).isShown());
            assertTrue(a.findViewById(R.id.heading).isClickable());
            assertEquals(9,rows.getCount());
            render(a,1200,800,"tablet-restored");
            assertTrue(groups.getRight() <= stations.getLeft());
            assertTrue(stations.getRight() <= details.getLeft());
            assertTrue(details.getWidth() >= 350);
            assertEquals("Arena",((TextView)a.findViewById(R.id.name)).getText().toString());
            int orientation = a.getRequestedOrientation();
            assertTrue(a.findViewById(R.id.watch).performClick());
            assertTrue(a.watching());
            assertEquals(orientation, a.getRequestedOrientation());
            a.exit();
        }
    }

    @Test public void compactCalendarOffersTouchFilters() throws Exception {
        try (var controller=Robolectric.buildActivity(TouchActivity.class).setup()) {
            MainActivity a=controller.get();
            ready(a);
            a.findViewById(R.id.sports).performClick();
            render(a,320,568,"phone-calendar");
            TextView filter=a.findViewById(R.id.event_heading);
            assertTrue(filter.getWidth() >= 150 && filter.length() > 0);
            assertEquals(0, a.findViewById(R.id.events_empty).getLeft());
            assertFalse(a.findViewById(R.id.leagues).isShown());
            assertTrue(a.findViewById(R.id.event_heading).isClickable());
            a.findViewById(R.id.event_heading).performClick();
            AlertDialog picker=ShadowAlertDialog.getLatestAlertDialog();
            assertEquals(League.ALL.size()+1,picker.getListView().getCount());
            picker.dismiss();
            render(a, 1024, 700, "tablet-calendar");
            assertTrue(a.findViewById(R.id.leagues).isShown());
            assertFalse(filter.isClickable());
            assertTrue(a.findViewById(R.id.events_empty).getLeft() >= 200);
            render(a, 320, 568, "phone-calendar-restored");
            assertEquals(0, a.findViewById(R.id.events_empty).getLeft());
            a.findViewById(R.id.sports_back).performClick();
            assertTrue(a.findViewById(R.id.welcome).isShown());
        }
    }

    @Test public void phonePlayerRestoresBrightnessOrientationAndControls() throws Exception {
        try (var controller=Robolectric.buildActivity(TouchActivity.class).setup()) {
            MainActivity a=controller.get();
            ready(a);
            shadowOf(a.getPackageManager()).setSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE,true);
            int before=a.getRequestedOrientation();
            float light=a.getWindow().getAttributes().screenBrightness;
            a.demo();
            PlayerHost p=a.findViewById(R.id.player);
            assertNotNull(p.touch);
            assertEquals(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE,a.getRequestedOrientation());
            p.measure(View.MeasureSpec.makeMeasureSpec(760,View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(360,View.MeasureSpec.EXACTLY));
            p.layout(0,0,760,360);
            for (float x : new float[]{130,580}) {
                assertFalse(p.onInterceptTouchEvent(MotionEvent.obtain(0,0,0,x,170,0)));
                assertTrue(p.onInterceptTouchEvent(MotionEvent.obtain(0,20,2,x,235,0)));
                assertTrue(p.onTouchEvent(MotionEvent.obtain(0,40,1,x,235,0)));
            }
            assertNotEquals(light,a.getWindow().getAttributes().screenBrightness,0.001f);
            ArrayList<View> buttons = new ArrayList<>();
            p.findViewsWithText(buttons, a.getString(R.string.touch_pip), View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION);
            assertEquals(1, buttons.size());
            assertTrue(buttons.get(0).performClick());
            assertTrue(((TouchActivity)a).miniRequested);
            a.onPictureInPictureModeChanged(true,new Configuration(a.getResources().getConfiguration()));
            assertTrue(p.playback.active());
            assertFalse(buttons.get(0).isShown());
            a.onPictureInPictureModeChanged(false,new Configuration(a.getResources().getConfiguration()));
            a.exit();
            assertEquals(before,a.getRequestedOrientation());
            assertEquals(light,a.getWindow().getAttributes().screenBrightness,0.001f);
            assertNull(p.touch);
        }
    }
}
