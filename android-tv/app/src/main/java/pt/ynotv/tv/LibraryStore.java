package pt.ynotv.tv;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.ProviderException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Call from the serial library worker. The playlist and its credentials stay together. */
public final class LibraryStore {
    private static final String ALIAS = "pt.ynotv.tv.library.v1";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    // Keep the 0.1.0 playlist format byte-for-byte compatible. Portal records add a
    // protected MAC and store a channel ID/command instead of a temporary stream link.
    private static final int PLAYLIST = 0x594e5401;
    private static final int PORTAL = 0x594e5402;
    private static final int MAX_CHANNELS = 50_000;
    private static final int MAX_FIELD = 128 * 1024;
    private static final int BLOCK_TARGET = 256 * 1024;
    private static final int MAX_BLOCK = 5 + 10 * (MAX_FIELD + 4);
    private static final int MAX_BYTES = 104 * 1024 * 1024;
    private static final int IV_BYTES = 12, TAG_BYTES = 16;
    private final AtomicFile file;
    private final KeySource keys;

    interface KeySource {
        SecretKey get(boolean create) throws GeneralSecurityException, IOException;
    }

    public LibraryStore(Context context) {
        this(context, LibraryStore::key);
    }

    LibraryStore(Context context, KeySource keys) {
        this(context, keys, "");
    }

