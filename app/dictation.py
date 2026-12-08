"""
Dictation — speak and TEKTON types, in any language Google speech recognition supports
(Sinhala, Tamil, English and ~120 more). Windows voice typing (Win+H) has no Sinhala.

    PhraseSegmenter   splits the microphone stream into spoken phrases (energy-based voice
                      detection that adapts to the room's background noise) — pure, testable
    Dictation         microphone capture thread -> phrases -> recogniser thread -> events

Events (EventBus kind "dictation"):
    state = listening | hearing | recognizing | text | nomatch | error | stopped,
    plus level (0..1, the microphone meter), text, message.

Needs:  pip install SpeechRecognition sounddevice      (internet for the Google service)
"""
import array
import math
import queue
import re
import threading

RATE = 16000                    # Hz, mono, 16-bit — what the speech service expects
BLOCK_MS = 100

LANGUAGES = [
    ("si-LK", "සිංහල — Sinhala"),
    ("ta-LK", "தமிழ் — Tamil (Sri Lanka)"),
    ("en-US", "English (United States)"),
    ("en-GB", "English (United Kingdom)"),
    ("en-IN", "English (India)"),
    ("en-AU", "English (Australia)"),
    ("ta-IN", "தமிழ் — Tamil (India)"),
    ("hi-IN", "हिन्दी — Hindi"),
    ("ar-SA", "العربية — Arabic"),
    ("zh-CN", "中文 — Chinese (Mandarin)"),
    ("ja-JP", "日本語 — Japanese"),
    ("ko-KR", "한국어 — Korean"),
    ("fr-FR", "Français — French"),
    ("de-DE", "Deutsch — German"),
    ("es-ES", "Español — Spanish"),
    ("it-IT", "Italiano — Italian"),
    ("pt-PT", "Português — Portuguese"),
    ("ru-RU", "Русский — Russian"),
    ("ms-MY", "Bahasa Melayu — Malay"),
    ("th-TH", "ไทย — Thai"),
]

# spoken punctuation for English (the free service returns words only)
EN_COMMANDS = [
    (r"\s*\b(new paragraph|new line|next line)\b\s*", "\n"),
    (r"\s*\b(full stop|period)\b", "."),
    (r"\s*\bcomma\b", ","),
    (r"\s*\bquestion mark\b", "?"),
    (r"\s*\bexclamation (mark|point)\b", "!"),
    (r"\s*\bcolon\b", ":"),
    (r"\s*\bsemicolon\b", ";"),
]


def apply_commands(text, lang):
    if not lang.lower().startswith("en"):
        return text
    for pat, rep in EN_COMMANDS:
        text = re.sub(pat, rep, text, flags=re.I)
    text = re.sub(r"([.?!]\s+|\n)([a-z])", lambda m: m.group(1) + m.group(2).upper(), text)
    return text


def rms(block):
    a = array.array("h", block)
    if not a:
        return 0.0
    return math.sqrt(sum(x * x for x in a) / len(a))


