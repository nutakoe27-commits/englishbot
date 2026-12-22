import { useEffect, useRef, useState } from "react";

export function Listen({
  text,
  player = false,
}: {
  text: string;
  player?: boolean;
}) {
  const [status, set] = useState<"idle" | "playing" | "paused" | "error">(
    "idle",
  );
  const current = useRef<SpeechSynthesisUtterance>();
  const timer = useRef<number>();
  const waiting = useRef<() => void>();
  function stop() {
    if (waiting.current) {
      window.speechSynthesis?.removeEventListener?.(
        "voiceschanged",
        waiting.current,
      );
      waiting.current = undefined;
    }
    clearTimeout(timer.current);
    const u = current.current;
    if (u) {
      u.onend = u.onerror = u.onstart = null;
      current.current = undefined;
      window.speechSynthesis?.cancel();
    }
  }
  useEffect(() => {
    function reset() {
      stop();
      set("idle");
    }
    reset();
    window.addEventListener("et:play", reset);
    window.addEventListener("pagehide", reset);
    return () => {
      window.removeEventListener("et:play", reset);
      window.removeEventListener("pagehide", reset);
      stop();
    };
  }, [text]);
  function play() {
    window.dispatchEvent(new Event("et:play"));
    const fail = () => {
      stop();
      set("error");
    };
    try {
      const synth = window.speechSynthesis;
      const voice = synth?.getVoices().find((v) => /^en(-|_|$)/i.test(v.lang));
      if (!voice) {
        if (!synth || synth.getVoices().length || !synth.addEventListener)
          return fail();
        waiting.current = () => {
          if (synth.getVoices().length) play();
        };
        synth.addEventListener("voiceschanged", waiting.current);
        timer.current = window.setTimeout(fail, 2000);
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      current.current = u;
      u.lang = voice.lang;
      u.voice = voice;
      u.rate = 0.88;
      u.onend = () => {
        clearTimeout(timer.current);
        current.current = undefined;
        set("idle");
      };
      u.onerror = fail;
      u.onstart = () => clearTimeout(timer.current);
      timer.current = window.setTimeout(fail, 6000);
      set("playing");
      synth.resume();
      synth.speak(u);
    } catch {
      fail();
    }
  }
  return (
    <div className="guide-actions">
      <button type="button" onClick={play}>
        {status === "playing" || status === "paused"
          ? "↻ Сначала"
          : "▶ Послушать"}
      </button>
      {player && status === "playing" && (
        <button
          onClick={() => {
            speechSynthesis.pause();
            set("paused");
          }}
        >
          Пауза
        </button>
      )}
      {player && status === "paused" && (
        <button
          onClick={() => {
            speechSynthesis.resume();
            set("playing");
          }}
        >
          Продолжить
        </button>
      )}
      {status === "error" && (
        <span role="status">
          Английская озвучка недоступна. Прочитай текст и продолжи письменно.
        </span>
      )}
    </div>
  );
}

export function Recorder({ onAttempt }: { onAttempt: () => void }) {
  const [status, set] = useState<"idle" | "waiting" | "recording" | "error">(
    "idle",
  );
  const [url, setUrl] = useState("");
  const generation = useRef(0);
  const link = useRef("");
  const recorder = useRef<MediaRecorder>();
  const timer = useRef<number>();
  function dispose() {
    generation.current++;
    clearTimeout(timer.current);
    const r = recorder.current;
    if (r) {
      r.onstop = r.ondataavailable = r.onerror = null;
      if (r.state !== "inactive") r.stop();
      r.stream.getTracks().forEach((t) => t.stop());
      recorder.current = undefined;
    }
    if (link.current) URL.revokeObjectURL(link.current);
    link.current = "";
  }
  useEffect(() => {
    window.addEventListener("pagehide", dispose);
    return () => {
      window.removeEventListener("pagehide", dispose);
      dispose();
    };
  }, []);
  async function start() {
    window.dispatchEvent(new Event("et:play"));
    dispose();
    setUrl("");
    set("waiting");
    const id = generation.current;
    const fail = () => {
      if (generation.current === id) {
        dispose();
        set("error");
      }
    };
    let stream: MediaStream | undefined;
    timer.current = window.setTimeout(fail, 15000);
    try {
      if (!window.MediaRecorder) return fail();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation.current !== id) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      clearTimeout(timer.current);
      const r = new MediaRecorder(stream);
      recorder.current = r;
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      r.onerror = fail;
      r.onstop = () => {
        if (generation.current !== id) return;
        clearTimeout(timer.current);
        r.stream.getTracks().forEach((t) => t.stop());
        if (!chunks.length) return fail();
        link.current = URL.createObjectURL(
          new Blob(chunks, { type: r.mimeType }),
        );
        setUrl(link.current);
        set("idle");
        onAttempt();
      };
      r.start();
      set("recording");
      timer.current = window.setTimeout(() => {
        if (r.state === "recording") r.stop();
      }, 45000);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      fail();
    }
  }
  return (
    <div className="local-audio">
      <p>
        До 45 секунд. Запись остаётся на устройстве. Прослушай себя и сравни с
        примером. Распознавания речи здесь нет.
      </p>
      <button
        type="button"
        disabled={status === "waiting"}
        onClick={() =>
          status === "recording" ? recorder.current?.stop() : void start()
        }
      >
        {status === "recording"
          ? "Остановить запись"
          : status === "waiting"
            ? "Ждём разрешение…"
            : url
              ? "Записать заново"
              : "Записать голос"}
      </button>
      {status === "error" && (
        <p role="status">
          Не удалось записать голос. Проверь разрешение на микрофон или напиши
          ответ.
        </p>
      )}
      {url && <audio controls src={url} aria-label="Мой ответ" />}
    </div>
  );
}
