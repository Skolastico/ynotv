"""Windows process counters for the mpv and Chromium playback benchmarks."""
import ctypes
import json
import sys
import time


class GPU:
    """Process-local Windows GPU engine running times (100ns) and memory bytes."""
    class Raw(ctypes.Structure):
        _fields_ = [('status', ctypes.c_ulong), ('stamp', ctypes.c_ulong * 2),
                    ('value', ctypes.c_longlong), ('second', ctypes.c_longlong), ('count', ctypes.c_ulong)]

    def __init__(self, pid):
        class Item(ctypes.Structure):
            _fields_ = [('name', ctypes.c_wchar_p), ('data', GPU.Raw)]
        self.item = Item
        self.api = ctypes.WinDLL("pdh")
        self.query = ctypes.c_void_p()
        self.counters = {}
        self.prefix = f"pid_{pid}_"
        if self.api.PdhOpenQueryW(None, 0, ctypes.byref(self.query)):
            raise OSError("GPU counters unavailable")
        for key, group, metric in [('engines', 'GPU Engine', 'Running Time'),
                                   ('dedicated', 'GPU Process Memory', 'Dedicated Usage'),
                                   ('shared', 'GPU Process Memory', 'Shared Usage')]:
            handle = ctypes.c_void_p()
            path = f"\\{group}(*)\\{metric}"
            if not self.api.PdhAddEnglishCounterW(self.query, path, 0, ctypes.byref(handle)):
                self.counters[key] = handle

    def close(self):
        self.api.PdhCloseQuery(self.query)

    def read(self):
        if self.api.PdhCollectQueryData(self.query):
            return {}
        result = {}
        for key, handle in self.counters.items():
            size = ctypes.c_ulong()
            count = ctypes.c_ulong()
            self.api.PdhGetRawCounterArrayW(handle, ctypes.byref(size), ctypes.byref(count), None)
            if not size.value:
                continue
            data = ctypes.create_string_buffer(size.value + 65536)
            size.value = len(data)
            if self.api.PdhGetRawCounterArrayW(handle, ctypes.byref(size), ctypes.byref(count), data):
                continue
            items = ctypes.cast(data, ctypes.POINTER(self.item))
            for i in range(count.value):
                name = items[i].name
                if name.startswith(self.prefix) and items[i].data.status in (0, 1):
                    label = name.split('_engtype_')[-1] if key == 'engines' else key
                    result[label] = result.get(label, 0) + items[i].data.value
        return result



def summarize(start, end, seconds):
    return {
        "gpu_pct": {name: round((val-start[name]) / (seconds*100000), 3)
                    for name, val in end.items()
                    if name in start and name not in ("shared", "dedicated") and val >= start[name]},
        "gpu_mib": {name: round(end[name]/2**20, 1)
                    for name in ("shared", "dedicated") if name in end},
    }


if __name__ == "__main__":
    # bench-playback-ui.mjs waits for the first sample, then closes stdin
    # at the end of the measurements. Exiting the parent also closes the pipe.
    gpu = GPU(int(sys.argv[1]))
    try:
        start = gpu.read()
        t = time.perf_counter()
        print("ready", flush=True)
        sys.stdin.buffer.read(1)
        end = gpu.read()
        print(json.dumps(summarize(start, end, time.perf_counter()-t)))
    finally:
        gpu.close()
