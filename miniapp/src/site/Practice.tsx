import { useState, useRef } from "react";
import { Listen, Recorder } from "./Audio";
import { ymReachGoal } from "../metrika";
import { practiceLink } from "./routes";
import type { Level } from "../tutorSettings";

export type Prompt = {
  question: string;
  task: string;
  sample: string;
  hint: string;
  rule: string;
  reply?: string;
  check: RegExp;
};
export function useDemo(exercise: string, level: string) {
  const started = useRef(false),
    attempted = useRef(false);
  function track(name: string) {
    ymReachGoal(name, { exercise, level });
  }
  function start() {
    if (!started.current) {
      started.current = true;
      track("demo_start");
    }
  }
  function attempt() {
    start();
    if (!attempted.current) {
      attempted.current = true;
      track("demo_attempt");
    }
    track("demo_feedback");
  }
  return {
    start,
    attempt,
    repeat: () => track("demo_retry"),
    select: () => track("scenario_select"),
  };
}
export function Practice({
  id,
  level,
  step = 0,
  prompt,
  reverse = false,
}: {
  id: string;
  level: Level;
  step?: number;
  prompt: Prompt;
  reverse?: boolean;
}) {
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState("");
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const demo = useDemo(id, level);
  function retry() {
    demo.repeat();
    setAttempt((n) => n + 1);
    setFeedback("");
    setAnswer("");
    input.current?.focus();
  }
  return (
    <div
      className="guide-paper practice"
      onInput={demo.start}
      onClick={(e) => {
        if ((e.target as Element).closest("button,summary")) demo.start();
      }}
    >
      <span className="guide-kicker">Твоя реплика · {level}</span>
      <h2 lang="en">{prompt.question}</h2>
      <Listen text={prompt.question} />
      <p>{prompt.task}</p>
      <details>
        <summary>Подсказка</summary>
        {prompt.hint}
      </details>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!answer.trim()) return;
          demo.attempt();
          setFeedback(
            prompt.check.test(answer.trim().replace(/’/g, "'"))
              ? "Нужная конструкция есть."
              : "Проверь ключевую конструкцию.",
          );
        }}
      >
        <label>
          Ответ по-английски
          <textarea
            ref={input}
            lang="en"
            value={answer}
            maxLength={350}
            rows={2}
            placeholder="Type your answer…"
            onChange={(e) => {
              setAnswer(e.target.value);
              setFeedback("");
            }}
          />
        </label>
        <button
          className="lp-btn lp-btn--primary lp-btn--md"
          disabled={!answer.trim() || !!feedback}
        >
          Сравнить с образцом
        </button>
      </form>
      <Recorder
        key={attempt}
        onAttempt={() => {
          demo.attempt();
          setFeedback("Прослушай запись и сравни фразу.");
        }}
      />
      <div aria-live="polite">
        {feedback && (
          <div className="guide-feedback">
            <b>{feedback}</b>
            <p lang="en">{prompt.sample}</p>
            <Listen text={prompt.sample} />
            <p>{prompt.rule}</p>
            {prompt.reply && (
              <>
                <strong>Ответ собеседника на пример</strong>
                <p lang="en">{prompt.reply}</p>
                <Listen text={prompt.reply} />
              </>
            )}
            <button onClick={retry}>Попробовать ещё раз</button>
          </div>
        )}
      </div>
      <small>
        Здесь текст проверяется только по шаблону. Озвучка в браузере. Свободный
        разговор с ИИ доступен после входа по подписке.
      </small>
      <a
        className="guide-link"
        onClick={demo.select}
        href={practiceLink(id, level, step, reverse)}
      >
        Продолжить этот разговор с ИИ →
      </a>
    </div>
  );
}
export const evening: Prompt[] = [
  {
    question: "What do you usually do after work?",
    task: "Расскажи об одном привычном занятии. Начни с I usually.",
    sample: "I usually take a walk after work.",
    hint: "take a walk — прогуляться, cook dinner — готовить ужин.",
    rule: "Для привычки подойдёт Present Simple. Ставь usually между I и основным глаголом, без am.",
    check: /^i usually (?!am\b|[a-z]+ing\b)[a-z]+\b/i,
  },
  {
    question: "How does that help you unwind?",
    task: "Объясни, почему это помогает отдохнуть. Используй because.",
    sample: "It helps me unwind because I can leave my phone at home.",
    hint: "unwind — расслабиться. После because назови причину.",
    rule: "После because нужна целая мысль, например I can switch off.",
    check: /\bbecause\s+\w+\s+\w+/i,
  },
];