# =====================================================================
class PhraseSegmenter:
    """Feed 16-bit mono blocks; get back finished phrases (bytes) when the speaker pauses."""

    def __init__(self, block_ms=BLOCK_MS, silence_ms=800, max_phrase_s=15, preroll_ms=300,
                 min_speech_ms=250, floor=350):
        self.blocks_silence = max(1, silence_ms // block_ms)
        self.blocks_max = int(max_phrase_s * 1000 // block_ms)
        self.blocks_preroll = max(1, preroll_ms // block_ms)
        self.blocks_min = max(1, min_speech_ms // block_ms)
        self.floor = floor                       # never treat anything quieter than this as speech
        self.noise = None                        # background level, learnt while nobody speaks
        self.pre = []
        self.cur = []
        self.voiced = 0
        self.quiet = 0
        self.level = 0.0

    @property
    def threshold(self):
        return max(self.floor, (self.noise or 0) * 3.0)

    @property
    def speaking(self):
        return bool(self.cur)

    def feed(self, block):
        """Returns a finished phrase (bytes) or None."""
        e = rms(block)
        self.level = min(1.0, e / 6000)
        loud = e > self.threshold
        if not self.cur:
            if not loud:
                self.noise = e if self.noise is None else 0.95 * self.noise + 0.05 * e
                self.pre = (self.pre + [block])[-self.blocks_preroll:]
                return None
            self.cur, self.pre, self.voiced, self.quiet = list(self.pre), [], 0, 0
        self.cur.append(block)
        if loud:
            self.voiced += 1
            self.quiet = 0
        else:
            self.quiet += 1
        if self.quiet >= self.blocks_silence or len(self.cur) >= self.blocks_max:
            return self._finish()
        return None

    def flush(self):
        return self._finish() if self.cur else None

    def _finish(self):
        phrase, enough = b"".join(self.cur), self.voiced >= self.blocks_min
        self.cur, self.voiced, self.quiet = [], 0, 0
        return phrase if enough else None        # a click or a cough is not a phrase


# =====================================================================
class Dictation:
    def __init__(self, emit, recognizer=None, stream_factory=None):
        self._emit = emit                        # emit(kind, **data) — the app's EventBus
        self._recognizer = recognizer            # injectable for tests: fn(pcm_bytes, lang) -> text
        self._stream_factory = stream_factory    # injectable for tests
        self._stop = threading.Event()
        self._phrases = queue.Queue()
        self._threads = []
        self._session = 0
        self.lang = "si-LK"

    @property
    def running(self):
        return any(t.is_alive() for t in self._threads)

    @staticmethod
    def check():
        """None when everything is installed, otherwise what to install."""
        missing = []
        try:
            import speech_recognition  # noqa: F401
        except ImportError:
            missing.append("SpeechRecognition")
        try:
            import sounddevice  # noqa: F401
        except (ImportError, OSError):
            missing.append("sounddevice")
        if missing:
            return ("Dictation needs " + " and ".join(missing) + ".\nClose TEKTON, then in the project folder run:\n"
                    f"    .venv\\Scripts\\pip install {' '.join(missing)}")
        return None

    def start(self, lang):
        self.stop()
        self.lang = lang or "si-LK"
        if self._recognizer is None or self._stream_factory is None:
            problem = self.check()
            if problem:
                return {"error": problem}
        self._session += 1
        sid, stop, phrases = self._session, threading.Event(), queue.Queue()
        self._stop, self._phrases = stop, phrases
        self._threads = [threading.Thread(target=self._capture, args=(sid, stop, phrases), daemon=True, name="tekton-dictation-mic"),
                         threading.Thread(target=self._recognize_loop, args=(sid, stop, phrases), daemon=True, name="tekton-dictation-asr")]
        for t in self._threads:
            t.start()
        return {"ok": True, "lang": self.lang, "session": sid}

    def _say(self, sid, **data):
        """Every event carries its session, so the page ignores a previous (restarted) session."""
        self._emit("dictation", session=sid, **data)

    def stop(self):
        if not self._threads:
            return
        self._stop.set()
        self._phrases.put(None)
        for t in self._threads:
            t.join(timeout=2)
        self._threads = []

    # ---------------- microphone ----------------
    def _open_stream(self, blocks):
        if self._stream_factory:
            return self._stream_factory(blocks)
        import sounddevice as sd
        return sd.RawInputStream(samplerate=RATE, channels=1, dtype="int16",
                                 blocksize=RATE * BLOCK_MS // 1000,
                                 callback=lambda data, frames, t, status: blocks.put(bytes(data)))

    def _capture(self, sid, stop, phrases):
        blocks = queue.Queue()
        seg = PhraseSegmenter()
        try:
            stream = self._open_stream(blocks)
        except Exception as e:
            self._say(sid, state="error", message=f"The microphone could not be opened: {e}")
            phrases.put(None)
            return
        self._say(sid, state="listening", lang=self.lang)
        n = 0
        try:
            with stream:
                while not stop.is_set():
                    try:
                        block = blocks.get(timeout=0.3)
                    except queue.Empty:
                        continue
                    was = seg.speaking
                    phrase = seg.feed(block)
                    if seg.speaking and not was:
                        self._say(sid, state="hearing")
                    if phrase:
                        phrases.put(phrase)
                    n += 1
                    if n % 2 == 0:                              # meter ~5 times a second
                        self._say(sid, state="level", level=round(seg.level, 2))
            tail = seg.flush()
            if tail:
                phrases.put(tail)
        except Exception as e:
            self._say(sid, state="error", message=f"Microphone stopped: {e}")
        finally:
            phrases.put(None)

    # ---------------- speech service ----------------
    def _recognize(self, pcm):
        if self._recognizer:
            return self._recognizer(pcm, self.lang)
        import speech_recognition as sr
        audio = sr.AudioData(pcm, RATE, 2)
        try:
            return sr.Recognizer().recognize_google(audio, language=self.lang)
        except sr.UnknownValueError:
            return ""
        except sr.RequestError as e:
            raise ConnectionError(f"Google speech service could not be reached (internet needed): {e}") from None

    def _recognize_loop(self, sid, stop, phrases):
        while True:
            pcm = phrases.get()
            if pcm is None:
                break
            self._say(sid, state="recognizing")
            try:
                text = (self._recognize(pcm) or "").strip()
            except Exception as e:
                self._say(sid, state="error", message=str(e))
                stop.set()
                break
            if text:
                self._say(sid, state="text", text=apply_commands(text, self.lang))
            else:
                self._say(sid, state="nomatch")
        self._say(sid, state="stopped")
