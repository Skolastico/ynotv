package pt.ynotv.tv;

import org.junit.Test;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.*;

public class CatalogueTest {
    private final Channel a = new Channel("Ação", "https://a.example/tv/secret", "Filmes", "", "a", "", "");
    private final Channel b = new Channel("O mundo", "http://b.example/", "", "", "", "", "");
    private final Channel c = new Channel("Outro", "https://c.example/", "Filmes", "", "a", "", "");
    private final Catalogue data = new Catalogue(Arrays.asList(a, b, c));

    @Test public void searchWithoutAccentsAndInAnyOrder() {
        assertEquals(Collections.singletonList(a), data.search("FILME   acao"));
        assertTrue(data.search("noticias").isEmpty());
        assertEquals(Arrays.asList(a, c), data.search("Filmes"));
        assertEquals(Arrays.asList(a, b, c), data.search(""));
    }

    @Test public void stableOrderingAndNoPlaintextHistory() {
        assertNull(data.key(new Channel("Other", "demo", "", "", "", "", "")));
        assertFalse(data.key(a).contains("secret"));
        assertEquals(Collections.singleton("a"), data.tvgIds);
        assertEquals(2, data.number(b));
        List<String> keys = Arrays.asList(data.key(c), "missing", data.key(a));
        assertEquals(Arrays.asList(a, c), data.select(Catalogue.FAVORITES, keys, keys));
        assertEquals(Arrays.asList(c, a), data.select(Catalogue.HISTORY, keys, keys));
        assertEquals(Arrays.asList(a, c), data.select(3, keys, keys));
        assertEquals(Collections.singletonList(b), data.select(4, keys, keys));
    }

    @Test public void xtreamEndpoints() {
        assertEquals("https://tv.example:443/get.php?username=a%26b&password=c%2Bd&type=m3u_plus&output=ts",
                Catalogue.xtream("https://tv.example:443/", "a&b", "c+d", false));
        assertEquals("https://tv.example/xmltv.php?username=u&password=p",
                Catalogue.xtream("https://tv.example", "u", "p", true));
        assertEquals("", Catalogue.xtream("file:///data", "u", "p", true));
        assertEquals("", Catalogue.xtream("https://tv.example/?old", "u", "p", false));
    }
}
