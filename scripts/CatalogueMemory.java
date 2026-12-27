package pt.ynotv.tv;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * JVM-only workload for the compiled Android catalogue classes. Include the
 * debug javac classes and kxml2 on the classpath. Use a fresh JVM per trial.
 * Retained heap is a proxy for data structure size, not Android process RAM.
 */
public final class CatalogueMemory {
    private static volatile Catalogue catalogue;
    private static volatile Guide guide;

    private static long retained() throws InterruptedException {
        System.gc();
        Thread.sleep(150);
        Runtime runtime = Runtime.getRuntime();
        return runtime.totalMemory() - runtime.freeMemory();
    }

    private static void populate(int size) throws Exception {
        List<Channel> channels = new ArrayList<>(size);
        Guide.Builder schedules = new Guide.Builder(false, 1_000L);
        for (int i = 0; i < size; i++) {
            String id = "channel." + i;
            channels.add(new Channel("Station " + i, "https://example.test/" + i + ".ts",
                    "Group " + (i % 80), "", id, "", ""));
            schedules.add(id, "Program " + (i % 1500), 1_000L, 3_601_000L);
        }
        catalogue = new Catalogue(channels);
        guide = schedules.build();
    }

    public static void main(String[] args) throws Exception {
        populate(2000);
        catalogue.search("Station");
        catalogue = null;
        guide = null;
        long baseline = retained();
        populate(50000);
        long browsing = retained() - baseline;
        long started = System.nanoTime();
        int matches = catalogue.search("station group").size();
        long firstSearch = System.nanoTime() - started;
        long searched = retained() - baseline;
        if (matches != 50000 || guide.current("channel.49999", 3000L) == null)
            throw new AssertionError("Incomplete catalogue");
        System.out.printf(Locale.ROOT, "browsing=%.2f MiB afterSearch=%.2f MiB firstSearch=%.1f ms%n",
                browsing / 1048576d, searched / 1048576d, firstSearch / 1e6);
    }
}
