package pt.ynotv.tv;

import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground only. The receiver can write the inbox but cannot start playback. */
final class DesktopLink {
    private final MainActivity host;
    private final DesktopAccounts inbox;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final DeviceDiscovery discovery;
    private volatile Pairing pending;
    private volatile long nextRequest;
    private volatile ServerSocket listener;
    private volatile Socket client;
    private volatile boolean visible;
    private boolean loaded;
    private AlertDialog menu, invitation;
    private final Runnable reconnect = this::connectWhenOnline;

    DesktopLink(MainActivity host, LibraryStore store) {
        this.host = host;
        discovery = new DeviceDiscovery(host);
        inbox = new DesktopAccounts(host, store.keySource());
    }

    private interface Task { void run() throws Exception; }

    private void run(Task task) {
        worker.execute(() -> {
            try {
                if (!loaded) {
                    inbox.load();
                    loaded = true;
                }
                if (visible) task.run();
            } catch (Exception e) {
                post(() -> toast(R.string.pc_error));
            }
        });
    }

    private void post(Runnable action) {
        ui.post(() -> {
            if (visible && !host.isFinishing() && !host.isDestroyed()) action.run();
        });
    }

    private void toast(int message) {
        Toast.makeText(host, message, Toast.LENGTH_SHORT).show();
    }

    void start() {
        visible = true;
        connectWhenOnline();
    }

    private void connectWhenOnline() {
        if (!visible) return;
        run(() -> {
            // Wi-Fi may resume after the activity or change during playback.
            String address = listen();
            post(() -> {
                ui.removeCallbacks(reconnect);
                ui.postDelayed(reconnect, address == null ? 10_000 : 30_000);
            });
        });
    }

    void stop() {
        visible = false;
        closeSockets();
        ui.removeCallbacksAndMessages(null);
        if (invitation != null) invitation.dismiss();
        if (menu != null) menu.dismiss();
        worker.execute(inbox::cancel);
    }

    void destroy() { worker.shutdown(); }

    private void closeSockets() {
        discovery.stop();
        Pairing attempt = pending;
        if (attempt != null) attempt.cancel();
        ServerSocket server = listener;
        listener = null;
        Socket connection = client;
        try { if (server != null) server.close(); } catch (IOException ignored) {}
        try { if (connection != null) connection.close(); } catch (IOException ignored) {}
    }

    private void advertise(ServerSocket server) {
        discovery.publish(server.getInetAddress().getHostAddress(), inbox);
        if (!visible || server != listener) discovery.stop();
    }

