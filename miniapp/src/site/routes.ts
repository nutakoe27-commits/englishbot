import type { Level } from "../tutorSettings";

export const pages: Record<string, [string, string]> = {
  "/": [
    "ИИ-репетитор по английскому с разбором ошибок на русском",
    "Попробуй разговор на английском, посмотри разбор I am agree и подбери занятие по уровню. Голос, чат, подкасты и интервальное повторение.",
  ],
  "/speaking": [
    "Разговорный английский с ИИ",
    "Послушай вопрос о планах после работы, запиши ответ или напечатай фразу. Сравни с образцом и продолжи беседу с ИИ.",
  ],
  "/level": [
    "Тест на уровень английского языка онлайн",
    "Проверь грамматику и словарный запас в 26 заданиях. Узнай примерный уровень CEFR и попробуй разговорное упражнение.",
  ],
  "/android": [
    "Английский с ИИ на Android",
    "Как установить English Tutor из RuStore, добавить веб-версию на главный экран и начать заниматься в браузере.",
  ],
  "/speaking/interview": [
    "Собеседование на английском",
    "Пройди три вопроса на английском от Tell me about yourself до результата проекта. Ответы двух уровней, перевод и репетиция интервью.",
  ],
  "/speaking/travel": [
    "Английский для путешествий",
    "Уточни время автобуса из аэропорта, договорись о позднем заселении и задай вопрос в кафе. Слушай и отвечай по-английски.",
  ],
  "/dialogues": [
    "Диалоги на английском для начинающих",
    "Выбери ситуацию и уровень, послушай диалог с переводом на русский. Скрой одну роль и попробуй ответить самостоятельно.",
  ],
  "/dialogues/shop": [
    "Диалог в магазине на английском",
    "Спроси размер и цену куртки, попробуй примерить её или найти в другом магазине. Тренируй обе роли с переводом и подсказками.",
  ],
  "/dialogues/airport": [
    "Диалог в аэропорту на английском",
    "Пройди регистрацию на рейс по-английски. Потренируй разницу между aisle и window seat, попроси повторить вопрос и уточни номер выхода.",
  ],
  "/schools": [
    "English Tutor для школ английского языка",
    "Разговорная практика между уроками. Рассчитай стоимость мест для школы, посмотри кабинет преподавателя и условия подключения.",
  ],
};
export const storeUrl =
  "https://www.rustore.ru/catalog/app/ru.krichigindocs.englishbot.twa";
export const publicLinks = [
  { label: "Практика", href: "/speaking" },
  { label: "Тест уровня", href: "/level" },
  { label: "Приложение", href: "/android" },
  { label: "Для школ", href: "/schools" },
];
export type Lesson = {
  id: string;
  level: Level;
  step: number;
  reverse: boolean;
};
export const topics: Record<
  string,
  { title: string; role: string; partner?: string; next?: string[] }
> = {
  speaking: {
    title: "После работы",
    role: "friend asking about evening routines after work",
    next: [
      "friend asking about evening routines after work",
      "friend asking why a hobby helps you relax after work",
    ],
  },
  interview: {
    title: "Собеседование",
    role: "book club interviewer",
    next: [
      "book club interviewer asking the candidate for a short introduction",
      "book club interviewer asking about past experience organising events",
      "interviewer asking about results of a book club event",
    ],
  },
  travel: {
    title: "Путешествие",
    role: "hotel shuttle driver",
    next: [
      "airport shuttle driver discussing pickup time and place",
      "hotel clerk arranging a late check-in after nine",
      "cafe host closing the kitchen soon",
    ],
  },
  dialogues: {
    title: "Поездка на такси",
    role: "taxi driver asking which station and entrance to drive to",
  },
  shop: {
    title: "В магазине",
    role: "clothing store assistant",
    partner: "customer looking for size six shoes and trying another pair",
    next: [
      "shop assistant helping a customer find a medium jacket",
      "shop assistant selling a blue jacket for forty pounds",
      "shop assistant checking another store for a medium jacket",
      "shoe shop customer looking for size six shoes",
    ],
  },
  airport: {
    title: "В аэропорту",
    role: "airline check-in agent",
    next: [
      "airline agent offering aisle seats and checking bags",
      "airline agent booking a window seat and giving gate directions",
      "check-in agent repeating questions about baggage slowly",
    ],
  },
  level: {
    title: "Знакомство",
    role: "new classmate asking about interests and daily routines",
  },
};
export function lessonFrom(p: URLSearchParams): Lesson | undefined {
  const id = p.get("lesson") || "";
  if (!Object.hasOwnProperty.call(topics, id)) return;
  const level = p.get("level") || "";
  const step = Number(p.get("step"));
  return {
    id,
    level: /^(A[12]|B[12]|C1)$/.test(level) ? (level as Level) : "A2",
    step:
      Number.isInteger(step) &&
      step >= 0 &&
      step < (topics[id].next?.length || 1)
        ? step
        : 0,
    reverse: p.get("role") === "partner" && !!topics[id].partner,
  };
}
export function practiceLink(
  id: string,
  level: string,
  step = 0,
  reverse = false,
) {
  return (
    "/app?" +
    new URLSearchParams({
      lesson: id,
      level,
      step: String(step),
      role: reverse ? "partner" : "learner",
    })
  );
}
