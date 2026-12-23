import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useBackGuard } from "./backGuard";
import { Icon as Glyph } from "./ds-react/Icon";
import { Button } from "./ds-react/Button";
import { SubscriptionOffer, requestSubscription } from "./SubscriptionOffer";
import {
  practiceRequest,
  signal,
  unique,
  useSeen,
  type Destination,
  type Dialog,
  type Turn,
  type Practice,
} from "./practice";
import "./FirstPractice.css";

// Lucide replaces the inner element. React must retain its own wrapper across input mode changes.
const Icon = (props: { name: string; size?: number }) => (
  <span style={{ display: "inline-flex" }}>
    <Glyph {...props} />
  </span>
);
const situations = [
  ["coffee", "В поездке", "Заказать кофе и уточнить детали", "coffee"],
  ["work", "На работе", "Представиться на встрече", "briefcase-business"],
  [
    "meet",
    "Для общения",
    "Познакомиться и назначить встречу",
    "messages-square",
  ],
  ["start", "Начинаю с нуля", "Сказать «привет» и собрать фразу", "sprout"],
];
const errors: Record<string, string> = {
  rate: "Слишком много попыток. Вернись чуть позже, ответы сохранятся.",
  format: "Не удалось прочитать запись. Запиши до 20 секунд или напиши текст.",
  stt: "Не удалось распознать речь. Попробуй ответить текстом.",
  silence: "Не расслышали ответ. Повтори или напиши текст.",
  empty: "Напиши короткую фразу без ссылок или повтори запись.",
  stale: "Диалог изменился. Проверим, на каком ты шаге.",
  busy: "Уже разбираем ответ. Через несколько секунд обнови диалог.",
  payment_pending: "Проверяем оплату. Можно вернуться на главную.",
  timeout: "Преподаватель не успел ответить. Попробуй ещё раз.",
  invalid_feedback: "Не получился разбор. Попробуй ещё раз, шаг сохранился.",
  speaking_unavailable: "Разговоры временно недоступны. Шаг сохранился.",
  provider: "Не удалось получить разбор. Можно повторить без потери шага.",
  overload: "Сейчас много запросов. Попробуй чуть позже.",
};
const partners: Record<string, [string, string]> = {
  coffee: ["Бариста", "coffee"],
  work: ["Коллега", "briefcase-business"],
  meet: ["Сэм", "messages-square"],
  start: ["Сэм", "messages-square"],
  hotel: ["Администратор", "hotel"],
  interview: ["Интервьюер", "briefcase-business"],
  shop: ["Продавец", "shopping-bag"],
  airport: ["Сотрудник аэропорта", "plane"],
  restaurant: ["Официант", "utensils"],
  travel: ["Водитель", "bus"],
  doctor: ["Регистратор", "calendar-days"],
};

function Speaker({ scene, slot }: { scene: string | null; slot: number }) {
  const [role, icon] = partners[scene || ""] ?? [
    "Собеседник",
    "message-circle",
  ];
  return (
    <div className="fp-speaker">
      <Icon name={icon} size={17} />
      {role} · Фраза {slot}
    </div>
  );
}
function Feedback({ turn, chat = false }: { turn: Turn; chat?: boolean }) {
  const ref = useSeen<HTMLDivElement>("tip" + turn.slot, () =>
    signal("demo_feedback_visible", turn.slot),
  );
  return (
    <div className="fp-feedback" ref={ref}>
      <span className="fp-kicker">
        {chat ? (
          <>
            <Icon name="circle-check" size={16} />
            Репетитор
          </>
        ) : (
          "Твой ответ"
        )}
      </span>
      {!chat && <p lang="en">{turn.answer}</p>}
      <p>{turn.tip}</p>
      <strong lang="en">
        {chat && <Icon name="arrow-right" size={17} />}
        {turn.better}
      </strong>
    </div>
  );
}
function ChatTurn({ turn }: { turn: Turn }) {
  return (
    <article className="fp-exchange">
      <Speaker scene={turn.scene} slot={turn.slot} />
      <div className="fp-bubble" lang="en">
        {turn.en}
      </div>
      <div className="fp-mine" lang="en">
        {turn.answer}
      </div>
      <Feedback turn={turn} chat />
    </article>
  );
}

