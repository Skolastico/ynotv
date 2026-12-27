package pt.ynotv.tv;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Six fixed weeks keep remote navigation predictable, including leap years. */
final class MonthDialog {
    interface Selection { void pick(LocalDate date); }
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.ENGLISH);
    private static final String[] HEADINGS = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
    private final Dialog dialog;
    private final LocalDate chosen, today = LocalDate.now();
    private final Selection action;
    private final Button[] cells = new Button[42];
    private YearMonth month;

    MonthDialog(Activity activity, LocalDate chosen, Selection action) {
        this.chosen = chosen;
        this.month = YearMonth.from(chosen);
        this.action = action;
        dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setContentView(R.layout.month);
        dialog.setTitle(R.string.day_picker);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setLayout(Math.round(500 * activity.getResources().getDisplayMetrics().density),
                    ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        LinearLayout grid = dialog.findViewById(R.id.month_grid);
        for (int row = 0; row <= 6; row++) {
            LinearLayout week = new LinearLayout(activity);
            week.setBaselineAligned(false);
            grid.addView(week, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            for (int col = 0; col < 7; col++) {
                if (row == 0) {
                    TextView heading = new TextView(activity);
                    heading.setText(HEADINGS[col]);
                    heading.setTextSize(13);
                    heading.setTextColor(0xffadbed7);
                    heading.setGravity(Gravity.CENTER);
                    week.addView(heading, new LinearLayout.LayoutParams(0,
                            Math.round(26 * activity.getResources().getDisplayMetrics().density), 1));
                } else {
                    Button cell = (Button) activity.getLayoutInflater().inflate(R.layout.day, week, false);
                    cells[(row - 1) * 7 + col] = cell;
                    week.addView(cell);
                }
            }
        }
        dialog.findViewById(R.id.prev_month).setOnClickListener(v -> showMonth(month.minusMonths(1)));
        dialog.findViewById(R.id.next_month).setOnClickListener(v -> showMonth(month.plusMonths(1)));
        dialog.findViewById(R.id.yesterday).setOnClickListener(v -> pick(today.minusDays(1)));
        dialog.findViewById(R.id.pick_today).setOnClickListener(v -> pick(today));
        dialog.findViewById(R.id.tomorrow).setOnClickListener(v -> pick(today.plusDays(1)));
    }

    private void pick(LocalDate date) {
        dialog.dismiss();
        action.pick(date);
    }

    Dialog show() {
        showMonth(month);
        dialog.show();
        for (View cell : cells) if (cell.isSelected()) cell.requestFocus();
        return dialog;
    }

    private void showMonth(YearMonth next) {
        if (next.getYear() < 1900 || next.getYear() > 2100) return;
        month = next;
        TextView title = dialog.findViewById(R.id.month_title);
        title.setText(month.format(MONTH));
        LocalDate first = month.atDay(1);
        LocalDate monday = first.minusDays(first.getDayOfWeek().getValue() - 1);
        for (int i = 0; i < cells.length; i++) {
            LocalDate date = monday.plusDays(i);
            Button cell = cells[i];
            cell.setText(String.format(Locale.ENGLISH, "%d", date.getDayOfMonth()));
            cell.setContentDescription(date.format(DATE));
            cell.setSelected(chosen.equals(date));
            cell.setActivated(today.equals(date));
            cell.setAlpha(month.equals(YearMonth.from(date)) ? 1f : .52f);
            cell.setOnClickListener(v -> pick(date));
        }
    }
}
