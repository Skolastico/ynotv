package pt.ynotv.tv;

import android.content.Context;
import android.util.AttributeSet;
import android.widget.LinearLayout;

/** Apply pane changes before measuring the children, including on the first frame after a resize. */
public final class AdaptiveColumn extends LinearLayout {
    interface Resize {
        void apply(int width, int height);
    }

    private int width, height;
    private Resize resize;

    public AdaptiveColumn(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    void onResize(Resize resize) {
        this.resize = resize;
        width = height = 0;
        requestLayout();
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int w = MeasureSpec.getSize(widthSpec), h = MeasureSpec.getSize(heightSpec);
        if (resize != null && w > 0 && h > 0 && (width != w || height != h)) {
            width = w;
            height = h;
            resize.apply(width, height);
        }
        super.onMeasure(widthSpec, heightSpec);
    }
}
