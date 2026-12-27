package pt.ynotv.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.graphics.Color;
import android.os.Build;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Form drafts are kept only in the open dialog, never in the Android saved state. */
final class SourceDialogs {
    interface Actions {
        void importSource(SourceSpec source);
        void removeList();
        void demo();
        void searchFor(String text);
        default void desktopAccounts() {}
    }

    private enum Form { M3U, XTREAM, STALKER, GUIDE }

    private final Activity host;
    private final Actions actions;

    SourceDialogs(Activity host, Actions actions) {
        this.host = host;
        this.actions = actions;
    }

    void options(SourceSpec saved) {
        if (saved == null) {
            choose(null);
            return;
        }
        int[] commands = saved.isPortal()
                ? new int[]{R.string.refresh_source, R.string.edit_portal, R.string.edit_guide,
                    R.string.replace_source, R.string.test_video, R.string.remove_source, R.string.desktop_accounts}
                : new int[]{R.string.refresh_source, R.string.edit_guide, R.string.replace_source,
                    R.string.test_video, R.string.remove_source, R.string.desktop_accounts};
        String[] labels = new String[commands.length];
        for (int i = 0; i < commands.length; i++) labels[i] = host.getString(commands[i]);
        new AlertDialog.Builder(host).setTitle(saved.isPortal() ? R.string.stalker : R.string.my_list)
            .setItems(labels, (dialog, index) -> {
                int command = commands[index];
                if (command == R.string.refresh_source) actions.importSource(saved);
                else if (command == R.string.desktop_accounts) actions.desktopAccounts();
                else if (command == R.string.edit_portal) form(Form.STALKER, saved, saved);
                else if (command == R.string.edit_guide) form(Form.GUIDE, saved, saved);
                else if (command == R.string.replace_source) choose(saved);
                else if (command == R.string.test_video) actions.demo();
                else if (command == R.string.remove_source) {
                    new AlertDialog.Builder(host).setTitle(R.string.remove_title).setMessage(R.string.remove_warning)
                            .setNegativeButton(R.string.cancel, null)
                            .setPositiveButton(R.string.remove, (d, i) -> actions.removeList()).show();
                }
            }).show();
    }

    private void choose(SourceSpec previous) {
        new AlertDialog.Builder(host).setTitle(R.string.add_list)
            .setItems(new String[]{host.getString(R.string.m3u), host.getString(R.string.xtream),
                    host.getString(R.string.stalker_option), host.getString(R.string.desktop_accounts)},
                    (d, i) -> {
                        if (i == 3) actions.desktopAccounts();
                        else form(Form.values()[i], previous, null);
                    }).show();
    }

    void failure(SourceSpec previous, SourceSpec draft, int message) {
        String explanation = host.getString(message);
        if (previous != null) explanation += "\n\n" + host.getString(R.string.kept_previous);
        new AlertDialog.Builder(host).setTitle(R.string.import_problem).setMessage(explanation)
                .setNegativeButton(R.string.close, null)
                .setPositiveButton(R.string.fix_source, (d, i) ->
                        form(draft.isPortal() ? Form.STALKER : Form.M3U, previous, draft)).show();
    }

    private int dp(int value) { return Math.round(host.getResources().getDisplayMetrics().density * value); }

