const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
launch(async (ctx, base) => {
  const p = await ctx.newPage();
  const store =
    "https://www.rustore.ru/catalog/app/ru.krichigindocs.englishbot.twa";
  const goals = async () =>
    p.evaluate(() =>
      window.log.filter((a) => a[1] === "reachGoal").map((a) => a[2]),
    );
  const count = async (name) =>
    (await goals()).filter((x) => x === name).length;
  await p.addInitScript(() => {
    window.log = [];
    window.ym = (...a) => window.log.push(a);
    window._tmr = [];
    window.sockets = [];
    window.WebSocket = class {
      constructor(url) {
        window.sockets.push(this);
        this.address = url;
      }
      close() {
        this.closed = true;
      }
      send() {}
    };
    window.mics = [];
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const stream = ctx.createMediaStreamDestination().stream;
      window.mics.push(stream);
      return stream;
    };
  });
  async function clean() {
    const data = await p.evaluate(() => ({ ym: window.log, mt: window._tmr }));
    assert.doesNotMatch(
      JSON.stringify(data),
      /999998|1234567|synthetic|secret|test-id|masked|@|example\.invalid|mt_iid|payment_id|jwt|utm_source|yclid|0000-0000/,
    );
    for (const args of data.ym.filter((a) => a[1] === "reachGoal")) {
      for (const k of Object.keys(args[3]))
        assert.ok(
          [
            "route",
            "landing",
            "platform",
            "level",
            "exercise",
            "device",
            "channel",
            "session",
          ].includes(k),
        );
    }
    if (process.env.EXPECT_MT) {
      assert.equal(
        data.mt.filter((a) => a.type === "pageView").length,
        data.ym.filter((a) => a[1] === "hit").length,
      );
      assert.deepEqual(
        data.mt.filter((a) => a.type === "reachGoal").map((a) => a.goal),
        await goals(),
      );
    }
  }
  await p.goto("/android?utm_source=secret&yclid=masked&mt_iid=synthetic");
  await p.locator(".guide-shots").waitFor();
  assert.equal(await count("public_view"), 1);
  const a = p.locator('a[href^="https://www.rustore.ru/"]').first();
  assert.equal(await a.getAttribute("href"), store);
  await p.evaluate(() =>
    document
      .querySelector('a[href*="rustore.ru"]')
      .addEventListener("click", (e) => e.preventDefault()),
  );
  await a.click();
  assert.equal(await count("rustore_click"), 1);
  assert.equal(await count("install_linked"), 0);
  assert.equal(
    await p.evaluate(
      () => window.log.find((x) => x[2] === "rustore_click")[3].channel,
    ),
    "paid",
  );
  await clean();
  await p.evaluate(() => localStorage.setItem("englishbot_jwt", "synthetic"));
  let checkout = 0;
  await p.route("**/api/payments/**", (r) => {
    if (r.request().method() === "POST") checkout++;
    if (new URL(r.request().url()).pathname.endsWith("/status"))
      return r.fulfill({
        json: {
          status: "succeeded",
          plan: "monthly",
          amount_rub: 999,
          days_granted: 30,
        },
      });
    return r.fallback();
  });
  for (const n of [1, 0]) {
    await p.goto("/?payment_id=999998");
    await p.locator(".sub-status--ok").waitFor();
    await p.waitForTimeout(100);
    assert.equal(await count("subscription_paid"), n);
    const hits = await p.evaluate(() =>
      window.log.filter((a) => a[1] === "hit").map((a) => a[2]),
    );
    assert.deepEqual(hits, [base + "/subscribe", base + "/subscribe/thanks"]);
    await clean();
  }
  assert.equal(checkout, 0);
  await p.route("**/api/auth/me", (r) =>
    r.fulfill({
      json: { id: 1, tutorial_done: true, has_subscription: false },
    }),
  );
  await p.goto("/app?lesson=shop&step=2&level=A2");
  await p.getByText("Посмотреть условия").waitFor();
  assert.equal(await count("scenario_restored"), 0);
  assert.equal(await p.locator(".conversation-start").count(), 0);
  await p.evaluate(() => window.dispatchEvent(new Event("et:checkout")));
  await p.unroute("**/api/auth/me");
  await p.goto("/?payment_id=1234567");
  await p.locator(".sub-status--ok").waitFor();
  await p.getByText("Готово", { exact: true }).first().click();
  await p.locator("[data-scenario=shop]").waitFor();
  assert.equal(await count("scenario_restored"), 1);
  assert.equal(
    await p.evaluate(() => window.sockets.length + window.mics.length),
    0,
  );
  await p.getByText("Начать разговор", { exact: true }).click();
  await p.waitForFunction(() => window.sockets.length === 1);
  await p.evaluate(() => {
    const ws = window.sockets[0];
    ws.onopen();
    for (const role of ["tutor", "user", "user"])
      ws.onmessage({
        data: JSON.stringify({ type: "text", role, text: "secret answer" }),
      });
  });
  assert.equal(await count("first_voice_answer"), 1);
  await clean();
  await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  assert.ok(
    await p.evaluate(
      () =>
        window.sockets.every((w) => w.closed) &&
        window.mics.every((s) =>
          s.getTracks().every((t) => t.readyState === "ended"),
        ),
    ),
  );
  console.log(
    "RuStore click, payment replay, gated lesson, mocked voice, cleanup, analytics privacy OK",
  );
});
