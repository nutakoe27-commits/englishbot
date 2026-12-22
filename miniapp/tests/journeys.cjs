const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const lessons = process.argv.slice(2);
launch(async (ctx, base) => {
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    window.hits = [];
    window.ym = (...a) => window.hits.push(a);
    window.sockets = [];
    window.WebSocket = class {
      constructor(url) {
        window.sockets.push(url);
      }
      close() {}
    };
  });
  const forbidden = [];
  let claims = 0;
  await p.route("**/api/**", async (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith("/create") || path.endsWith("/checkout"))
      forbidden.push(path);
    const result = {
      cefr: "A2",
      correct_cnt: 1,
      total_cnt: 1,
      by_skill: {},
      locked: false,
    };
    const mock = {
      "/api/auth/login": { token: "synthetic" },
      "/api/auth/register": { token: "synthetic" },
      "/api/payments/status": {
        status: "succeeded",
        plan: "monthly",
        amount_rub: 999,
        days_granted: 30,
      },
      "/api/level-test/start": {
        test_id: "mock",
        question: {
          id: "1",
          kind: "quiz",
          subkind: "grammar",
          index: 1,
          total: 1,
          prompt: "I ___ a book.",
          choices: ["read", "reads"],
        },
      },
      "/api/level-test/answer": {
        correct: true,
        done: true,
        result: { ...result, locked: true },
      },
      "/api/level-test/claim": { result },
      "/api/level-test/report": { report: "Тестовый разбор" },
    };
    if (path.endsWith("/claim") && path.includes("level-test")) claims++;
    return mock[path] ? r.fulfill({ json: mock[path] }) : r.fallback();
  });
  async function login() {
    await p.locator(".login-v2__email-toggle").click();
    await p.locator("input[type=email]").fill("student@example.invalid");
    await p.locator("input[type=password]").fill("synthetic");
    await p.locator("button[type=submit]").click();
  }
  async function exercise(id) {
    await p.locator("textarea").first().fill("Test secret answer 7325");
    await p.getByText("Сравнить с образцом", { exact: true }).first().click();
    await p.locator(".guide-feedback").first().waitFor();
    await p.getByText("Попробовать ещё раз", { exact: true }).first().click();
    assert.equal(await p.locator("textarea").first().inputValue(), "");
    assert.doesNotMatch(
      JSON.stringify(
        await p.evaluate(() => [
          window.hits,
          localStorage,
          sessionStorage,
          location.href,
        ]),
      ),
      /7325/,
    );
    await p.locator(".practice a").first().click();
    await login();
    await p.locator('[data-scenario="' + id + '"]').waitFor();
    assert.equal(await p.evaluate(() => window.sockets.length), 0);
    console.log("restored", id);
  }
  await p.goto("/speaking?utm_source=ya&mt_iid=fake");
  await exercise("speaking");
  await p.goto("/app");
  await p.getByText("Для школ", { exact: true }).first().click();
  await p.locator(".lp-burger").click();
  await p.locator(".lp-drawer__cta").click();
  await p.locator(".app-shell").waitFor();
  assert.equal(p.url(), base + "/app");
  await p.goto("/?payment_id=88888");
  await p.locator(".sub-status--ok").waitFor();
  assert.equal(p.url(), base + "/app");
  const hits = await p.evaluate(() => window.hits);
  assert.equal(hits.filter((x) => x[2] === "subscription_paid").length, 1);
  assert.doesNotMatch(JSON.stringify(hits), /88888|synthetic/);
  await p.reload();
  await p.locator(".app-shell").waitFor();
  assert.equal(await p.locator(".sub-screen").count(), 0);
  assert.deepEqual(forbidden, []);
  if (process.env.SHOTS) {
    for (const [path, name, selector] of [
      ["/app", "study", ".mode-selector"],
      ["/?mode=speaking", "talk", ".conversation-start"],
      ["/?mode=grammar", "grammar", ".app-shell"],
    ]) {
      await p.goto(path);
      await p.locator(selector).waitFor();
      await p.waitForLoadState("networkidle");
      await p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
    }
  }
  console.log("school roundtrip and payment OK");
  await p.evaluate(() => localStorage.clear());
  await p.goto("/level");
  await p.getByText("Начать тест", { exact: true }).first().click();
  await p.getByText("read", { exact: true }).click();
  await p.getByText("Узнать уровень", { exact: true }).click();
  await p.locator(".guide-result").waitFor();
  await p.getByText("Открыть разбор", { exact: true }).click();
  await login();
  await p.getByText("Тестовый разбор").first().waitFor();
  assert.equal(claims, 1);
  await p.locator(".guide-result a").first().click();
  await p.locator("[data-scenario]").waitFor();
  assert.match(await p.locator("[data-scenario]").innerText(), /A2/);
  console.log("level, claim and practice OK");
  for (const path of lessons) {
    await p.evaluate(() => localStorage.clear());
    await p.goto(path);
    await exercise(path.split("/").pop());
  }
  const routes = fs
    .readFileSync("dist/sitemap.xml", "utf8")
    .split("<loc>")
    .slice(1)
    .map((s) => new URL(s.split("</loc>")[0]).pathname)
    .filter((x) => !x.endsWith(".html"));
  for (const member of [false, true]) {
    await p.evaluate((x) => {
      sessionStorage.clear();
      localStorage.clear();
      if (x) localStorage.setItem("englishbot_jwt", "fixture");
    }, member);
    for (const route of routes) {
      const res = await p.goto(route + "?utm_source=example&yclid=masked");
      const html = await res.text();
      assert.equal(res.status(), 200);
      assert.equal((html.match(/<h1\b/g) || []).length, 1, route);
      assert.ok(
        html.includes(
          'rel="canonical" href="https://englishbot.krichigindocs.ru' +
            route +
            '"',
        ),
      );
      await p.locator(".lp-burger").click();
      await p
        .locator(".lp-drawer__cta")
        .filter({ hasText: member ? "Продолжить занятия" : "Войти" })
        .waitFor();
      assert.equal(p.url(), base + route);
      assert.ok((await p.locator("h1").innerText()).length > 8);
      assert.equal(
        await p.evaluate(
          () => window.hits.filter((x) => x[1] === "hit").length,
        ),
        1,
      );
      assert.equal(await p.evaluate(() => window.sockets.length), 0);
    }
    console.log(
      member ? "active" : "guest",
      routes.length,
      "HTML and controls OK",
    );
  }
});