    private LinearLayout fields() {
        LinearLayout form = new LinearLayout(host);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(23), dp(6), dp(23), dp(2));
        if (Build.VERSION.SDK_INT >= 26) form.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        return form;
    }

    private EditText field(LinearLayout form, int hint, boolean secret) {
        EditText input = new EditText(host);
        input.setSingleLine();
        input.setHint(hint);
        input.setTextSize(17);
        input.setContentDescription(host.getString(hint));
        input.setSaveEnabled(false);
        input.setFilters(new InputFilter[] { new InputFilter.LengthFilter(4096) });
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS |
                (secret ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_VARIATION_NORMAL));
        input.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        form.addView(input, LinearLayout.LayoutParams.MATCH_PARENT, dp(49));
        return input;
    }

    private AlertDialog popup(int title, LinearLayout form, int action) {
        ScrollView scroll = new ScrollView(host);
        scroll.addView(form);
        AlertDialog dialog = new AlertDialog.Builder(host).setTitle(title).setView(scroll)
                .setPositiveButton(action, null).setNegativeButton(R.string.cancel, null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        form.getChildAt(0).requestFocus();
        return dialog;
    }

    private static String value(EditText input) { return input.getText().toString().trim(); }

    private void form(Form type, SourceSpec previous, SourceSpec draft) {
        boolean editGuide = type == Form.GUIDE;
        boolean xtream = type == Form.XTREAM;
        boolean stalker = type == Form.STALKER;
        LinearLayout form = fields();
        int addressHint = stalker ? R.string.portal_address : xtream ? R.string.server_hint : R.string.list_address;
        EditText url = editGuide ? null : field(form, addressHint, draft != null && !stalker);
        if (url != null && draft != null) url.setText(draft.url);
        EditText user = xtream ? field(form, R.string.user_hint, false) : null;
        EditText password = xtream ? field(form, R.string.pass_hint, true) : null;
        EditText mac = stalker ? field(form, R.string.mac_hint, false) : null;
        if (mac != null) {
            mac.setFilters(new InputFilter[]{new InputFilter.LengthFilter(24), new InputFilter.AllCaps()});
            if (draft != null) mac.setText(draft.mac);
            mac.setOnFocusChangeListener((view, focus) -> {
                if (!focus) {
                    try { mac.setText(SourceSpec.normalizedMac(value(mac))); }
                    catch (IllegalArgumentException ignored) { /* Validate on submit. */ }
                }
            });
        }
        EditText xml = xtream ? null : field(form, R.string.guide_hint, draft != null && !draft.epg.isEmpty());
        if (xml != null && draft != null) xml.setText(draft.epg);
        TextView tip = new TextView(host);
        tip.setTextColor(Color.rgb(185, 206, 225));
        tip.setTextSize(14);
        tip.setText(editGuide ? (previous.isPortal() ? R.string.portal_guide_tip : R.string.guide_tip)
                : stalker ? R.string.portal_hint : R.string.secure_tip);
        form.addView(tip);
        AlertDialog dialog = popup(editGuide ? R.string.source_guide : stalker ? R.string.stalker
                : xtream ? R.string.xtream : R.string.m3u, form, editGuide ? R.string.save
                : stalker ? R.string.connect : R.string.import_action);
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(v -> {
            String address = editGuide ? previous.url : value(url);
            SourceSpec source;
            if (stalker) {
                try { SourceSpec.normalizedMac(value(mac)); }
                catch (IllegalArgumentException invalid) {
                    tip.setTextColor(Color.rgb(255, 195, 153));
                    tip.setText(R.string.mac_error);
                    mac.requestFocus();
                    return;
                }
            }
            try {
                if (editGuide) source = previous.withGuide(value(xml));
                else if (stalker) source = SourceSpec.portal(address, value(mac), value(xml));
                else if (xtream) {
                    String pass = password.getText().toString();
                    source = SourceSpec.playlist(Catalogue.xtream(address, value(user), pass, false),
                            Catalogue.xtream(address, value(user), pass, true));
                } else source = SourceSpec.playlist(address, value(xml));
            } catch (IllegalArgumentException invalid) {
                tip.setTextColor(Color.rgb(255, 195, 153));
                tip.setText(xtream ? R.string.xtream_error : stalker ? R.string.portal_invalid : R.string.url_error);
                return;
            }
            if (previous != null && !previous.sameConnection(source)) {
                new AlertDialog.Builder(host).setTitle(R.string.replace_title).setMessage(R.string.replace_note)
                        .setNegativeButton(R.string.cancel, null)
                        .setPositiveButton(R.string.replace_source, (d, i) -> {
                            dialog.dismiss();
                            actions.importSource(source);
                        }).show();
            } else {
                dialog.dismiss();
                actions.importSource(source);
            }
        });
        EditText last = xtream ? password : xml;
        last.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        last.setOnEditorActionListener((v, action, event) ->
                action == EditorInfo.IME_ACTION_DONE && dialog.getButton(DialogInterface.BUTTON_POSITIVE).performClick());
    }

    void search(String current) {
        LinearLayout form = fields();
        EditText text = field(form, R.string.search_hint, false);
        text.setFilters(new InputFilter[]{new InputFilter.LengthFilter(96)});
        text.setText(current);
        text.setSelectAllOnFocus(true);
        AlertDialog dialog = popup(R.string.search_title, form, R.string.search);
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(v -> {
            dialog.dismiss();
            actions.searchFor(value(text));
        });
        text.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        text.setOnEditorActionListener((v, action, event) ->
                action == EditorInfo.IME_ACTION_SEARCH && dialog.getButton(DialogInterface.BUTTON_POSITIVE).performClick());
    }
}
