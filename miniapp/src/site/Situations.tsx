import { useState } from "react";
import { Listen } from "./Audio";
import { Practice } from "./Practice";
import { pages, topics } from "./routes";
import { scenes, type Scene } from "./scenes";
import { ymReachGoal } from "../metrika";

export function Related({ paths }: { paths: string[] }) {
  return (
    <nav aria-label="Следующая практика" className="guide-more">
      {Array.from(new Set(paths)).map((path) => (
        <a key={path} href={path}>
          {pages[path][0]} →
        </a>
      ))}
    </nav>
  );
}
function Catalogue() {
  const [level, filter] = useState("");
  const paths = Object.keys(pages).filter((p) => p.startsWith("/dialogues/"));
  const entries = paths.map((path) => {
    const id = path.split("/")[2];
    return {
      id,
      path,
      levels: new Set(scenes[id].tasks.map((t) => String(t.level))),
    };
  });
  return (
    <section className="guide-catalog" id="catalog">
      <h2>Выбери ситуацию</h2>
      <div className="guide-actions">
        {["", ...new Set(entries.flatMap((e) => Array.from(e.levels)))].map(
          (item) => (
            <button
              key={item}
              aria-pressed={level === item}
              onClick={() => filter(item)}
            >
              {item || "Все уровни"}
            </button>
          ),
        )}
      </div>
      <div className="scene-list">
        {entries
          .filter((e) => !level || e.levels.has(level))
          .map(({ path, id, levels }) => (
            <a
              href={path + (level ? "#" + level : "")}
              key={id}
              className="guide-paper"
              onClick={() =>
                ymReachGoal("scenario_select", { exercise: id, level })
              }
            >
              <span className="guide-kicker">{[...levels].join(" · ")}</span>
              <strong>{topics[id].title} →</strong>
              <p>
                {
                  scenes[id].tasks.find((t) => !level || t.level === level)
                    ?.question
                }
              </p>
            </a>
          ))}
      </div>
    </section>
  );
}
function Dialogue({ scene }: { scene: Scene }) {
  const [hide, change] = useState(-1);
  const [translation, toggle] = useState(true);
  return (
    <section className="guide-copy">
      <h2>Диалог с переводом</h2>
      <p>
        Скрой слова одной роли. Ответь вслух на паузе и открой реплику для
        сравнения.
      </p>
      <Listen
        player
        text={scene.lines
          .filter((_, i) => i % 2 !== hide)
          .map((l) => l[0])
          .join(" ")}
      />
      <div className="guide-actions">
        {scene.roles.map((role, i) => (
          <button
            key={role}
            aria-pressed={hide === i}
            onClick={() => change(hide === i ? -1 : i)}
          >
            {hide === i ? "Показать" : "Скрыть"} · {role}
          </button>
        ))}
        <button
          aria-pressed={!translation}
          onClick={() => toggle(!translation)}
        >
          {translation ? "Скрыть" : "Показать"} перевод
        </button>
      </div>
      <ol key={hide} className="dialogue">
        {scene.lines.map(([en, ru], i) => {
          const line = (
            <>
              <b lang="en">{en}</b>
              {translation && <span>{ru}</span>}
              <Listen text={en} />
            </>
          );
          return (
            <li key={i}>
              <span className="guide-kicker">{scene.roles[i % 2]}</span>
              {i % 2 === hide ? (
                <details>
                  <summary>Твоя очередь · Сверить ответ</summary>
                  {line}
                </details>
              ) : (
                line
              )}
            </li>
          );
        })}
      </ol>
      <h2>Фразы для разговора</h2>
      {scene.tips.map(([phrase, note]) => (
        <p key={phrase}>
          <b lang="en">{phrase}</b> {note}
        </p>
      ))}
      <h2>Где легко ошибиться</h2>
      <p>{scene.mistake}</p>
    </section>
  );
}
export function Situations({
  path,
  startLevel,
}: {
  path: string;
  startLevel?: string;
}) {
  const id = path.split("/").pop()!;
  const scene = scenes[id];
  const [step, setStep] = useState(
    Math.max(
      0,
      scene.tasks.findIndex((t) => t.level === startLevel),
    ),
  );
  const task = scene.tasks[step];
  return (
    <>
      <div className="guide-hero">
        <div>
          <span className="guide-kicker">{scene.roles.join(" · ")}</span>
          <h1 className="lp-h1">{pages[path][0]}</h1>
          <p>{scene.intro}</p>
          {id === "dialogues" && (
            <a className="guide-link" href="#catalog">
              К списку диалогов ↓
            </a>
          )}
          {id === "interview" && (
            <details>
              <summary>Два варианта самопрезентации</summary>
              {scene.tips.slice(0, 2).map(([en, ru]) => (
                <p key={en}>
                  <b lang="en">{en}</b> {ru}
                </p>
              ))}
            </details>
          )}
          {scene.choicesTitle && <b>{scene.choicesTitle}</b>}
          {scene.tasks.length > 1 && (
            <div className="guide-actions scene-steps">
              {scene.tasks.map((t, i) => (
                <button
                  key={t.label}
                  aria-pressed={step === i}
                  onClick={() => {
                    if (step !== i) {
                      setStep(i);
                      ymReachGoal("scenario_select", {
                        exercise: id,
                        level: t.level,
                      });
                    }
                  }}
                >
                  {t.level} · {t.label}
                </button>
              ))}
            </div>
          )}
          {id === "restaurant" && task.reply && (
            <p className="scene-reply" lang="en">
              <b>{scene.roles[task.reverse ? 1 : 0]}</b> · {task.reply}
            </p>
          )}
          {task.link && (
            <a className="guide-link" href={task.link}>
              {pages[task.link][0]} →
            </a>
          )}
        </div>
        <Practice
          key={step}
          id={id}
          step={step}
          level={task.level}
          reverse={task.reverse}
          prompt={task}
        />
      </div>
      {id === "dialogues" && <Catalogue />}
      <Dialogue scene={scene} />
      <section className="guide-copy">
        <h2>Следующий разговор</h2>
        <Related
          paths={[
            scene.next,
            ...scene.tasks.flatMap((t) => (t.link ? [t.link] : [])),
            "/dialogues",
            "/speaking",
            "/level",
            "/podcasts",
          ].filter((p) => p !== path)}
        />
      </section>
    </>
  );
}
