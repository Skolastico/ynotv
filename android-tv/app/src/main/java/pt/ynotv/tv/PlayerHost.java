package pt.ynotv.tv;

import android.content.Context;
import android.util.AttributeSet;
import android.view.KeyEvent;
import android.widget.FrameLayout;

/** Route remote buttons before the focused transport controls consume them. */
public final class PlayerHost extends FrameLayout {
    Playback playback;

    public PlayerHost(Context context, AttributeSet attrs) { super(context, attrs); }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        return (playback != null && playback.handle(event)) || super.dispatchKeyEvent(event);
    }
}
