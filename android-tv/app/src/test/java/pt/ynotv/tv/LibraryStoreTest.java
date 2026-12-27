package pt.ynotv.tv;

import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;

/** JVM checks for the same codec used by AtomicFile, with a temporary in-memory key. */
public class LibraryStoreTest {
    private static final String SOURCE = "https://tv.example/list?token=sample-secret";
    private static final String GUIDE = "https://tv.example/guide.xml.gz";
    private static final Channel FIRST = new Channel("Televisão 🎬", "https://tv.example/1",
            "Notícias", "https://tv.example/1.png", "one", "Agent/1.0", "https://app.example/");
    private SecretKey key;

    @Before public void setup() throws GeneralSecurityException {
        key = KeyGenerator.getInstance("AES").generateKey();
    }

    private byte[] encode(String epg, List<Channel> channels) throws Exception {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        LibraryStore.write(new DataOutputStream(buffer), key, SourceSpec.playlist(SOURCE, epg), channels);
        return buffer.toByteArray();
    }

    private LibraryStore.Snapshot decode(byte[] saved) throws Exception {
        return LibraryStore.read(new DataInputStream(new ByteArrayInputStream(saved)), key);
    }

    @Test public void metadataAndSecretsSurviveRoundTrip() throws Exception {
        List<Channel> channels = Collections.singletonList(FIRST);
        byte[] saved = encode(GUIDE, channels);
        assertFalse(new String(saved, StandardCharsets.ISO_8859_1).contains("sample-secret"));
        assertFalse(Arrays.equals(saved, encode(GUIDE, channels)));
        LibraryStore.Snapshot snapshot = decode(saved);
        assertEquals(SOURCE, snapshot.connection.url);
        assertEquals(GUIDE, snapshot.connection.epg);
        assertEquals(0x594e5401, ByteBuffer.wrap(saved).getInt());
        assertEquals(1, snapshot.channels.size());
        Channel c = snapshot.channels.get(0);
        assertEquals(FIRST.name, c.name);
        assertEquals(FIRST.url, c.url);
        assertEquals(FIRST.group, c.group);
        assertEquals(FIRST.logo, c.logo);
        assertEquals(FIRST.tvgId, c.tvgId);
        assertEquals(FIRST.userAgent, c.userAgent);
        assertEquals(FIRST.referer, c.referer);
    }

    @Test public void remembersDirectManifestEvenWithoutFileExtension() throws Exception {
        List<Channel> direct = PlaylistParser.parse(new java.io.StringReader(
                "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\n0.ts"), SOURCE);
        Channel restored = decode(encode("", direct)).channels.get(0);
        assertEquals(SOURCE, restored.url);
        org.junit.Assert.assertTrue(restored.directHls);
    }

    @Test public void multipleBlocksKeepOrderAndRejectMissingTailOrMixedVersions() throws Exception {
        List<Channel> channels = new ArrayList<>();
        for (int i = 0; i < 10_000; i++) {
            channels.add(new Channel("Canal " + i, "https://example.test/" + i, "", "", "", "", ""));
        }
        byte[] saved = encode(null, channels);
        LibraryStore.Snapshot result = decode(saved);
        assertEquals("", result.connection.epg);
        assertEquals(channels.size(), result.channels.size());
        for (int i = 0; i < channels.size(); i++) assertEquals("Canal " + i, result.channels.get(i).name);
        // Header, encrypted length, IV, encrypted bytes (including tag).
        int nextBlock = 20 + 4 + 12 + ByteBuffer.wrap(saved).getInt(20);
        assertThrows(IOException.class, () -> decode(Arrays.copyOf(saved, nextBlock)));
        byte[] other = encode(null, channels);
        System.arraycopy(other, nextBlock, saved, nextBlock, saved.length - nextBlock);
        assertThrows(GeneralSecurityException.class, () -> decode(saved));
    }

    @Test public void rejectsInvalidSizesTruncationAndTrailingData() throws Exception {
        assertThrows(IOException.class, () -> encode("", Collections.emptyList()));
        assertThrows(IOException.class, () -> encode("", Collections.nCopies(50_001, FIRST)));
        assertThrows(IOException.class, () -> encode(GUIDE + "?q=" + new String(new char[131_073]).replace('\0', 'x'),
                Collections.singletonList(FIRST)));
        byte[] saved = encode("", Collections.singletonList(FIRST));
        assertThrows(IOException.class, () -> decode(Arrays.copyOf(saved, saved.length - 1)));
        assertThrows(IOException.class, () -> decode(Arrays.copyOf(saved, saved.length + 1)));
        ByteBuffer.wrap(saved).putInt(20, Integer.MAX_VALUE);
        assertThrows(IOException.class, () -> decode(saved));
    }

    @Test public void modifiedDataAndWrongKeyCannotBeRead() throws Exception {
        byte[] saved = encode("", Collections.singletonList(FIRST));
        saved[saved.length - 1] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> decode(saved));
        saved[saved.length - 1] ^= 1;
        key = KeyGenerator.getInstance("AES").generateKey();
        assertThrows(GeneralSecurityException.class, () -> decode(saved));
    }

    @Test public void portalSnapshotEncryptsAccountAndOriginalCommandWithoutPersistingSession() throws Exception {
        SourceSpec portal = SourceSpec.portal("https://provider.test/c/", "02:00:00:12:34:56", GUIDE);
        Channel channel = Channel.portal("17", "Test", "Sports", "", "station", "ffrt http://localhost/ch/17_", true);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        LibraryStore.write(new DataOutputStream(bytes), key, portal, Collections.singletonList(channel));
        String raw = new String(bytes.toByteArray(), StandardCharsets.ISO_8859_1);
        for (String value : new String[]{portal.url, portal.mac, GUIDE, channel.command}) assertFalse(raw.contains(value));
        assertEquals(0x594e5402, ByteBuffer.wrap(bytes.toByteArray()).getInt());
        LibraryStore.Snapshot loaded = decode(bytes.toByteArray());
        assertEquals(portal.url, loaded.connection.url);
        assertEquals(portal.mac, loaded.connection.mac);
        assertEquals(GUIDE, loaded.connection.epg);
        Channel restored = loaded.channels.get(0);
        assertEquals(channel.portalId, restored.portalId);
        assertEquals(channel.command, restored.command);
        assertEquals("", restored.url);
        assertEquals(channel.needsLink, restored.needsLink);
        Catalogue old = new Catalogue(loaded.channels);
        Channel renamed = Channel.portal("17", "New", "", "", "", "/new", false);
        assertEquals(old.key(restored), new Catalogue(Collections.singletonList(renamed)).key(renamed));
    }
}
