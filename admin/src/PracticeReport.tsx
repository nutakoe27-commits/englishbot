import { useEffect, useState } from "react";
import { api } from "./api";
import "./PracticeReport.css";

type Row = {
  key: string;
  group: string;
  label: string;
  value: number | null;
  unit: string;
  rate: number | null;
  measured: boolean;
  ci: number[] | null;
  base: number | null;
  waiting: number;
  coverage: number | null;
  previous: number | null;
};
type Period = { start: string; end: string; eligible: number; rows: Row[] };
type Outcome = {
  n14: number;
  n30: number;
  full: number;
  month: number;
  net: number | null;
};
type Week = {
  days: number;
  valid: boolean;
  ready14: boolean;
  ready30: boolean;
  start: string;
  end: string;
  after: string;
  until: string;
  before: Outcome;
  after_metrics: Outcome;
  weighted: Record<string, number[]>;
  channels: {
    channel: string;
    left: number;
    right: number;
    before: Outcome;
    after: Outcome;
  }[];
};
export type Report = {
  current: Period;
  previous: Period;
  updated: string;
  launch?: string;
  enabled: boolean;
  checkpoints: string[];
  control: Record<string, number>;
  options: Record<string, Record<string, string>>;
  weeks: Week[];
};

const format = (value: number | null, suffix = "") =>
  value == null ? "—" : value.toLocaleString("ru-RU") + suffix;
const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
const metrics = (r: Row) =>
  r.base === 0 && r.waiting > 0
    ? "Ждём"
    : r.rate == null
      ? format(r.value, " " + r.unit)
      : format(r.rate, "%");
const label = (p: Period) => p.start + " → " + p.end;
function Value({ r }: { r?: Row }) {
  if (!r?.measured) return <small>Не измерялось</small>;
  return (
    <div>
      <b>{metrics(r)}</b>
      {r.base !== null && (
        <small>
          {r.rate !== null ? r.value + " из " : "База "}
          {r.base} · ждём {r.waiting} · {format(r.coverage, "%")}
        </small>
      )}
      {r.previous !== null && <small>От шага {format(r.previous, "%")}</small>}
      {r.ci && (
        <small>95% · {r.ci.map((v) => format(v, "%")).join(" – ")}</small>
      )}
    </div>
  );
}
function OutcomeLine({ d, week }: { d: Outcome; week: Week }) {
  return (
    <div>
      {week.ready14 ? (
        <>
          <b>
            {d.full} из {d.n14}
          </b>
          <small>Месяц · {d.month}</small>
        </>
      ) : (
        <small>Ждём D14</small>
      )}
      <small>
        {week.ready30
          ? format(d.net, " ₽/рег.") + " · N = " + d.n30
          : "Ждём D30"}
      </small>
    </div>
  );
}

