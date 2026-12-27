package pt.ynotv.tv;

import org.junit.Test;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.io.StringReader;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class PlaylistParserTest {
    private static final String BASE = "https://tv.example/lists/iptv.m3u?token=hidden";

    private static List<Channel> parse(String text) throws IOException {
        return PlaylistParser.parse(new StringReader(text), BASE);
    }

    @Test public void metadataAndCommasWithBomAndMixedLineEndings() throws IOException {
        List<Channel> entries = parse("\ufeff#EXTM3U url-tvg=\"https://tv.example/epg.xml\"\r\n"
                + "#EXTINF:-1 tvg-id='t1' group-title=\"Séries, PT\" tvg-logo=../a.png, RTP, HD\r"
                + "../live/a.m3u8?auth=a%2Bb&n=2\n"
                + "#extinf:-1 tvg-name=\"Canal Cidade\" tvg-logo=\"javascript:ignore\",\n"
                + "#EXTGRP: Região\n//media.example/b");
        assertEquals(2, entries.size());
        Channel first = entries.get(0);
        assertEquals("RTP, HD", first.name);
        assertEquals("t1", first.tvgId);
        assertEquals("Séries, PT", first.group);
        assertEquals("https://tv.example/a.png", first.logo);
        assertEquals("https://tv.example/live/a.m3u8?auth=a%2Bb&n=2", first.url);
        Channel second = entries.get(1);
        assertEquals("Canal Cidade", second.name);
        assertEquals("Região", second.group);
        assertEquals("https://media.example/b", second.url);
        assertEquals("", second.logo);
        assertEquals("", second.tvgId);
    }

    @Test public void duplicatesUseFirstOccurrenceButSharedTvgIdsSurvive() throws IOException {
        List<Channel> entries = parse("#EXTM3U\n#EXTINF:0 tvg-id=a,One\n/a\n"
                + "#EXTINF:0,Duplicate\nhttps://tv.example/a\n"
                + "#EXTINF:0 tvg-id=a,Backup\n/b\n");
        assertEquals(2, entries.size());
        assertEquals("One", entries.get(0).name);
        assertEquals("Backup", entries.get(1).name);
    }

    @Test public void optionsBeforeMetadataAndQueryOnlyPaths() throws IOException {
        List<Channel> entries = parse("#EXTM3U\n#EXTGRP:News\n#EXTINF:0,A\n?channel=1\n"
                + "#EXTINF:0,B\nsecond\n");
        assertEquals("News", entries.get(0).group);
        assertEquals("https://tv.example/lists/iptv.m3u?channel=1", entries.get(0).url);
        assertEquals("", entries.get(1).group);
        assertEquals("https://tv.example/lists/second", entries.get(1).url);
    }

    @Test public void plainListAndMalformedEntries() throws IOException {
        List<Channel> entries = parse("# A comment\nhttp://radio.example:8000/audio\n\n"
                + "file:///tmp/no\nhttps:///no-host\nhttp://bad.example:70000/\n"
                + "ftp://example.org/a\n#EXTINF:-1,Bad metadata\nrtmp://example.org/1\n"
                + "https://news.example/2");
        assertEquals(2, entries.size());
        assertEquals("http://radio.example:8000/audio", entries.get(0).url);
        assertEquals("Channel 2", entries.get(1).name);
        assertEquals("", entries.get(1).group);
    }

    @Test public void headersAreScopedToOneEntry() throws IOException {
        List<Channel> entries = parse("#EXTM3U\n#EXTINF:-1,A\n#EXTVLCOPT:http-user-agent=TV/1.0\n"
                + "#EXTVLCOPT:http-referrer=https://ref.example/\n/a\n"
                + "#EXTINF:-1,B\n#EXTHTTP:{\"User-Agent\":\"TV/2.0\",\"Referer\":\"https:\\/\\/next.example\"}\n/b\n"
                + "#EXTHTTP:{\"User-Agent\":\"Bad\\r\\nInjected: yes\",\"Referer\":\"file:///tmp/\"}\n/c\n");
        assertEquals("TV/1.0", entries.get(0).userAgent);
        assertEquals("https://ref.example/", entries.get(0).referer);
        assertEquals("TV/2.0", entries.get(1).userAgent);
        assertEquals("https://next.example", entries.get(1).referer);
        assertEquals("", entries.get(2).userAgent);
        assertEquals("", entries.get(2).referer);
    }

    @Test public void hlsMasterAndMediaStayIntact() throws IOException {
        for (String text : new String[] {
                "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\nlow.m3u8\nhigh.m3u8",
                "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nseg-1.ts\n#EXTINF:5,\nseg-2.ts",
                "#EXTM3U\n#EXTINF:5,\nseg-1.ts\n#EXT-X-ENDLIST"
        }) {
            List<Channel> entries = parse(text);
            assertEquals(1, entries.size());
            assertEquals(BASE, entries.get(0).url);
            assertEquals("tv.example", entries.get(0).name);
        }
    }

    @Test public void rejectsErrorsEmptyListsAndBadOrigins() {
        for (String text : new String[] {"", "#EXTM3U\n", "<html>error</html>", "Unauthorized", "#EXTM3U\nError",
                "file:///tmp/not-playable", "http://no spaces.example", "https://", "data:text/plain,bad"}) {
            try {
                parse(text);
                fail("Expected an error for " + text);
            } catch (IOException expected) {
                assertTrue(expected.getMessage().length() > 0);
            }
        }
        try {
            PlaylistParser.parse(new StringReader("https://tv.example/a"), "file:///tmp/list");
            fail("Expected a bad origin error");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().length() > 0);
        }
    }

    @Test public void limitsApplyBeforeAnOversizedLineCanAccumulate() throws IOException {
        try {
            parse("#EXTM3U\nhttps://tv.example/a\n#" + new String(new char[16 * 1024]));
            fail("Expected an error for an oversized line");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().contains("Line"));
        }
    }

    @Test public void handlesLargeListsAcrossReadBoundariesAndRejectsOverflow() throws IOException {
        StringBuilder text = new StringBuilder("#EXTM3U\n");
        for (int i = 0; i < 50_000; i++) text.append("/live/").append(i).append('\n');
        List<Channel> entries = parse(text.toString());
        assertEquals(50_000, entries.size());
        assertEquals("https://tv.example/live/49999", entries.get(49_999).url);
        try {
            parse(text.append("/extra\n").toString());
            fail("Expected an error for too many channels");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().contains("50 000"));
        }
    }

    @Test public void honorsCancellationWithoutClearingInterruptStatus() throws IOException {
        Thread.currentThread().interrupt();
        try {
            parse("https://tv.example/a");
            fail("Expected cancellation");
        } catch (InterruptedIOException expected) {
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
    }
}