function Typing({ children }: { children: string }) {
  return (
    <div role="status" className="fp-typing">
      <span aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {children}
    </div>
  );
}

function Transcript({ dialog }: { dialog: Dialog }) {
  return dialog.turns.length ? (
    <details className="fp-transcript">
      <summary>Перечитать диалог</summary>
      {dialog.turns.map((t) => (
        <section key={t.slot}>
          <p lang="en">{t.en}</p>
          <Feedback turn={t} />
        </section>
      ))}
    </details>
  ) : null;
}
function Result({
  dialog: d,
  onExit,
  onCatalog,
}: {
  dialog: Dialog;
  onExit: () => void;
  onCatalog: () => void;
}) {
  const ref = useSeen<HTMLHeadingElement>("result", () =>
    signal("demo_result_visible", 5),
  );
  const last = d.turns.find((t) => t.slot === 5);
  const example = d.turns.find((t) => t.kind === "correction") || d.turns[0];
  const phrases = d.turns.filter((t) => t.slot !== example?.slot).slice(0, 1);
  return (
    <>
      <h1 ref={ref} tabIndex={-1}>
        {last?.achieved && d.scene === "coffee"
          ? "Ты заказал кофе по-английски"
          : d.closing}
      </h1>
      {last && <Feedback turn={last} />}
      {example && example !== last && (
        <section className="fp-recap">
          <span className="fp-kicker">
            {example.kind === "correction"
              ? "Разбор фразы"
              : "Ещё один способ сказать"}
          </span>
          <p lang="en">
            {example.answer} → <strong>{example.better}</strong>
          </p>
        </section>
      )}
      {!!phrases.length && (
        <section className="fp-phrases">
          <span className="fp-kicker">Фраза из разговора</span>
          {phrases.map((t) => (
            <p key={t.slot}>
              <b lang="en">{t.en}</b> — {t.ru}
            </p>
          ))}
        </section>
      )}
      {d.turns.length < 5 && (
        <p className="fp-note">
          Текст ответов доступен 24 часа. Пройденные шаги сохранены.
        </p>
      )}
      <p>
        Следующий шаг —{" "}
        {d.destination?.topic
          ? "вернуться к выбранной ситуации и пройти её с ИИ."
          : d.destination?.mode === "grammar"
            ? "открыть упражнения по грамматике."
            : d.destination?.mode === "listening"
              ? "послушать подкаст и потренировать пересказ."
              : d.destination?.mode === "srs"
                ? "перейти к повторению слов."
                : d.destination?.mode === "learning"
                  ? "продолжить в программе уроков."
                  : "попробовать свободный разговор в разделе «Разговор»."}
      </p>
      <SubscriptionOffer inline onDismiss={onExit} onCatalog={onCatalog} />
      <Transcript dialog={d} />
      <button className="fp-link" onClick={onExit}>
        На главную
      </button>
    </>
  );
}

