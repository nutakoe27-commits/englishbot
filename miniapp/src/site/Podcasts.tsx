import { useState } from "react";
import { Listen } from "./Audio";
import { Practice, type Prompt } from "./Practice";
import type { Level } from "../tutorSettings";
import { pages } from "./routes";
import { ymReachGoal } from "../metrika";

type Episode = {
  level: Level;
  name: string;
  script: string;
  phrases: string[];
  question: string;
  options: string[];
  answer: number;
  why: string;
  prompt: Prompt;
};
export const episodes: Episode[] = [
  {
    level: "A1",
    name: "The red bike",
    script:
      "I walk to the bakery every morning. There is a red bike by the door. Is it the baker's bike? No. It's my sister's. She works there on Saturdays. Today she gives me a warm roll for the walk home.",
    phrases: ["by the door — у двери", "a warm roll — тёплая булочка"],
    question: "Whose bike is it?",
    options: ["The baker's", "The sister's", "The neighbour's"],
    answer: 1,
    why: "It's my sister's — велосипед принадлежит сестре.",
    prompt: {
      question: "Where is the red bike?",
      task: "Перескажи начало истории. Скажи, где стоит велосипед и чей он.",
      hint: "by the door — у двери.",
      sample:
        "The red bike is by the door. It belongs to the speaker's sister.",
      rule: "Проверь место по двум опорным словам — bike и by the door. Владельца назови во втором предложении.",
      check: /bike.*by the door/is,
    },
  },
  {
    level: "A2",
    name: "A rainy wait",
    script:
      "On Monday my bus was twenty minutes late. It started to rain, and I had left my coat at home. A woman at the bus stop lent me her spare umbrella. We took the same bus, so I gave it back when we got on. Now I always carry a small umbrella in my bag.",
    phrases: ["a spare umbrella — запасной зонт", "gave it back — вернул его"],
    question: "When did the speaker return the umbrella?",
    options: ["At the office", "The next morning", "When they got on the bus"],
    answer: 2,
    why: "When we got on означает «когда мы сели в автобус».",
    prompt: {
      question: "Why did the speaker borrow an umbrella?",
      task: "Перескажи случай в первом лице, объясни причину с because.",
      hint: "borrow — взять на время, lend — дать на время.",
      sample:
        "I borrowed an umbrella because it started to rain. I gave it back on the bus.",
      rule: "Ищем borrowed и причину после because. Для прошедшего времени подойдёт started.",
      check: /borrowed .*because \w+ \w+/is,
    },
  },
  {
    level: "B1",
    name: "A library of things",
    script:
      "Most people visit our library for books. Last month I went there for a drill. The librarian had noticed how often neighbours bought tools they only used once. She set up a shelf where anyone with a library card could borrow one. A week later a retired carpenter offered to run repair evenings. Now the longest queue is for advice, not equipment.",
    phrases: [
      "a drill — дрель",
      "set up — организовала",
      "run repair evenings — проводить встречи по ремонту",
    ],
    question: "Why did the librarian start lending tools?",
    options: [
      "People rarely reused them",
      "She needed a job",
      "The books were damaged",
    ],
    answer: 0,
    why: "They only used once — многие покупали инструмент ради одного раза.",
    prompt: {
      question: "What changed at the library?",
      task: "Перескажи идею библиотекаря и её последствие с помощью so.",
      hint: "borrow tools — брать инструменты на время.",
      sample:
        "People needed tools, so the library started lending them. A carpenter offered advice.",
      rule: "Ищем tools и следствие после so. Сначала назови причину.",
      check: /tools.*\bso \w+ \w+/is,
    },
  },
  {
    level: "B2",
    name: "A street on Sundays",
    script:
      "When our high street closed to traffic on Sundays, some shopkeepers expected to lose customers. Instead, families stayed longer and the cafés filled up. Deliveries were another matter. With nowhere to unload, suppliers began arriving before dawn, waking the neighbours. After a month the council introduced an hour of access for vans. The compromise gave residents a quiet morning and left the street free for lunch.",
    phrases: [
      "another matter — отдельная проблема",
      "before dawn — до рассвета",
      "an hour of access — час на проезд",
    ],
    question: "What did the council change?",
    options: [
      "It closed the cafés",
      "It set aside time for vans",
      "It cancelled the project",
    ],
    answer: 1,
    why: "An hour of access for vans — фургонам выделили час на проезд.",
    prompt: {
      question: "Did the new rule work for everyone?",
      task: "Сопоставь выгоду и неудобство, начав с Although.",
      hint: "although — хотя, deliveries — поставки.",
      sample:
        "Although cafés gained customers, deliveries became difficult. The council reserved an hour for vans.",
      rule: "Ищем Although в начале и запятую перед основной мыслью. Проверь, упомянул ли ты компромисс.",
      check: /^although [^,]+, \w+ \w+/i,
    },
  },
  {
    level: "C1",
    name: "Room for silence",
    script:
      "Our museum tried removing the labels from a single gallery for one afternoon. Visitors spent longer looking at each painting, yet several left feeling excluded. Without a date or a name, they couldn't place what they saw. Rather than declare the experiment a success on the strength of viewing time alone, the curator put the labels behind small hinged panels. Visitors could now decide when to interrupt their first impression with someone else's interpretation.",
    phrases: [
      "place what they saw — понять контекст увиденного",
      "on the strength of — на основании",
      "hinged panels — откидные панели",
    ],
    question: "Why hide labels behind panels?",
    options: [
      "To give visitors a choice",
      "To reduce costs",
      "To change the dates",
    ],
    answer: 0,
    why: "Visitors could now decide when — момент знакомства с контекстом выбирает сам посетитель.",
    prompt: {
      question: "Was viewing time a fair measure of success?",
      task: "Перескажи эксперимент и оговорку к выводу с помощью yet.",
      hint: "feel excluded — чувствовать себя чужим.",
      sample:
        "Visitors looked longer, yet some felt excluded. Hinged panels gave them a choice.",
      rule: "Ищем запятую и yet между двумя самостоятельными мыслями. Объясни и изменение в зале.",
      check: /, yet \w+ \w+/i,
    },
  },
];
function Quiz({ episode: e }: { episode: Episode }) {
  const [picked, set] = useState<number>();
  return (
    <section className="guide-paper">
      <span className="guide-kicker">Проверь понимание</span>
      <h2 lang="en">{e.question}</h2>
      <div className="guide-actions">
        {e.options.map((option, i) => (
          <button
            key={option}
            aria-pressed={i === picked}
            onClick={() => {
              set(i);
              ymReachGoal("podcast_check", {
                exercise: "podcasts",
                level: e.level,
              });
            }}
          >
            {option}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {picked !== undefined && (
          <p>
            <strong>
              {picked === e.answer ? "Верно!" : "Послушай ещё раз."}
            </strong>{" "}
            {e.why}
          </p>
        )}
      </div>
    </section>
  );
}
export function Podcasts() {
  const [index, choose] = useState(0);
  const episode = episodes[index];
  return (
    <>
      <div className="guide-hero">
        <div>
          <span className="guide-kicker">Аудирование · A1 — C1</span>
          <h1 className="lp-h1">{pages["/podcasts"][0]}</h1>
          <p>
            Выбери уровень. Сначала послушай историю без текста, затем проверь
            детали и перескажи её вслух. Это авторские миниатюры с озвучкой
            английским голосом браузера.
          </p>
          <div className="guide-actions">
            {episodes.map((e, i) => (
              <button
                key={e.level}
                aria-pressed={i === index}
                onClick={() => {
                  choose(i);
                  ymReachGoal("scenario_select", {
                    exercise: "podcasts",
                    level: e.level,
                  });
                }}
              >
                {e.level}
              </button>
            ))}
          </div>
          <h2 lang="en">{episode.name}</h2>
          <Listen player text={episode.script} />
          <details key={index}>
            <summary>Расшифровка и фразы</summary>
            <p lang="en">{episode.script}</p>
            <ul>
              {episode.phrases.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        </div>
        <Quiz key={index} episode={episode} />
      </div>
      <section className="guide-copy">
        <h2>Попробуй пересказать</h2>
        <Practice
          key={index}
          step={index}
          id="podcasts"
          prompt={episode.prompt}
          level={episode.level}
        />
        <a className="guide-link" href="/dialogues">
          Потренировать диалог →
        </a>
        <a className="guide-link" href="/level">
          Проверить уровень →
        </a>
      </section>
    </>
  );
}