    private LibraryStore(Context context, KeySource keys, String slot) {
        this.keys = keys;
        if (!slot.isEmpty() && !slot.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException();
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "library" + slot + ".bin"));
    }

    LibraryStore forSlot(Context context, String slot) { return new LibraryStore(context, keys, slot); }
    KeySource keySource() { return keys; }

    public static final class Snapshot {
        final SourceSpec connection;
        public final List<Channel> channels;

        private Snapshot(SourceSpec connection, List<Channel> channels) {
            this.connection = connection;
            this.channels = Collections.unmodifiableList(channels);
        }
    }

    public Snapshot load() throws IOException {
        try (FileInputStream input = file.openRead()) {
            return read(new DataInputStream(input), keys.get(false));
        } catch (FileNotFoundException e) {
            if (file.getBaseFile().exists()) throw e;
            return null;
        } catch (GeneralSecurityException | ProviderException e) {
            throw new IOException("Cannot open the protected source.", e);
        }
    }

    void save(SourceSpec connection, List<Channel> channels) throws IOException {
        FileOutputStream output = null;
        try {
            SecretKey key = keys.get(true);
            output = file.startWrite();
            write(new DataOutputStream(output), key, connection, channels);
            output.getFD().sync();
            file.finishWrite(output);
            output = null;
        } catch (GeneralSecurityException | ProviderException e) {
            throw new IOException("Cannot protect the source.", e);
        } finally {
            if (output != null) file.failWrite(output);
        }
    }

    public void clear() {
        file.delete();
    }

    private static synchronized SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        if (!create) throw new IOException("The source key is unavailable.");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    // Each block ends at a channel boundary. Its authenticated context includes the
    // file identifier and block index. The first block authenticates the total count.
    static void write(DataOutputStream out, SecretKey key, SourceSpec connection,
                      List<Channel> channels) throws IOException, GeneralSecurityException {
        int count = channels.size();
        if (count < 1 || count > MAX_CHANNELS) throw invalid();
        int magic = connection.isPortal() ? PORTAL : PLAYLIST;
        byte[] fileId = new byte[16];
        new SecureRandom().nextBytes(fileId);
        out.writeInt(magic);
        out.write(fileId);
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(BLOCK_TARGET);
        DataOutputStream plain = new DataOutputStream(buffer);
        plain.writeInt(count);
        put(plain, connection.url);
        put(plain, connection.epg);
        if (magic == PORTAL) put(plain, connection.mac);
        int index = 0, total = 0, written = 0;
        for (Channel channel : channels) {
            if (channel.isPortal() != connection.isPortal()) throw invalid();
            put(plain, channel.name);
            put(plain, channel.isPortal() ? channel.portalId : channel.url);
            put(plain, channel.group);
            put(plain, channel.logo);
            put(plain, channel.tvgId);
            if (channel.isPortal()) {
                put(plain, channel.command);
                plain.writeBoolean(channel.needsLink);
            } else {
                put(plain, channel.userAgent);
                put(plain, channel.referer);
                plain.writeBoolean(channel.directHls);
            }
            if (++written < count && buffer.size() < BLOCK_TARGET) continue;
            total += buffer.size();
            if (total > MAX_BYTES || buffer.size() > MAX_BLOCK) throw invalid();
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            cipher.updateAAD(context(magic, fileId, index++));
            byte[] encrypted = cipher.doFinal(buffer.toByteArray());
            byte[] iv = cipher.getIV();
            if (iv.length != IV_BYTES || encrypted.length != buffer.size() + TAG_BYTES) throw invalid();
            out.writeInt(encrypted.length);
            out.write(iv);
            out.write(encrypted);
            buffer.reset();
        }
        if (count != written) throw invalid();
        out.flush();
    }

    static Snapshot read(DataInputStream in, SecretKey key) throws IOException, GeneralSecurityException {
        int magic = in.readInt();
        if (magic != PLAYLIST && magic != PORTAL) throw invalid();
        byte[] fileId = new byte[16];
        in.readFully(fileId);
        List<Channel> channels = new ArrayList<>();
        SourceSpec connection = null;
        int count = 0, index = 0, total = 0;
        do {
            int length = in.readInt();
            if (length <= TAG_BYTES || length > MAX_BLOCK + TAG_BYTES) throw invalid();
            total += length - TAG_BYTES;
            if (total > MAX_BYTES) throw invalid();
            byte[] iv = new byte[IV_BYTES], encrypted = new byte[length];
            in.readFully(iv);
            in.readFully(encrypted);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(8 * TAG_BYTES, iv));
            cipher.updateAAD(context(magic, fileId, index));
            byte[] decoded = cipher.doFinal(encrypted);
            DataInputStream plain = new DataInputStream(new ByteArrayInputStream(decoded));
            if (index++ == 0) {
                count = plain.readInt();
                if (count < 1 || count > MAX_CHANNELS) throw invalid();
                String source = get(plain);
                String epg = get(plain);
                try {
                    connection = magic == PORTAL ? SourceSpec.portal(source, get(plain), epg)
                            : SourceSpec.playlist(source, epg);
                } catch (IllegalArgumentException e) {
                    throw invalid();
                }
            }
            do {
                if (channels.size() >= count) throw invalid();
                String name = get(plain);
                String id = get(plain);
                if (magic == PORTAL) {
                    channels.add(Channel.portal(id, name, get(plain), get(plain), get(plain),
                            get(plain), plain.readBoolean()));
                } else {
                    channels.add(new Channel(name, id, get(plain), get(plain),
                            get(plain), get(plain), get(plain), plain.readBoolean()));
                }
            } while (plain.available() > 0);
        } while (channels.size() < count);
        if (in.read() != -1) throw invalid();
        return new Snapshot(connection, channels);
    }

    private static byte[] context(int magic, byte[] id, int index) {
        return ByteBuffer.allocate(8 + id.length).putInt(magic).put(id).putInt(index).array();
    }

    private static void put(DataOutputStream out, String text) throws IOException {
        if (text.length() > MAX_FIELD) throw invalid();
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_FIELD) throw invalid();
        out.writeInt(bytes.length);
        out.write(bytes);
    }

    private static String get(DataInputStream in) throws IOException {
        int size = in.readInt();
        if (size < 0 || size > MAX_FIELD || size > in.available()) throw invalid();
        if (size == 0) return "";
        byte[] bytes = new byte[size];
        in.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static IOException invalid() {
        return new IOException("Invalid or oversized saved source.");
    }
}
