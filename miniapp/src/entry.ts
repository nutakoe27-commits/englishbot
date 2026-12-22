import { isAppMode } from "./appMode";
import {
  lessonFrom,
  topics,
  pages,
  practiceLink,
  type Lesson,
} from "./site/routes";

const modes = ["speaking", "grammar", "learning", "listening", "level", "srs"];
const savedKeys = [
  "et_pay_intent",
  "et_level_intent",
  "et_schools_intent",
  "et_app_intent",
];
export const clearIntent = () => {
  try {
    for (const key of savedKeys) {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    }
    localStorage.removeItem("et_school_code");
  } catch {
    /* restricted storage */
  }
};
export type Entry = ReturnType<typeof resolveEntry>;
export function resolveEntry(url: URL, installed: boolean, start = "") {
  const p = url.searchParams;
  const raw = url.pathname.replace(/\/+$/, "") || "/";
  const alias = raw.replace(/\.html$/, "");
  const path =
    raw === "/index.html"
      ? "/"
      : pages[alias] || alias === "/app" || alias === "/subscribe"
        ? alias
        : raw;
  const payment = /^[1-9]\d{0,14}$/.test(p.get("payment_id") || "")
    ? p.get("payment_id")!
    : "";
  const schools = path === "/schools" || !!(payment && p.get("org") === "1");
  const rawBattle =
    start || p.get("battle")?.replace(/^(\d+)/, "battle_$1") || "";
  const match = /^battle_([1-9]\d{0,13})(?:_([ab]))?$/.exec(rawBattle);
  const battle = match
    ? {
        id: Number(match[1]),
        side: match[2] === "b" ? ("b" as const) : ("a" as const),
      }
    : null;
  const code = (p.get("promo") || "").trim();
  const promo = /^[a-zA-Zа-яёА-ЯЁ0-9_-]{1,100}$/.test(code) ? code : "";
  const invite = (p.get("school") || "").trim();
  const school = /^[a-zA-Z0-9_-]{1,128}$/.test(invite) ? invite : "";
  const subscribe =
    path === "/subscribe" ||
    p.get("subscribe") === "1" ||
    start === "subscribe";
  const requested = p.get("mode") || start;
  const shortcut = installed && pages[path] ? path.split("/").pop() || "" : "";
  const lesson =
    installed && path === "/level"
      ? undefined
      : lessonFrom(
          path === "/app"
            ? p
            : new URLSearchParams({
                lesson: shortcut in topics ? shortcut : "",
              }),
        );
  const mode =
    path === "/podcasts" && installed
      ? "listening"
      : lesson
        ? "speaking"
        : modes.includes(requested)
          ? requested
          : installed && path === "/level"
            ? "level"
            : null;
  const study =
    !schools &&
    ((installed && !!pages[path]) ||
      !!(payment || subscribe || promo || school || mode || battle) ||
      path === "/app");
  return {
    path: schools ? "/schools" : study ? "/app" : path,
    installed,
    study,
    school,
    promo,
    subscribe: !payment && subscribe,
    payment,
    battle: !payment ? battle : null,
    mode: payment ? null : mode,
    lesson: payment || mode !== "speaking" ? undefined : lesson,
    connect: schools && p.get("connect") === "1",
    fromLevel: !!(lesson && p.get("from") === "level"),
  };
}

// Save only at the point of leaving for an identity provider. No user-supplied return URL.
export function saveIntent(entry: Entry) {
  clearIntent();
  const key = entry.connect
    ? "et_schools_intent"
    : entry.path === "/level"
      ? "et_level_intent"
      : entry.subscribe
        ? "et_pay_intent"
        : "et_app_intent";
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), entry }));
  } catch {
    /* optional */
  }
}
export function resumeIntent(installed = isAppMode()) {
  try {
    for (const key of savedKeys) {
      const raw = sessionStorage.getItem(key);
      if (!raw) continue;
      const { at, entry: e } = JSON.parse(raw);
      if (
        !Number.isFinite(at) ||
        at > Date.now() ||
        Date.now() - at > 15 * 60_000
      )
        continue;
      const u = new URL(
        e.path === "/schools"
          ? "/schools"
          : e.path === "/level"
            ? "/level"
            : "/app",
        location.origin,
      );
      const p = u.searchParams;
      if (e.connect) p.set("connect", "1");
      if (e.fromLevel) p.set("from", "level");
      if (e.subscribe) p.set("subscribe", "1");
      if (e.mode) p.set("mode", e.mode);
      if (e.payment) p.set("payment_id", e.payment);
      if (e.school) p.set("school", e.school);
      if (e.promo) p.set("promo", e.promo);
      if (e.battle) p.set("battle", e.battle.id + "_" + e.battle.side);
      if (e.lesson) {
        p.set("lesson", e.lesson.id);
        p.set("step", e.lesson.step);
        p.set("level", e.lesson.level);
        if (e.lesson.reverse) p.set("role", "partner");
      }
      return resolveEntry(u, installed);
    }
  } catch {
    /* damaged or disabled storage */
  } finally {
    clearIntent();
  }
}

// Only allowlisted, non-sensitive lesson parameters survive a login form reload.
// Never persist arbitrary URLs, payment references, invite codes or the answer.
const resumeKey = "et_checkout_lesson";
export function lessonUrl(lesson: Lesson) {
  return practiceLink(lesson.id, lesson.level, lesson.step, lesson.reverse);
}
export function readLesson(value: unknown) {
  try {
    const data = JSON.parse(String(value));
    const age = Date.now() - data.at;
    if (age >= 0 && age < 900000)
      return lessonFrom(new URLSearchParams(data.query));
  } catch {
    /* no usable return */
  }
}
export function lessonState(lesson: Lesson) {
  return JSON.stringify({
    at: Date.now(),
    query: lessonUrl(lesson).split("?")[1],
  });
}
export function rememberCheckout(lesson?: Lesson) {
  try {
    if (lesson) sessionStorage.setItem(resumeKey, lessonState(lesson));
    else sessionStorage.removeItem(resumeKey);
  } catch {
    /* this tab cannot keep a return */
  }
}
export function checkoutLesson() {
  try {
    return readLesson(sessionStorage.getItem(resumeKey));
  } catch {
    return undefined;
  } finally {
    rememberCheckout();
  }
}
