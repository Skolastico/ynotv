package pt.ynotv.tv;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class GuideTest {
    private static final long NOW = 1_767_268_800_000L; // 2026-01-01 12:00 UTC
    private static final String ID = "Portugal.PT";

    private static Guide parse(String xml) throws IOException {
        return Guide.parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)),
                Collections.singleton(ID), NOW);
    }

    private static String show(String start, String stop, String title) {
        return "<programme channel='" + ID + "' start='" + start + "' stop='" + stop
                + "'><title lang='pt'>" + title + "</title><desc>Unused</desc></programme>";
    }

    @Test public void repeatedTitlesShareStorageWithoutMergingDifferentShows() throws IOException {
        Guide.Builder builder = new Guide.Builder(false, NOW);
        builder.add("a", new String("News"), NOW, NOW + 100);
        builder.add("b", new String("News"), NOW, NOW + 200);
        builder.add("c", "Aa", NOW, NOW + 300);
        builder.add("d", "BB", NOW, NOW + 400); // same Java hash as Aa
        Guide guide = builder.build();
        assertTrue(guide.current("a", NOW).title == guide.current("b", NOW).title);
        assertNull(guide.current("a", NOW + 100));
        assertEquals("News", guide.current("b", NOW + 100).title);
        assertEquals("Aa", guide.current("c", NOW).title);
        assertEquals("BB", guide.current("d", NOW).title);
    }

    @Test public void ordersShowsAndUsesHalfOpenIntervals() throws IOException {
        Guide guide = parse("<tv>"
                + show("20260101130000", "20260101143000", "Desporto")
                + show("20260101120000", "20260101130000", "Notícias")
                + "</tv>");
        assertEquals("Notícias", guide.current(ID, NOW).title);
        assertEquals("Desporto", guide.next(ID, NOW).title);
        assertEquals("Desporto", guide.current(ID, NOW + 3_600_000).title);
        assertNull(guide.next(ID, NOW + 3_600_000));
        assertNull(guide.current(ID, NOW + 9_000_000));
    }

    @Test public void numericZonesAndMissingSecondsAreIndependentOfDeviceTimeZone() throws IOException {
        Guide guide = parse("<tv>"
                + show("202601011700 +0530", "20260101090000 -04:00", "Fusos") + "</tv>");
        assertEquals(NOW - 1_800_000L, guide.current(ID, NOW).start);
        assertEquals(NOW + 3_600_000L, guide.current(ID, NOW).end);
    }

    @Test public void handlesXmlTextAndKeepsFirstTitle() throws IOException {
        Guide guide = parse("<?xml version='1.0' encoding='UTF-8'?><tv>"
                + "<channel id='Portugal.PT'><display-name>TV</display-name></channel>"
                + "<programme channel='Portugal.PT' start='20260101120000Z' stop='20260101130000 UTC'>"
                + "<title>Água &amp; <![CDATA[<Ar>]]> &#65;</title><title>Alternative</title>"
                + "</programme></tv>");
        assertEquals("Água & <Ar> A", guide.current(ID, NOW).title);
    }

    @Test public void discardsUnrequestedIdsAndProgrammesOutsideWindow() throws IOException {
        Guide guide = parse("<tv>"
                + show("20260101110000", "20260101120000", "Expired")
                + show("20260102000000", "20260102003000", "Too far")
                + show("20260101120000", "20260101123000", "Wrong ID").replace(ID, "portugal.pt")
                + "</tv>");
        assertNull(guide.current(ID, NOW - 1));
        assertNull(guide.next(ID, NOW));
        assertNull(guide.current("portugal.pt", NOW));
        assertNull(Guide.empty().current(ID, NOW));
        assertNull(Guide.empty().next(ID, NOW));
    }

    @Test public void skipsInvalidDatesAndEmptyTitlesWithoutDiscardingTheGuide() throws IOException {
        Guide guide = parse("<tv>"
                + show("20251232083000", "20260101130000", "Date")
                + show("20260101120000 +0062", "20260101130000", "Offset")
                + show("20260101130000", "20260101120000", "Reverse")
                + show("20260101120000", "20260101130000", "  ")
                + "<programme channel='Portugal.PT'><title>Missing time</title></programme>"
                + show("20260101131000", "20260101133000", "Next") + "</tv>");
        assertNull(guide.current(ID, NOW));
        assertEquals("Next", guide.next(ID, NOW).title);
    }

    @Test public void overlappingProgrammesResumeAfterBulletin() throws IOException {
        Guide guide = parse("<tv>"
                + show("20260101100000", "20260101130000", "Magazine")
                + show("20260101120000", "20260101120100", "Boletim") + "</tv>");
        assertEquals("Boletim", guide.current(ID, NOW).title);
        assertEquals("Magazine", guide.current(ID, NOW + 60_000L).title);
    }

    @Test public void rejectsDeclarationsEntitiesAndMalformedDocuments() {
        for (String xml : new String[] {
                "<!DOCTYPE tv><tv/>",
                "<!DOCTYPE tv SYSTEM 'urn:test'><tv/>",
                "<!DOCTYPE tv [<!ENTITY x SYSTEM 'urn:test'>]><tv>&x;</tv>",
                "<tv>" + show("20260101120000", "20260101130000", "&undefined;") + "</tv>",
                "<html/>", "", "<tv><programme>", "<tv></tv><tv/>"
        }) {
            try {
                parse(xml);
                fail("Expected rejection of " + xml);
            } catch (IOException expected) {
                assertTrue(expected.getMessage().length() > 0);
            }
        }
    }

    @Test public void honoursCancellation() throws IOException {
        Thread.currentThread().interrupt();
        try {
            parse("<tv/>");
            fail("Expected cancellation");
        } catch (InterruptedIOException expected) {
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
    }
}
