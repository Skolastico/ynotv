package pt.ynotv.tv;

import android.content.Context;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.Mac;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** One authorized desktop. Accounts are staged here, never opened by the network thread. */
final class DesktopAccounts {
    private static final int MAX_BYTES = 131072;
    private static final byte[] CONTEXT = "ynoTV/accounts/v1".getBytes(StandardCharsets.US_ASCII);
    private static final SecureRandom RANDOM = new SecureRandom();
    private final File file;
    private final LibraryStore.KeySource keys;
    private byte[] token, invitation;
    private long expires;
    private JSONObject saved = new JSONObject();

    static final class Entry {
        final String slot, label;
        final SourceSpec source;

        Entry(String id, JSONObject item) throws Exception {
            slot = item.getString("slot");
            String kind = item.getString("kind");
            String name = item.optString("name", "").replaceAll("[\\p{Cntrl}\\p{Cf}]", "").trim();
            if (id.isEmpty() || id.length() > 200 || name.length() > 256) throw new IllegalArgumentException();
            String url = item.getString("url");
            String guide = item.optString("guide", "");
            String type;
            switch (kind) {
                case "xtream":
                    String user = item.getString("username");
                    String pass = item.getString("password");
                    source = SourceSpec.playlist(Catalogue.xtream(url, user, pass, false),
                            guide.isEmpty() ? Catalogue.xtream(url, user, pass, true) : guide);
                    type = "Xtream";
                    break;
                case "stalker":
                    source = SourceSpec.portal(url, item.getString("mac"), guide);
                    type = "Stalker";
                    break;
                case "m3u":
                    source = SourceSpec.playlist(url, guide);
                    type = "M3U";
                    break;
                default: throw new IllegalArgumentException();
            }
            label = name.isEmpty() ? type : name + " · " + type;
        }
    }

    DesktopAccounts(Context context, LibraryStore.KeySource keys) {
        this.keys = keys;
        file = new File(context.getNoBackupFilesDir(), "desktop-accounts.bin");
    }

    synchronized void load() throws Exception {
        if (!file.exists()) return;
        byte[] iv = new byte[12];
        byte[] data;
        try (DataInputStream in = new DataInputStream(new FileInputStream(file))) {
            in.readFully(iv);
            int size = in.readInt();
            if (size < 16 || size > 4 * MAX_BYTES + 16) throw new IOException();
            data = new byte[size];
            in.readFully(data);
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, keys.get(false), new GCMParameterSpec(128, iv));
        cipher.updateAAD(CONTEXT);
        JSONObject root = new JSONObject(new String(cipher.doFinal(data), StandardCharsets.UTF_8));
        token = root.has("token") ? Base64.decode(root.getString("token"), Base64.NO_WRAP) : null;
        saved = root.getJSONObject("accounts");
    }

