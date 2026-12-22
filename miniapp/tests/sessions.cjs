const assert = require("node:assert/strict");
const { launch } = require("./browser.cjs");

launch(async (ctx, base) => {
  let p = await ctx.newPage();
  await p.addInitScript(() => {
    window.events = [];
    window.ym = (...a) => window.events.push(a);
    window.flashes = [];
    let active = true;
    requestAnimationFrame(function inspect() {
      if (
        document
          .querySelector(".lp h1")
          ?.checkVisibility({ visibilityProperty: true })
      )
        window.flashes.push("site");
      if (
        document
          .querySelector(".login-v2")
          ?.checkVisibility({ visibilityProperty: true })
      )
        window.flashes.push("login");
      if (active) requestAnimationFrame(inspect);
    });
    window.addEventListener("pagehide", () => (active = false));
  });
  const hitCount = async (name) =>
    p.evaluate((n) => window.events.filter((x) => x[2] === n).length, name);
  const wait = (s) => p.locator(s).first().waitFor();
  const goto = async (url, selector) => {
    await p.goto(url);
    await wait(selector);
  };
  const token = async (value) =>
    p.evaluate((v) => {
      sessionStorage.clear();
      localStorage.clear();
      if (v) localStorage.setItem("englishbot_jwt", "fixture");
    }, value);
  const assertPrivate = async () =>
    assert.doesNotMatch(
      JSON.stringify(
        await p.evaluate(() => [window.events, window._tmr, location.href]),
      ),
      /synthetic|masked|jwt|@|0000-0000|tgWebAppData|1234567|answer_1/,
    );
  await goto("/dialogues/shop?utm_medium=cpc&yclid=masked", ".practice");
  await p.locator(".scene-steps button").nth(2).click();
  await p.locator(".practice a").click();
  await wait(".login-v2");
  await p.getByText("← Вернуться без входа").click();
  await wait(".practice");
  assert.equal(p.url(), base + "/dialogues/shop");
  await p.locator(".scene-steps button").nth(2).click();
  await p.locator(".practice a").click();
  await wait(".login-v2");
  await p.reload();
  await wait(".login-v2");
  await p.route("**/api/auth/login", (r) =>
    r.fulfill({ json: { token: "synthetic" } }),
  );
  const signIn = async () => {
    await p.locator(".login-v2__email-toggle").click();
    await p.locator("input[type=email]").fill("learner@example.invalid");
    await p.locator("input[type=password]").fill("synthetic");
    await p.locator("button[type=submit]").click();
  };
  await signIn();
  await wait("[data-scenario=shop]");
  assert.match(await p.locator("[data-scenario]").innerText(), /шаг 3/);
  assert.equal(await hitCount("auth_success"), 1);
  assert.equal(await hitCount("scenario_restored"), 1);
  const restored = await p.evaluate(
    () => window.events.find((x) => x[2] === "scenario_restored")[3],
  );
  assert.equal(restored.channel, "paid");
  assert.equal(restored.landing, "/dialogues/shop");
  await assertPrivate();
  await p.reload();
  await wait(".mode-selector");
  console.log("cancel, reload of form, goal consumed, first channel OK");
  await goto("/schools", ".lp");
  await p.goBack();
  await wait(".mode-selector");
  await p.goForward();
  await wait(".lp");
  const second = await ctx.newPage();
  await second.goto("/app");
  await second.locator(".mode-selector").waitFor();
  await token(false);
  await second.locator(".login-v2").waitFor();
  await second.goBack();
  assert.equal(await second.locator(".mode-selector").count(), 0);
  await second.close();
  await goto("/schools", ".lp");
  await p.getByText("Войти и подключить", { exact: true }).click();
  await signIn();
  await wait("#school-order");
  assert.equal(p.url(), base + "/schools");
  let joins = 0;
  await p.route("**/api/org/join", (r) => {
    assert.equal(r.request().postDataJSON().invite_code, "masked");
    joins++;
    return r.fulfill({ json: { status: "ok", org_name: "Demo" } });
  });
  await goto("/?school=masked", ".mode-selector");
  await p.getByText(/подключён к школе/).waitFor();
  await p.reload();
  await wait(".mode-selector");
  assert.equal(joins, 1);
  await assertPrivate();
  await p.route("**/api/payments/org/order-status?*", (r) =>
    r.fulfill({
      json: {
        order_status: "done",
        school_name: "masked",
        seats: 10,
        months: 3,
      },
    }),
  );
  for (const count of [1, 0]) {
    await goto(
      "/schools?payment_id=1234567&org=1",
      'h1:has-text("подключена")',
    );
    await p.waitForTimeout(100);
    assert.equal(await hitCount("school_connected"), count);
    await assertPrivate();
  }
  console.log(
    "two tabs, logout, Back/Forward, invite and school receipt replay OK",
  );
  await p.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: {} }));
  await goto("/app", ".login-v2");
  assert.equal(
    await p.evaluate(() => localStorage.getItem("englishbot_jwt")),
    null,
  );
  await p.unroute("**/api/auth/me");
  await token(true);
  let release;
  const block = new Promise((resolve) => (release = resolve));
  await p.route("**/api/auth/me", async (r) => {
    await block;
    return r.fallback();
  });
  await goto("/android", ".guide-shots");
  assert.equal(await p.locator(".login-v2").count(), 0);
  await p.goto("/app");
  await p.waitForTimeout(250);
  assert.equal(await p.locator(".login-v2,.app-shell").count(), 0);
  release();
  await wait(".mode-selector");
  assert.deepEqual(await p.evaluate(() => window.flashes), []);
  await p.unroute("**/api/auth/me");
  await p.route("**/api/auth/me", (r) => r.abort());
  await goto("/app", ".site-retry");
  await goto("/dialogues/shop", ".practice");
  await p.unroute("**/api/auth/me");
  await token(false);
  console.log("expired, delayed, offline sessions OK");
  const intent = (age, path = "/app") =>
    p.evaluate(
      ({ age, path }) => {
        sessionStorage.setItem(
          "et_app_intent",
          JSON.stringify({
            at: Date.now() - age,
            entry: { path, lesson: { id: "interview", level: "B2", step: 2 } },
          }),
        );
      },
      { age, path },
    );
  await intent(2000);
  await goto(
    "/#oauth_jwt=synthetic&oauth_provider=vk&mode=login&registered=1",
    "[data-scenario=interview]",
  );
  await assertPrivate();
  assert.equal(await hitCount("registration"), 1);
  assert.equal(
    await p.evaluate(() => sessionStorage.getItem("et_app_intent")),
    null,
  );
  await token(false);
  await intent(1000000, "https://outside.invalid/");
  await goto("/#yandex_jwt=synthetic&mode=login", ".mode-selector");
  assert.equal(p.url(), base + "/app");
  await token(false);
  console.log("OAuth return and expired intent OK");
  await goto(
    "/?app=1&mt_iid=11111111-0000-0000-0000-000000000001",
    ".login-v2",
  );
  await p
    .locator("[role=tab][aria-selected=true]")
    .filter({ hasText: "Регистрация" })
    .waitFor();
  assert.ok(!(await p.evaluate(() => window.flashes.includes("site"))));
  await assertPrivate();
  await p.route("**/api/auth/register", (r) =>
    r.fulfill({ json: { token: "synthetic" } }),
  );
  await p.locator("input[type=email]").fill("learner@example.invalid");
  await p.locator("input[type=password]").fill("synthetic");
  await p.locator("button[type=submit]").click();
  await wait(".mode-selector");
  assert.equal(await hitCount("registration"), 1);
  await assertPrivate();
  await goto("/level", ".lvt-intro__lead");
  await goto("/schools", ".lp");
  await goto("/dialogues/shop", "[data-scenario=shop]");
  await token(true);
  for (const [path, s] of [
    ["/?source=pwa", ".mode-selector"],
    ["/?mode=speaking", ".conversation-start"],
    ["/?mode=level", ".lvt-intro__lead"],
    ["/?mode=grammar", 'h1:has-text("Грамматика")'],
    ["/?mode=listening", 'h1:has-text("Слушание")'],
    ["/?mode=srs", ".srs-v2"],
    ["/?mode=learning", ".learn-screen"],
    ["/subscribe", ".sub-screen"],
  ]) {
    console.log("shortcut", path);
    await goto(path, s);
    assert.equal(p.url(), base + "/app");
    assert.deepEqual(await p.evaluate(() => window.flashes), []);
  }
  await token(false);
  await p.route("**/api/auth/telegram", (r) =>
    r.fulfill({ json: { token: "synthetic", registered: true } }),
  );
  await goto(
    "/#tgWebAppData=" +
      encodeURIComponent("query_id=masked&auth_date=1234567&hash=synthetic") +
      "&tgWebAppVersion=7.6&tgWebAppPlatform=android",
    ".mode-selector",
  );
  await assertPrivate();
  assert.equal(await hitCount("registration"), 1);
  assert.deepEqual(await p.evaluate(() => window.flashes), []);
  await token(false);
  const battle = p.waitForRequest((r) =>
    r.url().includes("/api/battles/51/state-miniapp?side=b"),
  );
  await p.goto(
    "/#tgWebAppData=" +
      encodeURIComponent(
        "start_param=battle_51_b&auth_date=1234567&hash=synthetic",
      ) +
      "&tgWebAppVersion=7.6&tgWebAppPlatform=android",
  );
  await battle;
  await assertPrivate();
  await p.close();
  for (const mode of ["standalone", "fullscreen", "android-app"]) {
    p = await ctx.newPage();
    await p.addInitScript((m) => {
      localStorage.clear();
      sessionStorage.clear();
      if (m === "android-app")
        Object.defineProperty(document, "referrer", {
          get: () => "android-app://ru.krichigindocs.englishbot.twa/",
        });
      const original = window.matchMedia;
      window.matchMedia = (q) =>
        q.includes("display-mode: " + m) ? { matches: true } : original(q);
      window.site = false;
      requestAnimationFrame(function check() {
        if (
          document.querySelector(".lp") &&
          getComputedStyle(document.getElementById("root")).visibility !==
            "hidden"
        )
          window.site = true;
        requestAnimationFrame(check);
      });
    }, mode);
    if (mode === "fullscreen") {
      await goto("/", ".lp");
      assert.equal(await p.locator(".login-v2").count(), 0);
      await p.close();
      continue;
    }
    await goto("/", ".login-v2");
    assert.equal(await p.evaluate(() => window.site), false);
    assert.match(await p.locator("h1").innerText(), /Регистрация/);
    await p.close();
  }
  console.log(
    "Telegram, battle, standalone, Android referrer no showcase. Fullscreen tab remains public OK",
  );
});
