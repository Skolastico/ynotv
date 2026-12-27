package pt.ynotv.tv;

import android.os.Handler;
import android.os.Looper;

import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Results are owned by one visible date. A fast D-pad jump invalidates the previous batch. */
final class ScheduleLoader {
    interface Callback {
        void update(List<SportsEvent> rows, boolean loading, boolean failed, boolean incomplete);
    }

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final SportsClient client;
    private final List<Network.Operation> calls = new ArrayList<>();
    private final List<Future<?>> work = new ArrayList<>();
    private int generation;

    ScheduleLoader(SportsClient client) { this.client = client; }

    private static final class Batch {
        final List<SportsEvent> events = new ArrayList<>();
        int remaining;
        boolean allFailed = true, incomplete;
        Batch(int remaining) { this.remaining = remaining; }
        void accept(SportsClient.Result result, Callback callback) {
            remaining--;
            allFailed &= result.failed;
            incomplete |= result.incomplete;
            events.addAll(result.events);
            SportsClient.sort(events);
            callback.update(new ArrayList<>(events), remaining != 0, allFailed && remaining == 0, incomplete);
        }
    }

    void request(List<League> leagues, LocalDate date, ZoneId zone, boolean force, Callback callback) {
        cancel();
        int id = generation;
        Batch batch = new Batch(leagues.size());
        for (League league : leagues) {
            Network.Operation operation = new Network.Operation();
            calls.add(operation);
            work.add(pool.submit(() -> {
                SportsClient.Result result;
                try {
                    result = client.load(league, date, zone, force, operation);
                } catch (IOException | RuntimeException e) {
                    result = new SportsClient.Result(Collections.emptyList(), true, true);
                }
                SportsClient.Result received = result;
                ui.post(() -> {
                    if (generation == id) batch.accept(received, callback);
                });
            }));
        }
    }

    void cancel() {
        generation++;
        for (Network.Operation operation : calls) operation.cancel();
        for (Future<?> job : work) job.cancel(true);
        calls.clear();
        work.clear();
        ui.removeCallbacksAndMessages(null);
    }

    void destroy() {
        cancel();
        pool.shutdownNow();
    }
}