    private String listen() {
        try {
            InetAddress local = discovery.address();
            if (local == null || !visible) {
                closeSockets();
                return null;
            }
            ServerSocket current = listener;
            if (current != null && !current.isClosed() && local.equals(current.getInetAddress())) {
                advertise(current);
                return local.getHostAddress();
            }
            closeSockets();
            ServerSocket server = new ServerSocket();
            listener = server;
            if (!visible) { closeSockets(); return null; }
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(local, DeviceDiscovery.PORT), 4);
            Thread receiver = new Thread(() -> receive(server), "TV accounts");
            receiver.setDaemon(true);
            receiver.start();
            advertise(server);
            return local.getHostAddress();
        } catch (IOException | RuntimeException e) {
            closeSockets();
            return null;
        }
    }

    private void receive(ServerSocket server) {
        while (visible && !server.isClosed()) {
            Socket active = null;
            try (Socket socket = server.accept()) {
                active = socket;
                client = socket;
                if (!visible || server.isClosed() || !socket.getInetAddress().isSiteLocalAddress()) continue;
                if (!inbox.paired()) {
                    if (android.os.SystemClock.elapsedRealtime() >= nextRequest) compare(socket);
                    continue;
                }
                socket.setSoTimeout(3500);
                String op = inbox.exchange(new DataInputStream(socket.getInputStream()),
                        new DataOutputStream(socket.getOutputStream()));
                if (op.equals("send")) post(() -> {
                    if (menu != null && menu.isShowing()) {
                        menu.dismiss();
                        show();
                    } else if (!host.watching()) toast(R.string.pc_received);
                });
            } catch (Exception ignored) {
                // Invalid, expired and incomplete frames must never expose connection data.
                if (!server.isBound() || server.isClosed()) return;
            } finally { if (client == active) client = null; }
        }
    }

    void show() {
        run(() -> {
            boolean paired = inbox.paired();
            List<DesktopAccounts.Entry> accounts = inbox.accounts();
            String ip = listen();
            post(() -> {
                int count = accounts.size();
                boolean local = !host.activeSlot().isEmpty();
                String[] items = new String[count + (local ? 2 : 1)];
                for (int i = 0; i < count; i++) {
                    DesktopAccounts.Entry entry = accounts.get(i);
                    items[i] = entry.slot.equals(host.activeSlot())
                            ? host.getString(R.string.pc_active, entry.label) : entry.label;
                }
                if (local) items[count] = host.getString(R.string.pc_local);
                items[items.length - 1] = host.getString(paired ? R.string.pc_forget : R.string.pc_pair);
                menu = new AlertDialog.Builder(host).setCustomTitle(identity(host, ip, null))
                        .setItems(items, (d, index) -> {
                            if (index < count) choose(accounts.get(index));
                            else if (local && index == count) host.returnToLocal();
                            else if (paired) forget();
                            else new AlertDialog.Builder(host).setTitle(R.string.pc_pair)
                                    .setMessage(ip == null ? R.string.pc_offline : R.string.pc_ready)
                                    .setPositiveButton(R.string.close, null).show();
                        }).setNegativeButton(R.string.close, null).show();
            });
        });
    }

    static View identity(MainActivity host, String ip, String code) {
        ScrollView scroll = code == null ? null : new ScrollView(host);
        View panel = host.getLayoutInflater().inflate(R.layout.pc_identity,
                scroll != null ? scroll : host.findViewById(android.R.id.content), false);
        TextView address = panel.findViewById(R.id.pc_ip);
        if (ip == null) {
            panel.findViewById(R.id.pc_ip_label).setVisibility(View.GONE);
            address.setVisibility(View.GONE);
            TextView help = panel.findViewById(R.id.pc_help);
            help.setText(R.string.pc_offline);
            help.setVisibility(View.VISIBLE);
            return panel;
        }
        address.setText(ip);
        if (code == null) return panel;
        ((TextView) panel.findViewById(R.id.pc_title)).setText(R.string.pc_pair);
        panel.findViewById(R.id.pc_help).setVisibility(View.VISIBLE);
        panel.findViewById(R.id.pc_code_label).setVisibility(View.VISIBLE);
        TextView invitation = panel.findViewById(R.id.pc_invitation);
        invitation.setText(code);
        invitation.setVisibility(View.VISIBLE);
        scroll.addView(panel);
        return scroll;
    }

    private void compare(Socket socket) throws Exception {
        Pairing attempt = new Pairing(socket);
        pending = attempt;
        final AlertDialog[] shown = new AlertDialog[1]; // Only accessed on the UI thread.
        try {
            String result = attempt.exchange(inbox, digits -> {
                nextRequest = android.os.SystemClock.elapsedRealtime() + 5000;
                post(() -> {
                    if (pending != attempt) return;
                    if (android.os.Build.VERSION.SDK_INT >= 24 && host.isInPictureInPictureMode()) {
                        attempt.cancel();
                        return;
                    }
                    if (menu != null) menu.dismiss();
                    String ip = socket.getLocalAddress().getHostAddress();
                    invitation = shown[0] = confirmation(host, ip, digits, attempt);
                    Runnable expire = shown[0]::dismiss;
                    invitation.setOnDismissListener(d -> {
                        ui.removeCallbacks(expire);
                        if (invitation == shown[0]) invitation = null;
                        if (pending == attempt) attempt.cancel();
                    });
                    ui.postDelayed(expire, 60_000);
                });
            });
            if ("pair".equals(result)) post(() -> {
                connectWhenOnline();
                toast(R.string.pc_success);
            });
        } finally {
            if (pending == attempt) pending = null;
            post(() -> { if (shown[0] != null) shown[0].dismiss(); });
        }
    }

    static AlertDialog confirmation(MainActivity host, String ip, String digits, Pairing attempt) {
        View panel = identity(host, ip, digits);
        AlertDialog dialog = new AlertDialog.Builder(host).setView(panel)
                .setNegativeButton(R.string.pc_decline, (d, i) -> attempt.cancel())
                .setPositiveButton(R.string.pc_confirm, null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.setOnCancelListener(d -> attempt.cancel());
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            v.setEnabled(false);
            ((TextView) panel.findViewById(R.id.pc_help)).setText(R.string.pc_waiting);
            attempt.approve();
        });
        return dialog;
    }

    private void forget() {
        new AlertDialog.Builder(host).setTitle(R.string.pc_forget).setMessage(R.string.pc_forget_note)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.pc_forget, (d, i) -> run(() -> {
                    inbox.disconnect();
                    closeSockets();
                    post(this::show);
                })).show();
    }

    private void choose(DesktopAccounts.Entry entry) {
        AlertDialog.Builder dialog = new AlertDialog.Builder(host).setTitle(entry.label)
                .setMessage(R.string.pc_choose)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.pc_use, (d, i) -> host.importAccount(entry.source, entry.slot));
        dialog.setNeutralButton(R.string.remove, (d, i) -> new AlertDialog.Builder(host)
                .setTitle(R.string.remove_title).setMessage(R.string.pc_remove)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.remove, (a, b) -> run(() -> {
                    inbox.remove(entry.slot);
                    post(() -> host.removeAccount(entry.slot));
                })).show());
        dialog.show();
    }
}