    private void save(byte[] nextToken, JSONObject next) throws Exception {
        JSONObject root = new JSONObject().put("accounts", next);
        if (nextToken != null) root.put("token", Base64.encodeToString(nextToken, Base64.NO_WRAP));
        byte[] data = root.toString().getBytes(StandardCharsets.UTF_8);
        if (data.length > 4 * MAX_BYTES) throw new IOException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, keys.get(true));
        cipher.updateAAD(CONTEXT);
        byte[] encrypted = cipher.doFinal(data);
        // AtomicFile.finishWrite can silently log a failed rename. Do not send an
        // acknowledgement unless replacement in the same directory succeeded.
        File temp = File.createTempFile("desktop-", ".tmp", file.getParentFile());
        try {
            try (FileOutputStream stream = new FileOutputStream(temp)) {
                DataOutputStream out = new DataOutputStream(stream);
                out.write(cipher.getIV());
                out.writeInt(encrypted.length);
                out.write(encrypted);
                out.flush();
                stream.getFD().sync();
            }
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } else if (!temp.renameTo(file)) throw new IOException();
        } finally {
            if (temp.exists()) temp.delete();
        }
        token = nextToken;
        saved = next;
    }

    synchronized boolean paired() { return token != null; }

    // Only the live comparison can authorize the next encrypted pair frame.
    synchronized void authorize(byte[] key) {
        if (paired() || key.length != 16) throw new IllegalStateException();
        invitation = key;
        expires = android.os.SystemClock.elapsedRealtime() + 5000;
    }

    synchronized String discoveryTag() throws java.security.GeneralSecurityException {
        if (!paired()) return "";
        byte[] tag = new byte[48];
        RANDOM.nextBytes(tag);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(token, "HmacSHA256"));
        mac.update("ynoTV discovery v2".getBytes(StandardCharsets.US_ASCII));
        mac.update(tag, 0, 16);
        System.arraycopy(mac.doFinal(), 0, tag, 16, 32);
        return Base64.encodeToString(tag, Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
    }

    synchronized void cancel() { invitation = null; }
    synchronized void disconnect() throws Exception { cancel(); save(null, saved); }

    synchronized List<Entry> accounts() throws Exception {
        ArrayList<Entry> entries = new ArrayList<>();
        JSONArray ids = saved.names();
        if (ids != null) for (int i = 0; i < ids.length(); i++) {
            String id = ids.getString(i);
            entries.add(new Entry(id, saved.getJSONObject(id)));
        }
        return entries;
    }

    synchronized void remove(String slot) throws Exception {
        JSONObject next = new JSONObject(saved.toString());
        JSONArray ids = next.names();
        if (ids != null) for (int i = 0; i < ids.length(); i++) {
            String id = ids.getString(i);
            if (next.getJSONObject(id).getString("slot").equals(slot)) next.remove(id);
        }
        save(token, next);
    }

    private synchronized byte[] authorized() {
        if (paired()) return token;
        if (android.os.SystemClock.elapsedRealtime() >= expires) cancel();
        return invitation;
    }

    private synchronized String accept(byte[] key, JSONObject request) {
        if (key != authorized()) return "invalid";
        try {
            String op = request.getString("op");
            if (!paired()) {
                if (!op.equals("pair")) return "invalid";
                JSONArray raw = request.getJSONArray("key");
                if (raw.length() != 16) return "invalid";
                byte[] next = new byte[16];
                for (int i = 0; i < 16; i++) {
                    int value = raw.getInt(i);
                    if (value < 0 || value > 255) return "invalid";
                    next[i] = (byte) value;
                }
                save(next, saved);
                cancel();
            } else if (op.equals("send")) {
                JSONArray list = request.getJSONArray("sources");
                if (list.length() == 0 || list.length() > 64) return "full";
                JSONObject next = new JSONObject(saved.toString());
                for (int i = 0; i < list.length(); i++) {
                    JSONObject item = list.getJSONObject(i);
                    String id = item.getString("id");
                    JSONObject prior = saved.optJSONObject(id);
                    item.put("slot", prior == null ? UUID.randomUUID().toString() : prior.getString("slot"));
                    new Entry(id, item); // validate the whole batch before committing
                    next.put(id, item);
                }
                if (next.length() > 64) return "full";
                save(token, next);
            } else if (!op.equals("ping")) return "invalid";
            return "ok";
        } catch (IllegalArgumentException | org.json.JSONException e) {
            return "invalid";
        } catch (Exception e) {
            return "storage";
        }
    }

    // One fresh challenge per socket, independent IVs and direction-bound tags.
    String exchange(DataInputStream in, DataOutputStream out) throws Exception {
        byte[] key = authorized();
        if (key == null) throw new IOException();
        byte[] aad = new byte[21];
        RANDOM.nextBytes(aad);
        System.arraycopy(CONTEXT_VERSION, 0, aad, 0, 4);
        aad[20] = 0;
        out.write(aad, 0, 20);
        out.flush();
        int size = in.readInt();
        if (size < 29 || size > MAX_BYTES) throw new IOException();
        byte[] iv = new byte[12], data = new byte[size - 12];
        in.readFully(iv);
        in.readFully(data);
        SecretKeySpec secret = new SecretKeySpec(key, "AES");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, iv));
        cipher.updateAAD(aad);
        JSONObject request = new JSONObject(new String(cipher.doFinal(data), StandardCharsets.UTF_8));
        String answer = accept(key, request);
        aad[20] = 1;
        cipher.init(Cipher.ENCRYPT_MODE, secret);
        cipher.updateAAD(aad);
        byte[] response = cipher.doFinal(answer.getBytes(StandardCharsets.UTF_8));
        out.writeInt(12 + response.length);
        out.write(cipher.getIV());
        out.write(response);
        out.flush();
        return answer.equals("ok") ? request.getString("op") : "";
    }

    private static final byte[] CONTEXT_VERSION = {'Y','T','V','1'};
}