type Props = {
  initial: Practice;
  destination?: Destination;
  onChange: (d: Practice) => void;
  onExit: () => void;
  onRefresh: () => void;
  onCatalog: () => void;
};
export function FirstPractice({
  initial,
  destination,
  onChange,
  onExit,
  onRefresh,
  onCatalog,
}: Props) {
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [hint, setHint] = useState(0),
    [translate, setTranslate] = useState(false);
  const [text, setText] = useState(""),
    [recording, setRecording] = useState(false);
  const [voice, setVoice] = useState(""),
    [speaking, setSpeaking] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const usedHint = useRef(false);
  const [sending, setSending] = useState(false);
  const [arriving, setArriving] = useState<number>();
  const typing = arriving !== undefined && arriving === dialog?.revision;
  const chat = !!dialog?.prompt;
  const reduced = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mic = useRef<MediaRecorder | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const pending = useRef<{
    revision: number;
    request_id: string;
    answer: string;
    voice: string;
    hinted: boolean;
  }>();
  const latest = useRef<Practice>(initial);
  const alive = useRef(true),
    working = useRef(false);
  const init = useRef<Promise<Dialog>>();
  const seen = useSeen<HTMLDivElement>(dialog ? "first" : undefined, () =>
    signal("demo_visible", dialog?.n || 0),
  );
  const top = useRef<HTMLElement>(null);
  const stopPlayback = useCallback(() => {
    const audio = player.current;
    if (audio) {
      audio.pause();
      URL.revokeObjectURL(audio.src);
      player.current = null;
    }
    setSpeaking(false);
  }, []);
  const cancel = useCallback(() => {
    const r = mic.current;
    if (r) {
      r.onstop = null;
      if (r.state === "recording") r.stop();
      r.stream.getTracks().forEach((t) => t.stop());
      mic.current = null;
    }
    setRecording(false);
    setVoice("");
  }, []);
  const show = useCallback(
    (d: Dialog) => {
      if (!alive.current || d.revision < latest.current.revision) return;
      if (d.n !== latest.current.n || d.revision !== latest.current.revision) {
        setHint(0);
        setTranslate(false);
        stopPlayback();
        if (d.n !== latest.current.n) {
          setText("");
          usedHint.current = false;
          cancel();
          pending.current = undefined;
        }
      }
      latest.current = d;
      setDialog(d);
      onChange(d);
    },
    [onChange, cancel, stopPlayback],
  );
  const failure = (e: unknown) => {
    if (!alive.current) return;
    const code = e instanceof Error ? e.message : "offline";
    setError(
      errors[code] || "Связь прервалась. Проверь соединение и обнови диалог.",
    );
    if (["account", "unavailable", "payment_pending"].includes(code))
      onRefresh();
    if (["stale", "finished"].includes(code))
      void practiceRequest("state", {}).then(show).catch(onRefresh);
  };
  const run = async (task: () => Promise<Dialog>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      show(await task());
    } catch (e) {
      failure(e);
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const state = (action: string, extra: object = {}) =>
    practiceRequest("state", {
      action,
      revision: latest.current.revision,
      ...extra,
    });
  const load = async () => {
    let d = await state("state");
    if (d.pending) return d;
    if (destination && !d.completed) {
      d = await state("prepare", { revision: d.revision, destination });
    }
    if (d.paused && !d.completed)
      d = await state("resume", { revision: d.revision });
    const topic = d.destination?.topic;
    if (topic && !d.started && !d.unavailable) {
      const mapped: Record<string, string> = {
        speaking: "meet",
        introductions: "meet",
        level: "meet",
        dialogues: "travel",
        podcasts: "meet",
      };
      d = await state("start", {
        scene: mapped[topic] || topic,
        revision: d.revision,
      });
    }
    return d;
  };
  useEffect(() => {
    alive.current = true;
    init.current ??= load();
    void init.current.then(show).catch(failure);
    const focus = () => {
      if (document.hidden) {
        cancel();
        stopPlayback();
        return;
      }
      if (!working.current && latest.current.started)
        void state("state").then(show).catch(failure);
    };
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("focus", focus);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", focus);
      window.removeEventListener("focus", focus);
      cancel();
      stopPlayback();
    };
  }, []);
  // Only a newly submitted answer gets a typing beat. Restores and refocus show the current turn immediately.
  useEffect(() => {
    if (arriving === undefined) return;
    const timer = window.setTimeout(() => setArriving(undefined), 760);
    return () => window.clearTimeout(timer);
  }, [arriving]);

  useLayoutEffect(() => {
    const box = top.current;
    if (!box || !dialog) return;
    if (!chat) {
      box.scrollIntoView({ block: "start" });
      if (dialog.completed) box.querySelector("h1")?.focus();
    } else if (box.parentElement) box.parentElement.scrollTop = 0;
  }, [chat, dialog?.started, dialog?.completed]);

  // The keyboard may shrink only the visual viewport in a mobile webview.
  useLayoutEffect(() => {
    const box = top.current,
      view = window.visualViewport;
    if (!chat || !box || !view) return;
    const fit = () => {
      if (view.scale !== 1) return;
      box.style.setProperty("--fp-height", Math.round(view.height) + "px");
      box.toggleAttribute("data-short", view.height < 600);
    };
    fit();
    view.addEventListener("resize", fit);
    return () => {
      view.removeEventListener("resize", fit);
      box.style.removeProperty("--fp-height");
      box.removeAttribute("data-short");
    };
  }, [chat]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [text, recording, voice, sending, typing, chat]);

  useLayoutEffect(() => {
    const el = thread.current;
    if (!chat || !el) return;
    const bottom = () => (el.scrollTop = el.scrollHeight);
    bottom();
    const observer = new ResizeObserver(bottom);
    observer.observe(el);
    return () => observer.disconnect();
  }, [chat]);

  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: reduced() ? "auto" : "smooth",
    });
  }, [dialog?.n, dialog?.difficulty, typing, sending, translate, hint, error]);

  const exit = () => {
    void practiceRequest(
      "state",
      { action: "leave", revision: latest.current.revision },
      true,
    )
      .then(onChange)
      .catch(() => {});
    onExit();
  };
  useBackGuard(true, exit);
  const record = async () => {
    if (recording) {
      mic.current?.stop();
      return;
    }
    if (busy || voice) return;
    stopPlayback();
    setError("");
    let stream: MediaStream | undefined;
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined"
      )
        throw Error();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || document.hidden || mic.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
        "audio/webm",
      ].find((m) => MediaRecorder.isTypeSupported(m));
      const r = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      mic.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      r.onerror = () => {
        cancel();
        setError("Запись прервалась. Ответь текстом.");
      };
      r.onstop = () => {
        r.stream.getTracks().forEach((t) => t.stop());
        if (!alive.current || mic.current !== r) return;
        mic.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: r.mimeType });
        if (!blob.size || blob.size > 720000) {
          setError(errors.format);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (alive.current && !document.hidden)
            setVoice(String(reader.result).split(",")[1]);
        };
        reader.readAsDataURL(blob);
      };
      r.start();
      setRecording(true);
      setTimeout(() => {
        if (r.state === "recording" && mic.current === r) r.stop();
      }, 19000);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      cancel();
      signal(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "demo_mic_denied"
          : "demo_mic_error",
        latest.current.n,
      );
      setError("Микрофон недоступен. Напиши ответ в поле ниже.");
    }
  };
  const listen = async () => {
    if (speaking) return stopPlayback();
    setSpeaking(true);
    setError("");
    const current = latest.current;
    try {
      const blob = await practiceRequest<Blob>("audio", {
        revision: current.revision,
      });
      if (
        !alive.current ||
        latest.current.revision !== current.revision ||
        document.hidden
      ) {
        setSpeaking(false);
        return;
      }
      const audio = new Audio(URL.createObjectURL(blob));
      player.current = audio;
      audio.onended = stopPlayback;
      audio.onerror = stopPlayback;
      await audio.play();
      signal("demo_audio", current.n);
    } catch {
      stopPlayback();
      setError("Озвучка недоступна. Можно читать текст и отвечать.");
    }
  };
  const send = () => {
    if (
      recording ||
      busy ||
      typing ||
      working.current ||
      (!voice && !text.trim())
    )
      return;
    stopPlayback();
    const { revision } = latest.current;
    if (
      !pending.current ||
      pending.current.revision !== revision ||
      pending.current.answer !== text ||
      pending.current.voice !== voice
    )
      pending.current = {
        revision,
        request_id: unique(),
        answer: voice ? "" : text,
        voice,
        hinted: usedHint.current,
      };
    const request = pending.current;
    setSending(true);
    void run(async () => {
      const next = await practiceRequest("answer", request);
      if (
        alive.current &&
        next.prompt &&
        next.n === latest.current.n + 1 &&
        !reduced()
      )
        setArriving(next.revision);
      return next;
    }).finally(() => {
      if (alive.current) setSending(false);
    });
  };
  const d = dialog;
  const q = d?.prompt;
  const help = (level: 1 | 2) => {
    if (!d) return;
    if (!usedHint.current) signal("demo_hint", d.n);
    usedHint.current = true;
    setHint(hint === level ? 0 : level);
  };
  const waiting = sending || typing;
  const start = (scene: string) => void run(() => state("start", { scene }));
  return (
    <main className={chat ? "fp fp-conversation" : "fp"} ref={top}>
      <div className="fp-row fp-top">
        <span className="fp-kicker">
          {chat && (
            <Icon name={partners[d?.scene || ""]?.[1] || "message-circle"} />
          )}{" "}
          {d?.title || "English Tutor"}
        </span>
        <button className="fp-link" onClick={exit}>
          {!d?.started ? "Пропустить" : "На главную"}{" "}
          <Icon name="arrow-right" size={16} />
        </button>
      </div>
      {d && (
        <div ref={seen} className="fp-seen">
          {d.started ? (
            <>
              <div className="fp-rail" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((i) => (
                  <i
                    key={i}
                    className={
                      i <= d.n
                        ? "filled"
                        : chat && i === d.n + 1
                          ? "fp-live"
                          : ""
                    }
                  />
                ))}
              </div>
              <div className="fp-row fp-note">
                {chat && <b>Фраза {d.n + 1} из 5</b>}
                <span>Ответов {d.n} из 5</span>
              </div>
            </>
          ) : (
            <h1>Попробуем поговорить по-английски?</h1>
          )}
        </div>
      )}
      {error && !chat && (
        <div role="alert" className="fp-error">
          {error}{" "}
          <button
            disabled={busy}
            onClick={() => void run(() => (d ? state("state") : load()))}
          >
            Обновить
          </button>
        </div>
      )}
      {!d && !error && <p role="status">Открываем знакомство…</p>}
      {d?.pending ? (
        <button className="fp-secondary" onClick={onExit}>
          Проверить оплату
        </button>
      ) : d?.completed ? (
        <Result dialog={d} onExit={exit} onCatalog={onCatalog} />
      ) : d?.unavailable ? (
        <>
          <p>Разговоры временно недоступны. Осталось ответов — {5 - d.n}.</p>
          <button className="fp-secondary" onClick={() => void run(load)}>
            Попробовать снова
          </button>
        </>
      ) : d && !d.started ? (
        <section className="fp-start">
          <p>
            5 твоих ответов бесплатно. Можно голосом или текстом. Карта не
            нужна.
          </p>
          {d.destination && d.destination.mode !== "speaking" && (
            <p className="fp-note">
              Сначала можно попробовать короткий разговор. После оплаты откроем
              выбранный раздел.
            </p>
          )}
          <div className="fp-list">
            {situations.map(([key, title, task, icon]) => (
              <button key={key} disabled={busy} onClick={() => start(key)}>
                <span className="fp-symbol">
                  <Icon name={icon} size={23} />
                </span>
                <span>
                  <b>{title}</b>
                  <small>{task}</small>
                </span>
                <Icon name="chevron-right" size={18} />
              </button>
            ))}
          </div>
          <Button
            fullWidth
            size="lg"
            disabled={busy}
            onClick={() => start("coffee")}
          >
            Заказать кофе
          </Button>
        </section>
      ) : d && q ? (
        <section className="fp-chat" aria-label="Разговор">
          <div
            className="fp-thread"
            role="log"
            aria-label="История диалога"
            aria-relevant="additions"
            tabIndex={0}
            ref={thread}
          >
            {d.turns.length < d.n && (
              <p className="fp-note">
                Прошлые реплики уже удалены. Продолжим с этого шага.
              </p>
            )}
            {d.turns.map((turn) => (
              <ChatTurn key={turn.slot} turn={turn} />
            ))}
            {typing ? (
              <Typing>
                {(partners[d.scene || ""]?.[0] || "Собеседник") + " печатает"}
              </Typing>
            ) : (
              <article
                className="fp-exchange fp-current"
                key={"question-" + d.n}
              >
                <Speaker scene={d.scene} slot={d.n + 1} />
                {sending ? (
                  <>
                    <div className="fp-bubble" lang="en">
                      {q.en}
                    </div>
                    <div className="fp-mine">
                      {voice ? "Голосовой ответ" : text}
                    </div>
                    <Typing>Репетитор разбирает ответ</Typing>
                  </>
                ) : (
                  <div className="fp-question">
                    <h2 lang="en">{q.en}</h2>
                    <p>{q.task}</p>
                    {translate && <p className="fp-translation">{q.ru}</p>}
                    <div className="fp-tools">
                      <button
                        disabled={busy || recording}
                        onClick={() => void listen()}
                      >
                        <Icon name="volume-2" size={17} />
                        {speaking ? "Стоп" : "Слушать"}
                      </button>
                      <button
                        aria-pressed={translate}
                        onClick={() => {
                          if (!translate) signal("demo_translate", d.n);
                          setTranslate(!translate);
                        }}
                      >
                        <Icon name="languages" size={16} />
                        Перевод
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )}
            {!waiting && hint > 0 && (
              <div className="fp-hint">
                <div className="fp-row">
                  <b>{hint === 1 ? "Опорные слова" : "Пример ответа"}</b>
                  <button
                    aria-label="Закрыть подсказку"
                    onClick={() => setHint(0)}
                  >
                    <Icon name="x" size={18} />
                  </button>
                </div>
                {hint === 1 ? (
                  <>
                    <p>{q.hint}</p>
                    <button onClick={() => help(2)}>Показать пример</button>
                  </>
                ) : (
                  <>
                    <p lang="en">{q.example}</p>
                    <button
                      disabled={!!voice || recording || busy}
                      onClick={() => {
                        setText(q.example);
                        setHint(0);
                        input.current?.focus({ preventScroll: true });
                      }}
                    >
                      {text.trim()
                        ? "Заменить мой текст"
                        : "Вставить и изменить"}
                    </button>
                  </>
                )}
              </div>
            )}
            {error && (
              <div role="alert" className="fp-error">
                {error}{" "}
                <button
                  disabled={busy}
                  onClick={() => void run(() => state("state"))}
                >
                  Обновить
                </button>
              </div>
            )}
          </div>
          <div className="fp-compose">
            <div className="fp-row fp-choices">
              <b>
                {waiting
                  ? "Диалог продолжается…"
                  : recording
                    ? "Запись…"
                    : voice
                      ? "Твой ответ"
                      : "Твоя очередь"}
              </b>
              {!voice && !recording && !waiting && (
                <div>
                  <button
                    title="Не знаю, что сказать"
                    aria-expanded={hint === 1}
                    disabled={busy}
                    onClick={() => help(1)}
                  >
                    <Icon name="lightbulb" size={16} />
                    Подсказка
                  </button>
                  <button
                    disabled={busy}
                    aria-expanded={hint === 2}
                    onClick={() => help(2)}
                  >
                    Пример
                  </button>
                </div>
              )}
            </div>
            <form
              className="fp-input"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              {!waiting && (voice || recording) ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      cancel();
                      signal("demo_record_cancel", d.n);
                    }}
                    disabled={busy}
                  >
                    Отмена
                  </button>
                  {recording ? (
                    <button
                      className="fp-recording"
                      type="button"
                      onClick={() => void record()}
                    >
                      Остановить запись
                    </button>
                  ) : (
                    <span>Запись готова</span>
                  )}
                </>
              ) : (
                <>
                  <textarea
                    ref={input}
                    disabled={busy || waiting}
                    value={waiting ? "" : text}
                    rows={1}
                    maxLength={300}
                    placeholder={waiting ? "" : "Напиши свой ответ"}
                    aria-label="Твой ответ"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        send();
                      }
                    }}
                  />
                  {!waiting && !text.trim() && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label="Записать голос"
                      onClick={() => void record()}
                    >
                      <Icon name="mic" />
                    </button>
                  )}
                </>
              )}
              {!recording && (
                <button
                  className="fp-send"
                  type="submit"
                  aria-label="Отправить"
                  disabled={busy || waiting || (!text.trim() && !voice)}
                >
                  <Icon name="arrow-up" size={23} />
                </button>
              )}
            </form>
            <div className="fp-row fp-tools fp-levels">
              {(["A1", "A2", "B1"] as const).map((v, i) => (
                <button
                  key={v}
                  disabled={busy || typing || recording || d.difficulty === v}
                  aria-pressed={d.difficulty === v}
                  onClick={() =>
                    void run(() => state("difficulty", { difficulty: v }))
                  }
                >
                  {["Попроще", "Средне", "Посложнее"][i]}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}
      {chat && d?.n === 0 && (
        <p className="fp-note fp-privacy">
          Используй вымышленные данные. Текст доступен 24 часа, запись не
          сохраняем.
        </p>
      )}
      {!d?.completed && !d?.pending && (
        <button
          className="fp-ready"
          disabled={busy || recording}
          onClick={() => requestSubscription("demo_early")}
        >
          Уже готов заниматься → <strong>Условия подписки</strong>
        </button>
      )}
    </main>
  );
}
