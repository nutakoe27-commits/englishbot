// Actual UI and SQL transactions. Use scripts/practice_fixture.py, never a remote API.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const base = "http://127.0.0.1:5216",
  api = "http://127.0.0.1:8216",
  admin = "http://127.0.0.1:5217";
const dir = process.env.PRACTICE_SHOTS;
const shot = async (p, name) => {
  await p.waitForTimeout(300);
  assert(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth + 1 &&
        !Array.from(document.querySelectorAll(".fp")).some(
          (el) => el.scrollWidth > el.clientWidth + 1,
        ),
    ),
    name + " overflow",
  );
  if (dir) {
    await fs.mkdir(dir, { recursive: true });
    await p.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
  }
};
const button = (p, name) => p.getByRole("button", { name, exact: true });
const errors = [];
let browser;
async function session(width = 390, theme = "light", mode = "web") {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 500 ? 844 : 980 },
    serviceWorkers: "block",
  });
  await ctx.addInitScript(
    ({ theme, mode }) => {
      if (window.top !== window || location.hostname !== "127.0.0.1") return;
      localStorage.setItem("et_theme", theme);
      const match = window.matchMedia.bind(window);
      window.matchMedia = (q) =>
        q.includes("display-mode: standalone") && mode === "pwa"
          ? { matches: true }
          : match(q);
      if (mode === "twa")
        Object.defineProperty(document, "referrer", {
          get: () => "android-app://ru.krichigindocs.englishbot.twa/",
        });
    },
    { theme, mode },
  );
  ctx.on("page", (p) => {
    p.setDefaultTimeout(6500);
    p.on("pageerror", (e) => errors.push(e.message));
  });
  const requests = [];
  const hints = [];
  await ctx.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.hostname === "checkout.invalid")
      return r.fulfill({
        body: "Synthetic checkout",
        contentType: "text/plain",
      });
    if (![base, api, admin].includes(url.origin)) return r.abort();
    const path = url.pathname;
    if (path.startsWith("/api/")) requests.push(path);
    if (
      path === "/api/first-practice/answer" &&
      r.request().method() === "POST"
    )
      hints.push(r.request().postDataJSON().hinted);
    if (url.origin === api) {
      const response = await r.fetch().catch(() => null);
      if (!response) return r.abort();
      return r.fulfill({
        response,
        headers: {
          ...response.headers(),
          "access-control-allow-origin": r.request().headers().origin || base,
          "access-control-allow-headers": "*",
        },
      });
    }
    return r.continue();
  });
  const p = await ctx.newPage();
  return { ctx, p, requests, hints };
}
async function register(p, url = "/app") {
  await p.goto(base + url);
  await p.locator(".login-v2").waitFor();
  if (await p.locator(".login-v2__email-toggle").count())
    await p.locator(".login-v2__email-toggle").click();
  await p.getByRole("tab", { name: "Регистрация" }).click();
  await p.locator("input[type=email]").fill(randomUUID() + "@qa.test");
  await p.locator("input[type=password]").fill("SyntheticPractice42");
  await p.locator(".login-v2__form button[type=submit]").click();
}
async function ready(p, answered) {
  await p.locator(".fp-current .fp-question").waitFor();
  await p.locator(".fp-input .fp-send svg").waitFor();
  await p.locator('.fp-input [aria-label="Записать голос"] svg').waitFor();
  await p
    .getByText("Фраза " + (answered + 1) + " из 5", { exact: true })
    .waitFor();
  assert.equal(await p.locator(".fp-mine").count(), answered);
  assert.equal(await p.locator(".fp-feedback").count(), answered);
  assert.equal(await p.locator(".fp-input textarea").inputValue(), "");
  assert.equal(await button(p, "Отправить").isDisabled(), true);
}
async function answer(p, i, reply) {
  await p.locator(".fp-input textarea").fill(reply);
  await button(p, "Отправить").click();
  await p.getByText("Ответов " + i + " из 5", { exact: true }).waitFor();
  assert.equal(await p.locator(".retention-backdrop").count(), 0);
  if (i < 5) {
    if (i === 1) {
      await p.getByText("Бариста печатает").waitFor();
      assert(await button(p, "Отправить").isDisabled());
    }
    await ready(p, i);
    assert.equal(await p.locator(".fp-mine").last().innerText(), reply);
    await p.waitForFunction(() => {
      const log = document.querySelector(".fp-thread");
      return log && log.scrollHeight - log.scrollTop - log.clientHeight <= 2;
    });
  }
}
async function run() {
  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  for (const [width, theme, mode] of [
    [390, "light", "web"],
    [360, "dark", "twa"],
    [768, "light", "pwa"],
    [1440, "dark", "web"],
  ]) {
    const { ctx, p, requests, hints } = await session(width, theme, mode);
    await register(p, mode === "web" ? "/app" : "/");
    await p.getByText("Попробуем поговорить по-английски?").waitFor();
    await shot(p, "start-" + width);
    if (width === 360) {
      await button(p, "Пропустить").click();
      await p.locator(".fp-resume").click();
      await p.getByText("В поездке").click();
      await p.getByText("Ответов 0 из 5").waitFor();
      await button(p, "Записать голос").click();
      await button(p, "Отмена").click();
      await button(p, "Записать голос").click();
      await p.waitForTimeout(950);
      await button(p, "Остановить запись").click();
      await button(p, "Отправить").click();
      await p.getByText("Ответов 1 из 5").waitFor();
      await ready(p, 1);
      assert.equal(
        await p.locator(".fp-mine").innerText(),
        "A coffee, please.",
      );
      await shot(p, "voice-" + width);
      await p.goBack();
      await p.locator(".fp-resume").waitFor();
    } else if (width === 768) {
      await p.getByText("Условия подписки").click();
      await p.locator(".retention-dialog").waitFor();
      assert.equal(requests.filter((x) => x.endsWith("/create")).length, 0);
      await button(p, "Закрыть предложение").click();
      await p.getByText("На работе").click();
      await p.getByText("Ответов 0 из 5").waitFor();
      await p.setViewportSize({ width: 390, height: 470 });
      await p.locator(".fp-input textarea").focus();
      await shot(p, "keyboard");
      await button(p, "Пример").click();
      await button(p, "Вставить и изменить").click();
      const input = p.locator(".fp-input textarea");
      assert.equal(await input.inputValue(), "I'm a designer.");
      await input.fill("I'm an engineer.");
      await shot(p, "edited");
      await input.press("Enter");
      await ready(p, 1);
      assert.equal(await p.locator(".fp-mine").innerText(), "I'm an engineer.");
      await p.setViewportSize({ width: 320, height: 568 });
      await button(p, "Пример").click();
      await shot(p, "narrow");
      await button(p, "Закрыть подсказку").click();
      await input.fill("My own draft");
      await button(p, "Пример").click();
      await button(p, "Заменить мой текст").click();
      assert.equal(await input.inputValue(), "I'm working on an app.");
      assert.deepEqual(hints, [true]);
    } else {
      await button(p, "Заказать кофе").click();
      await ready(p, 0);
      const field = p.locator(".fp-input textarea");
      await shot(p, "empty-" + width);
      await field.fill("Coffee with oat milk");
      await button(p, "Пример").click();
      await button(p, "Заменить мой текст").waitFor();
      await button(p, "Закрыть подсказку").click();
      assert.equal(await field.inputValue(), "Coffee with oat milk");
      await field.fill("");
      await button(p, "Перевод").click();
      await button(p, "Подсказка").click();
      await button(p, "Показать пример").click();
      await button(p, "Перевод").click();
      await shot(p, "sample-" + width);
      const sample = await p.locator(".fp-hint p").innerText();
      await button(p, "Вставить и изменить").click();
      assert.equal(await field.inputValue(), sample);
      assert.equal(requests.filter((x) => x.endsWith("/answer")).length, 0);
      if (width === 390) {
        await p.locator(".fp-input textarea").fill("");
        await p.evaluate(() => {
          navigator.mediaDevices.getUserMedia = async () => {
            throw new DOMException("denied", "NotAllowedError");
          };
        });
        await button(p, "Записать голос").click();
        await p.getByText(/Микрофон недоступен/).waitFor();
      }
      await answer(p, 1, "I want coffee.");
      await shot(p, "feedback-" + width);
      await answer(p, 2, "Large, please");
      await p.reload();
      await p.getByText("Ответов 2 из 5").waitFor();
      await ready(p, 2);
      assert.deepEqual(await p.locator(".fp-mine").allInnerTexts(), [
        "I want coffee.",
        "Large, please",
      ]);
      await p.evaluate(() => window.dispatchEvent(new Event("focus")));
      assert.equal(requests.filter((x) => x.endsWith("/claim")).length, 0);
      await answer(p, 3, "Milk please");
      await answer(p, 4, "To go, please.");
      assert.equal(requests.filter((x) => x.endsWith("/claim")).length, 0);
      await answer(p, 5, "No, thanks.");
      await p.locator(".fp-offer").waitFor();
      assert.deepEqual(hints, [true, false, false, false, false]);
      await shot(p, "result-" + width);
      await p.reload();
      await p.locator(".fp-offer").waitFor();
      await p.locator(".fp-offer").scrollIntoViewIfNeeded();
      await shot(p, "price-" + width);
      assert.equal(requests.filter((x) => x.endsWith("/create")).length, 0);
      if (width === 390) {
        await button(p, "Пока не хочу").click();
        await p.getByText("Для меня дорого", { exact: true }).click();
        await p.getByText("По цене чашки кофе").waitFor();
        await button(p, "Закрыть предложение").click();
        await p.locator(".fp-resume").waitFor();
      } else {
        await button(p, "Продолжить за 1 ₽").click();
        await p.waitForURL("https://checkout.invalid/**");
        assert.equal(requests.filter((x) => x.endsWith("/create")).length, 1);
      }
    }
    await ctx.close();
    console.log(width, theme, mode, "passed");
  }
  const { ctx, p } = await session();
  const path = "/app?lesson=hotel&level=A2&step=2";
  await register(p, path);
  await p.getByText("Заселение в отель").waitFor();
  await p.getByText("Условия подписки").click();
  await button(p, "Подключить 7 дней за 1 ₽").click();
  await p.waitForURL("https://checkout.invalid/**");
  const pid = new URL(p.url()).pathname.slice(1);
  await p.goto(base + "/app");
  await p.getByText("Есть незавершённая оплата").waitFor();
  for (let i = 0; i < 2; i++) {
    const result = await ctx.request.post(
      api + "/api/payments/yookassa/webhook",
      {
        data: {
          event: "payment.succeeded",
          object: { id: "synthetic-" + pid },
        },
      },
    );
    assert.equal(result.status(), 200);
  }
  await button(p, "Проверить оплату").click();
  await p.getByText(/Подписка активирована/).waitFor();
  await button(p, "Готово").click();
  await p.waitForTimeout(900);
  assert.equal(await p.locator(".fp,.retention-dialog").count(), 0);
  await p.getByText(/Продолжение.*В отеле.*шаг 3/).waitFor();
  await shot(p, "paid-hotel");
  console.log("early, pending, paid, two webhooks passed");
  await ctx.close();
  const other = await session(390);
  const tab = other.p;
  await register(tab, "/app?mode=grammar");
  await tab.getByText(/Сначала можно попробовать/).waitFor();
  await button(tab, "Заказать кофе").click();
  await tab.getByText("Ответов 0 из 5").waitFor();
  const second = await other.ctx.newPage();
  await second.goto(base + "/app");
  await second.getByText("Ответов 0 из 5").waitFor();
  await tab.route("**/api/first-practice/answer", async (route) => {
    await new Promise((r) => setTimeout(r, 380));
    await route.fallback();
  });
  await tab.locator(".fp-input textarea").fill("Tea please");
  await second.locator(".fp-input textarea").fill("Tea please");
  await Promise.all([
    button(tab, "Отправить").click(),
    button(second, "Отправить").click(),
  ]);
  await second.getByText("Ответов 1 из 5").waitFor();
  await tab.getByText("Ответов 1 из 5").waitFor();
  await second.close();
  await tab.unroute("**/api/first-practice/answer");
  await ready(tab, 1);
  await tab.emulateMedia({ reducedMotion: "reduce" });
  await tab.locator(".fp-input textarea").fill("Timeout fixture");
  await button(tab, "Отправить").click();
  await tab.getByText(/Преподаватель не успел/).waitFor();
  await tab.route("**/api/first-practice/answer", (r) => r.abort());
  await tab.locator(".fp-input textarea").fill("Medium, please");
  await button(tab, "Отправить").click();
  await tab.getByText(/Связь прервалась/).waitFor();
  assert.equal(
    await tab.locator(".fp-input textarea").inputValue(),
    "Medium, please",
  );
  await tab.unroute("**/api/first-practice/answer");
  await button(tab, "Отправить").click();
  await tab.getByText("Ответов 2 из 5").waitFor();
  assert.equal(await tab.locator(".fp-typing").count(), 0);
  await ready(tab, 2);
  await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
  await tab.evaluate(() => localStorage.clear());
  await tab.reload();
  await tab.locator(".login-v2").waitFor();
  await register(tab, "/app?lesson=interview");
  await tab.getByText("Собеседование", { exact: true }).waitFor();
  assert.equal(await tab.getByText("Tea please", { exact: true }).count(), 0);
  await other.ctx.close();
  const direct = await session();
  await register(direct.p, "/subscribe");
  await direct.p.locator(".retention-dialog").waitFor();
  assert.equal(await direct.p.locator(".fp,.ob-v2").count(), 0);
  await direct.ctx.close();
  console.log(
    "direct purchase, two tabs, timeout, offline, account change, interview passed",
  );
  const tg = await session(390, "dark");
  // Only emulate the provider handshake. The subsequent session and practice calls use local JWT auth.
  await tg.p.route("**/api/auth/telegram", async (route) => {
    const registration = await tg.ctx.request.post(api + "/api/auth/register", {
      headers: { "X-ET-Platform": "telegram", "X-ET-Entry": "app" },
      data: {
        email: randomUUID() + "@qa.test",
        password: "SyntheticPractice42",
      },
    });
    await route.fulfill({
      json: { ...(await registration.json()), registered: true },
      headers: { "access-control-allow-origin": base },
    });
  });
  await tg.p.goto(
    base +
      "/#tgWebAppData=" +
      encodeURIComponent("auth_date=1234567&hash=synthetic") +
      "&tgWebAppVersion=7.6&tgWebAppPlatform=android",
  );
  await tg.p.getByText("Начинаю с нуля").click();
  await tg.p.getByText("Первые фразы").waitFor();
  await tg.ctx.close();
  console.log("Telegram WebView handshake emulation passed");
  const ad = await session(390);
  await ad.ctx.addInitScript(
    () =>
      window.top === window &&
      location.hostname === "127.0.0.1" &&
      localStorage.setItem("englishbot_admin_token", "synthetic-admin"),
  );
  await ad.p.goto(admin + "/#/subscription-offers");
  await ad.p.getByText("Первое знакомство → оплата").waitFor();
  await ad.p.locator(".pr .so-stats").waitFor();
  await shot(ad.p, "report");
  if (dir) await ad.p.screenshot({ path: dir + "/admin-mobile.png" });
  const download = ad.p.waitForEvent("download");
  await button(ad.p, "Скачать CSV").click();
  assert.equal((await download).suggestedFilename(), "first-practice.csv");
  await ad.ctx.close();
  assert.deepEqual(errors, []);
  console.log("admin, csv passed");
}
run()
  .catch(async (e) => {
    console.error(e.message);
    for (const c of browser?.contexts() || [])
      for (const p of c.pages()) {
        if (!p.isClosed())
          console.error((await p.locator("body").innerText()).slice(0, 490));
      }
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
