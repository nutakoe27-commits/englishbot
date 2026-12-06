import { createContext, useEffect, useState } from "react";

export const sectionNames = { speaking: "Разговор", listening: "Слушание", grammar: "Грамматика" };
export type Section = keyof typeof sectionNames;
type Availability = Record<Section, boolean>;
export const TrainingAvailability = createContext<Availability | null>(null);

export function useTrainingAvailability() {
  const [flags, setFlags] = useState<Availability | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const base = import.meta.env.VITE_API_BASE || "https://api-english.krichigindocs.ru";
        const response = await fetch(base + "/api/training/availability", {cache: "no-store", signal: controller.signal});
        if (response.ok) setFlags(await response.json());
      } catch { /* The server also checks every new training request. */ }
      finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return flags;
}

export function SectionNotice({section, onExit, lesson = false}: {section: Section; onExit: () => void; lesson?: boolean}) {
  return <section className="learn-panel learn-course-notice">
    <h2>{sectionNames[section]}</h2>
    <p role="status">Временно недоступно. {lesson ? "К этому этапу можно вернуться позже." : "Попробуй другой тренажёр."}</p>
    <button className="learn-secondary" onClick={onExit}>{lesson ? "К программе" : "На главную"}</button>
  </section>;
}
