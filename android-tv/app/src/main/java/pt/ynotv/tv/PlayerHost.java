package pt.ynotv.tv;

import android.content.Context;
import android.util.AttributeSet;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.widget.FrameLayout;

/** Route remote buttons before the focused transport controls consume them. */
public final class PlayerHost extends FrameLayout {
    Playback playback;
    TouchPlayback touch;

    public PlayerHost(Context context, AttributeSet attrs) { super(context, attrs); }

    @Override public boolean onInterceptTouchEvent(MotionEvent event) {
        return touch != null && touch.intercept(event, getWidth(), getHeight());
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
        return (touch != null && touch.swipe(event, getHeight())) || super.onTouchEvent(event);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        return (playback != null && playback.handle(event)) || super.dispatchKeyEvent(event);
    }
}
