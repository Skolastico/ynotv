package pt.ynotv.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.util.AttributeSet;
import android.view.View;

/** Static, resolution-independent illustration for first launch. */
public final class SignalArt extends View {
    private final Paint brush = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path wave = new Path();
    private final boolean touch;
    private final Shader halo;
    private final Shader ink = new LinearGradient(398, 0, 960, 0,
            new int[]{0x004569d2, 0xff4987ff, 0xff90f5ff, 0xff3277fb},
            new float[]{0f, .34f, .63f, 1f}, Shader.TileMode.CLAMP);

    public SignalArt(Context context, AttributeSet attrs) {
        super(context, attrs);
        touch = !DeviceUi.television(context);
        halo = new RadialGradient(touch ? 708 : 724, touch ? 264 : 260, touch ? 254 : 440,
                new int[]{0xff184582, 0xff102850, 0xff080f1d}, null, Shader.TileMode.CLAMP);
    }

    @Override protected void onDraw(Canvas canvas) {
        canvas.save();
        if (touch) {
            float scale = Math.min(getWidth()/540f, getHeight()/518f);
            canvas.translate(getWidth()/2f-708*scale, getHeight()/2f-264*scale);
            canvas.scale(scale, scale);
        } else canvas.scale(getWidth() / 960f, getHeight() / 540f);
        brush.setShader(halo);
        brush.setStyle(Paint.Style.FILL);
        canvas.drawRect(0, 0, touch ? 1000 : 960, 540, brush);
        brush.setShader(null);
        brush.setStyle(Paint.Style.STROKE);
        brush.setStrokeWidth(1);
        brush.setColor(0x244e8fff);
        for (int r = 100; r <= 260; r += 40) canvas.drawCircle(708, 264, r, brush);
        brush.setShader(ink);
        for (int i = 0; i < 32; i++) {
            float v = i / 31f;
            wave.reset();
            wave.moveTo(398, 285 + 62 * v);
            wave.cubicTo(533, 440 - 325 * v, 600, 96 + 96 * v, 683, 239 + 76 * v);
            wave.cubicTo(778, 416 + 70 * v, 800, 115 + 240 * v, 996, 103 + 271 * v);
            brush.setAlpha(60 + i * 5);
            brush.setStrokeWidth(i == 31 ? 2 : 1);
            canvas.drawPath(wave, brush);
        }
        brush.setShader(null);
        brush.setStyle(Paint.Style.FILL);
        brush.setColor(0xff081b38);
        canvas.drawCircle(708, 264, 78, brush);
        brush.setColor(0xffa4e8ff);
        brush.setStyle(Paint.Style.STROKE);
        brush.setStrokeWidth(2);
        canvas.drawCircle(708, 264, 78, brush);
        brush.setColor(0xffd9f9ff);
        brush.setStrokeWidth(10);
        brush.setStrokeJoin(Paint.Join.ROUND);
        wave.reset();
        wave.moveTo(693, 235);
        wave.lineTo(739, 264);
        wave.lineTo(693, 293);
        wave.close();
        canvas.drawPath(wave, brush);
        canvas.restore();
    }
}
