"""EventBus — Observer pattern. Producers call emit()/log(); subscribers receive batches."""
import os
import queue
import threading
import time
from datetime import datetime

from .config import LOG_DIR


class EventBus:
    BATCH_DELAY = 0.08
    MAX_BATCH = 200

    def __init__(self, log_dir=LOG_DIR):
        self._q = queue.Queue()
        self._subscribers = []
        self.log_dir = log_dir

    def subscribe(self, fn):
        """fn(batch: list[dict]) is called from the pump thread."""
        self._subscribers.append(fn)

    def emit(self, kind, **data):
        self._q.put({"type": kind, **data})

    def log(self, level, msg):
        self.emit("log", ts=datetime.now().strftime("%H:%M:%S"), level=level, msg=str(msg))

    def start(self):
        threading.Thread(target=self._pump, daemon=True, name="EventBus").start()
        return self

    def _pump(self):
        while True:
            batch = [self._q.get()]
            time.sleep(self.BATCH_DELAY)
            try:
                while len(batch) < self.MAX_BATCH:
                    batch.append(self._q.get_nowait())
            except queue.Empty:
                pass
            self._write_log_file([e for e in batch if e["type"] == "log"])
            for fn in list(self._subscribers):
                try:
                    fn(batch)
                except Exception:
                    pass

    def _write_log_file(self, logs):
        if not logs:
            return
        try:
            os.makedirs(self.log_dir, exist_ok=True)
            fn = os.path.join(self.log_dir, datetime.now().strftime("%Y-%m-%d") + ".log")
            with open(fn, "a", encoding="utf-8") as f:
                for e in logs:
                    f.write(f"{e['ts']}  {e['level']:<5}  {e['msg']}\n")
        except Exception:
            pass
