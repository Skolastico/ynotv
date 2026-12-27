package pt.ynotv.tv;

import com.google.gson.JsonObject;

import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.Rule;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;

import static org.junit.Assert.*;

public class TvUpdatesTest {
    @Rule public TemporaryFolder cache = new TemporaryFolder();

    private static JsonObject feed() {
        JsonObject root = new JsonObject();
        root.addProperty("version", "2.6.0");
        JsonObject tv = new JsonObject();
        tv.addProperty("versionCode", 7);
        tv.addProperty("sha256", "a".repeat(64));
        tv.addProperty("url", "https://github.com/Skolastico/ynotv/releases/download/v2.6.0/ynoTV-2.6.0-android-tv.apk");
        root.add("android", tv);
        return root;
    }

    @Test public void newerVersionsFromTheForkOnly() throws Exception {
        JsonObject data = feed();
        assertEquals(7, TvUpdates.parse(data, 6).code);
        assertNull(TvUpdates.parse(data, 7));
        assertNull(TvUpdates.parse(data, 8));
        assertNull(TvUpdates.parse(new JsonObject(), 6));
        data.getAsJsonObject("android").addProperty("url", "https://example.test/ynoTV.apk");
        assertThrows(IOException.class, () -> TvUpdates.parse(data, 6));
        JsonObject mismatch = feed();
        mismatch.addProperty("version", "2.6.1");
        assertThrows(IOException.class, () -> TvUpdates.parse(mismatch, 6));
    }

    @Test public void rejectsMissingOrInvalidDigest() {
        JsonObject data = feed();
        data.getAsJsonObject("android").remove("sha256");
        assertThrows(IOException.class, () -> TvUpdates.parse(data, 6));
        data.getAsJsonObject("android").addProperty("sha256", "not-a-digest");
        assertThrows(IOException.class, () -> TvUpdates.parse(data, 6));
    }

    @Test public void downloadsMustMatchPublishedHash() throws Exception {
        File apk = cache.newFile();
        String expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        TvUpdates.copyVerified(new ByteArrayInputStream(new byte[] {97, 98, 99}), apk, expected);
        assertEquals(3L, apk.length());
        assertThrows(IOException.class, () ->
                TvUpdates.copyVerified(new ByteArrayInputStream(new byte[] {97, 98}), apk, expected));
    }
}
