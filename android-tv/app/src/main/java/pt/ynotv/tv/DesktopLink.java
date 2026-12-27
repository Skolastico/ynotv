package pt.ynotv.tv;

import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import android.widget.Toast;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground only. The receiver can write the inbox but cannot start playback. */
final class DesktopLink {
    private final MainActivity host;
    private final DesktopAccounts inbox;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile ServerSocket listener;
    private volatile Socket client;
    private volatile boolean visible;
    private boolean loaded;
    private AlertDialog menu, invitation;
    private final Runnable reconnect = this::connectWhenOnline;

    DesktopLink(MainActivity host, LibraryStore store) {
        this.host = host;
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
        // A TV can resume before Wi-Fi. Retry only while paired and offline.
        if (!visible) return;
        run(() -> {
            if (inbox.paired() && listen() == null) post(() -> ui.postDelayed(reconnect, 15_000));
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
        ServerSocket server = listener;
        listener = null;
        Socket connection = client;
        try { if (server != null) server.close(); } catch (IOException ignored) {}
        try { if (connection != null) connection.close(); } catch (IOException ignored) {}
    }

    private String listen() {
        try {
            InetAddress local = null;
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!network.isUp() || network.isLoopback()) continue;
                for (InetAddress ip : Collections.list(network.getInetAddresses())) {
                    if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) {
                        local = ip;
                        break;
                    }
                }
                if (local != null) break;
            }
            if (local == null || !visible) {
                closeSockets();
                return null;
            }
            ServerSocket current = listener;
            if (current != null && !current.isClosed() && local.equals(current.getInetAddress()))
                return local.getHostAddress();
            closeSockets();
            ServerSocket server = new ServerSocket();
            listener = server;
            if (!visible) { closeSockets(); return null; }
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(local, 49827), 4);
            Thread receiver = new Thread(() -> receive(server), "TV accounts");
            receiver.setDaemon(true);
            receiver.start();
            return local.getHostAddress();
        } catch (IOException | RuntimeException e) {
            closeSockets();
            return null;
        }
    }

    private void receive(ServerSocket server) {
        while (visible && !server.isClosed()) {
            try (Socket socket = server.accept()) {
                client = socket;
                if (!visible || server.isClosed() || !socket.getInetAddress().isSiteLocalAddress()) continue;
                socket.setSoTimeout(3500);
                String op = inbox.exchange(new DataInputStream(socket.getInputStream()),
                        new DataOutputStream(socket.getOutputStream()));
                if (op.equals("pair") || op.equals("send")) post(() -> {
                    if (op.equals("pair") && invitation != null) invitation.dismiss();
                    // Never steal focus from playback, imports or an account confirmation.
                    if (op.equals("pair") || (menu != null && menu.isShowing())) {
                        if (menu != null) menu.dismiss();
                        show();
                    } else if (!host.watching()) toast(R.string.pc_received);
                });
            } catch (Exception ignored) {
                // Invalid, expired and incomplete frames must never expose connection data.
                if (!server.isBound() || server.isClosed()) return;
            } finally { client = null; }
        }
    }

    void show() {
        run(() -> {
            boolean paired = inbox.paired();
            List<DesktopAccounts.Entry> accounts = inbox.accounts();
            String ip = paired ? listen() : null;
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
                String title = host.getString(R.string.desktop_accounts);
                if (paired) title += "\n" + (ip != null ? ip : host.getString(R.string.pc_offline));
                menu = new AlertDialog.Builder(host).setTitle(title)
                        .setItems(items, (d, index) -> {
                            if (index < count) choose(accounts.get(index));
                            else if (local && index == count) host.returnToLocal();
                            else if (paired) forget();
                            else pair();
                        }).setNegativeButton(R.string.close, null).show();
            });
        });
    }

    private void pair() {
        run(() -> {
            String ip = listen();
            if (ip == null) { post(() -> toast(R.string.pc_offline)); return; }
            String code = inbox.invite();
            post(() -> {
                AlertDialog dialog = new AlertDialog.Builder(host).setTitle(R.string.pc_pair)
                        .setMessage(host.getString(R.string.pc_code, ip, code))
                        .setNegativeButton(R.string.cancel, null).create();
                dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                invitation = dialog;
                Runnable expire = dialog::dismiss;
                dialog.setOnDismissListener(d -> {
                    ui.removeCallbacks(expire);
                    invitation = null;
                    if (!worker.isShutdown()) worker.execute(() -> {
                        inbox.cancel();
                        if (!inbox.paired()) closeSockets();
                    });
                });
                dialog.show();
                ui.postDelayed(expire, 300_000);
            });
        });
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
