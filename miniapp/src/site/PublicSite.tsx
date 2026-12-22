import { Podcasts } from "./Podcasts";
import { useEffect, useState } from "react";
import { LandingScreen } from "../LandingScreen";
import { LevelLanding } from "../LevelLanding";
import { SchoolsLanding } from "../SchoolsLanding";
import { Header, Footer } from "./Layout";
import { storeUrl, pages } from "./routes";
import { Practice, evening } from "./Practice";
import { ymReachGoal } from "../metrika";
import "./site.css";
import { Situations, Related } from "./Situations";

type Props = {
  startLevel?: string;
  path: string;
  authed: boolean;
  onLogin: (connect?: boolean) => void;
  onOpenApp: () => void;
  payment?: string;
  connect?: boolean;
};
function Speaking() {
  const [step, change] = useState(0);
  return (
    <>
      <div className="guide-hero">
        <div>
          <span className="guide-kicker">Урок без регистрации</span>
          <h1 className="lp-h1">{pages["/speaking"][0]}</h1>
          <p>
            Собеседник спрашивает, как ты проводишь вечер. Послушай вопрос,
            ответь одной фразой, а затем добавь причину.
          </p>
          <div className="guide-actions">
            {["A1 · Привычка", "B1 · Причина"].map((name, i) => (
              <button
                key={name}
                aria-pressed={step === i}
                onClick={() => {
                  change(i);
                  ymReachGoal("scenario_select", {
                    exercise: "speaking",
                    level: i ? "B1" : "A1",
                  });
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <details>
            <summary>Два примера ответа</summary>
            <p lang="en">I usually cook dinner after work.</p>
            <p lang="en">
              Cooking helps me unwind because I can focus on one thing at a
              time.
            </p>
          </details>
        </div>
        <Practice
          key={step}
          id="speaking"
          level={step ? "B1" : "A1"}
          step={step}
          prompt={evening[step]}
        />
      </div>
      <section className="guide-copy">
        <h2>Как поддержать разговор</h2>
        <p>
          Верни вопрос собеседнику. Короткое <i>What about you?</i> означает «А
          ты?». Чтобы узнать подробности, спроси{" "}
          <i>How often do you do that?</i> — «Как часто ты это делаешь?»
        </p>
        <a className="guide-link" href="/level">
          Подобрать уровень по тесту →
        </a>
        <Related
          paths={[
            "/speaking/interview",
            "/speaking/travel",
            "/dialogues",
            "/podcasts",
          ]}
        />
      </section>
    </>
  );
}
function Android() {
  return (
    <>
      <div className="guide-hero">
        <div>
          <span className="guide-kicker">English Tutor · RuStore</span>
          <h1 className="lp-h1">{pages["/android"][0]}</h1>
          <p>
            Обсуди свой день с ИИ, разбери ошибку по-русски и сохрани новые
            слова. Для занятий нужны интернет и аккаунт. Для разговора вслух
            разреши доступ к микрофону.
          </p>
          <a
            className="lp-btn lp-btn--primary lp-btn--lg"
            href={storeUrl}
            onClick={() => ymReachGoal("rustore_click")}
          >
            Открыть в RuStore ↗
          </a>
          <a className="guide-link" href="/app">
            Заниматься в браузере →
          </a>
        </div>
        <div className="guide-shots">
          <img
            src="/screenshots/talk.png"
            width="390"
            height="844"
            alt="Начало голосового занятия"
          />
          <img
            src="/screenshots/current-grammar.png"
            width="390"
            height="844"
            alt="Грамматика и задания по ошибкам"
          />
        </div>
      </div>
      <section className="guide-copy">
        <h2>Как установить приложение</h2>
        <ol>
          <li>
            На Android открой карточку в RuStore. Проверь совместимость со своим
            устройством.
          </li>
          <li>Нажми «Установить», дождись загрузки и открой English Tutor.</li>
          <li>
            Зарегистрируйся или войди тем же способом, что на сайте, чтобы
            продолжить занятия.
          </li>
        </ol>
        <p>
          Для полного доступа нужна подписка. Условия первого платежа, продления
          и отмены указаны в <a href="/oferta.html">оферте</a> и перед оплатой.
        </p>
        <h2>Как добавить веб-версию на главный экран</h2>
        <p>
          <b>Android.</b> В меню Chrome выбери «Установить приложение» или
          «Добавить на главный экран».
        </p>
        <p>
          <b>iPhone и iPad.</b> В Safari нажми «Поделиться», затем «На экран
          Домой» и подтверди добавление.
        </p>
        <p>
          <b>Компьютер.</b> В Chrome или Edge выбери значок установки в адресной
          строке или пункт установки в меню, если он доступен. Можно оставить{" "}
          <a href="/app">закладку на занятия</a>.
        </p>
        <p>
          Ещё один способ —{" "}
          <a href="https://t.me/kmo_ai_english_bot">Telegram Mini App</a>.
          Google Play и App Store ожидают релиза.
        </p>
        <a href="/speaking" className="guide-link">
          Попробовать разговор без установки →
        </a>
      </section>
    </>
  );
}
export function PublicSite(props: Props) {
  const { path } = props;
  useEffect(() => {
    if (pages[path] && !props.payment) ymReachGoal("public_view");
  }, [path, props.payment]);
  if (path === "/")
    return <LandingScreen {...props} onLogin={props.onOpenApp} />;
  if (path === "/level") return <LevelLanding {...props} />;
  if (path === "/schools") return <SchoolsLanding {...props} />;
  return (
    <div className="lp">
      <Header {...props} onLogin={props.onOpenApp} />
      <main className="lp-container guide">
        {path === "/speaking" ? (
          <Speaking />
        ) : path === "/android" ? (
          <Android />
        ) : path === "/podcasts" ? (
          <Podcasts />
        ) : pages[path] ? (
          <Situations path={path} startLevel={props.startLevel} />
        ) : (
          <section className="guide-copy">
            <h1>Страница не найдена</h1>
            <p>
              Проверь адрес или <a href="/">вернись на главную</a>.
            </p>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