export function PracticeReport() {
  const [data, setData] = useState<Report>();
  const [form, setForm] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setBusy(true);
    setError("");
    void api
      .practiceReport(query)
      .then((d) => {
        if (!current) return;
        if (!d?.current?.rows) throw Error();
        setData(d);
        setForm((v) => ({
          ...v,
          start: d.current.start,
          end: d.current.end,
          compare_start: d.previous.start,
          compare_end: d.previous.end,
        }));
      })
      .catch(() => {
        if (current)
          setError("Не удалось получить отчёт. Проверь даты и соединение.");
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [query, reload]);
  const apply = () => {
    setQuery(new URLSearchParams(form).toString());
    setReload((n) => n + 1);
  };
  const change = (key: string, value: string) =>
    setForm((old) => ({ ...old, [key]: value }));
  const groups = Array.from(new Set(data?.current.rows.map((r) => r.group)));
  const previous = new Map(data?.previous.rows.map((r) => [r.key, r]));
  return (
    <section className="pr">
      <div className="so-header">
        <div>
          <div className="so-eyebrow">Регистрации · Москва</div>
          <h2>Первое знакомство → оплата</h2>
        </div>
        <button
          onClick={() =>
            void api
              .practiceCSV(query)
              .catch(() => setError("Не удалось скачать CSV"))
          }
          disabled={!data || busy}
        >
          Скачать CSV
        </button>
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={apply}>Повторить</button>
        </p>
      )}
      {busy && <p role="status">Считаем когорты…</p>}
      {data && (
        <>
          <p className="so-description">
            Обновлено {date(data.updated)} МСК ·{" "}
            {data.enabled ? "включено" : "выключено"} · запуск{" "}
            {data.launch ? date(data.launch) + " МСК" : "ожидается"}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            {Object.entries({
              start: "С",
              end: "До",
              compare_start: "Сравнить с",
              compare_end: "До",
            }).map(([key, name]) => (
              <label key={key}>
                {name}
                <input
                  required
                  type="date"
                  value={form[key] || ""}
                  onChange={(e) => change(key, e.target.value)}
                />
              </label>
            ))}
            {Object.entries({
              platform: "Платформа",
              channel: "Источник",
              version: "Версия",
            }).map(([key, name]) => (
              <label key={key}>
                {name}
                <select
                  value={form[key] || ""}
                  onChange={(e) => change(key, e.target.value)}
                >
                  <option value="">Все</option>
                  {Object.entries(data.options[key]).map(([code, v]) => (
                    <option key={code} value={code}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button type="submit" disabled={busy}>
              Рассчитать
            </button>
          </form>
          <p className="so-description">
            Дата «До» не входит в период. До 120 дней за раз. В выбранном
            периоде подходят {data.current.eligible}, в сравнении{" "}
            {data.previous.eligible}. Доли за фиксированный срок учитывают
            только зрелые окна. Для них показаны база, сколько ещё ждём и доля
            наблюдения. Прочерк означает недостаток данных.
          </p>
          <div className="so-stats">
            {["net", "full", "month"].map((k) => {
              const r = data.current.rows.find((r) => r.key === k)!;
              return (
                <div className="so-stat" key={k}>
                  <span>
                    {r.label} · {k === "net" ? "30 дней" : "14 дней"}
                  </span>
                  <strong>{metrics(r)}</strong>
                  <small>
                    {r.rate !== null ? r.value + " из " : "База "}
                    {r.base} · ждём {r.waiting}
                  </small>
                  <small>Сравнение · {metrics(previous.get(k)!)}</small>
                </div>
              );
            })}
          </div>
          {groups.map((group) => (
            <details key={group} open={group.startsWith("Последовательно")}>
              <summary>{group}</summary>
              <div className="pr-row">
                <b>Показатель</b>
                <small>{label(data.current)}</small>
                <small>{label(data.previous)}</small>
              </div>
              {data.current.rows
                .filter((r) => r.group === group)
                .map((r) => (
                  <div key={r.key} className="pr-row">
                    <span>{r.label}</span>
                    <Value r={r} />
                    <Value r={previous.get(r.key)} />
                  </div>
                ))}
            </details>
          ))}
          <details>
            <summary>Равные недели до и после запуска</summary>
            <p>
              Целые дни с одинаковым составом дней недели. Исключены день
              переключения и откаты. Для сопоставимости здесь всегда обе версии,
              платежи по дате создания. Применяются фильтры источника и
              платформы.
            </p>
            {data.weeks.length === 0 && <p>Расчёт откроется после запуска.</p>}
            {data.weeks.map((w) => (
              <section key={w.days}>
                <h3>{w.days} дней регистрации</h3>
                <div className="pr-row">
                  <b>Полная за 14 дней и ₽ за 30</b>
                  <small>
                    {w.start} → {w.end}
                  </small>
                  <small>
                    {w.after} → {w.until}
                  </small>
                </div>
                {!w.valid ? (
                  <p>Нет непрерывного периода для сравнения</p>
                ) : (
                  <>
                    <div className="pr-row">
                      <b>Все</b>
                      <OutcomeLine d={w.before} week={w} />
                      <OutcomeLine d={w.after_metrics} week={w} />
                    </div>
                    {w.channels.map((c) => (
                      <div key={c.channel} className="pr-row">
                        <span>
                          {data.options.channel[c.channel]}
                          <small>
                            {c.left} → {c.right} рег.
                          </small>
                        </span>
                        <OutcomeLine d={c.before} week={w} />
                        <OutcomeLine d={c.after} week={w} />
                      </div>
                    ))}
                    <p>
                      С весами прежнего трафика. Полная подписка ·{" "}
                      {w.ready14 && w.weighted.full
                        ? w.weighted.full.join("% → ") + "%"
                        : "недостаточно данных"}
                      . На регистрацию ·{" "}
                      {w.ready30 && w.weighted.net
                        ? w.weighted.net.join(" ₽ → ") + " ₽"
                        : "недостаточно данных"}
                      .
                    </p>
                  </>
                )}
              </section>
            ))}
          </details>
          <details>
            <summary>Когда оценивать результат</summary>
            {data.checkpoints.map((day, i) => (
              <p key={day}>
                <b>{day} МСК</b> ·{" "}
                {
                  [
                    "Первые сутки. Охват, ошибки, обрывы и оплаты",
                    "Неделя. Пять шагов и покупки за доступное время",
                    "21 день. Полные 14 дней первой недели и ожидание продления",
                    "37 дней. Полные 30 дней первой недели, возвраты и сборы",
                  ][i]
                }
              </p>
            ))}
            <p>
              Отсчёт от первых полных суток. Для второго месячного списания
              нужны ещё 45 дней после первого месяца. Ориентиры гипотезы —
              12–16% пробных и от 6% полных подписок. Учитывай удержание,
              возвраты и поступления. Стоимость ресурсов неизвестна.
            </p>
            <p>
              Сравнение во времени не доказывает причинность. Одновременно
              менялись SEO-сайт, первый скриншот RuStore и состав трафика двух
              кампаний Директа с разными ставками. Учитывай праздники и
              неизвестные источники. Без сверки с выгрузкой магазина SDK
              подтверждает только связь с установкой.
            </p>
            <p>
              Контроль 22.11–07.12.2026 без школьных аккаунтов ·{" "}
              {data.control.registrations} регистраций, {data.control.rub}{" "}
              пробных, {data.control.month} покупателей месяца. Опрос ·{" "}
              {data.control.answers} ответов, дорого — {data.control.price},
              сомнения — {data.control.uncertain}.
            </p>
          </details>
          <p className="so-description">
            Сборы показаны до расходов. Вычитаем все подтверждённые к дате среза
            возвраты за покупки внутри окна. Для старых оплат без точного
            времени подтверждения берём дату создания. По дням D1, D7 и D14
            считаем интервалы в 24 часа от регистрации. Для долей указан 95%
            интервал Уилсона.
          </p>
        </>
      )}
    </section>
  );
}
