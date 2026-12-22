const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const origin = "http://127.0.0.1:4187";
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
  });
  try {
    const page = await browser.newPage({
      baseURL: origin,
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) =>
      new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
    );
    await page.goto("/_preview");
    await page.getByText("Войти как ученик").click();
    await page.locator(".mode-selector").waitFor();
    await page.goto("/dialogues/shop");
    await page.locator(".practice a").click();
    await page.locator("[data-scenario=shop]").waitFor();
    await page.goto("/_preview");
    await page.getByText("Открыть как гость").click();
    await page.locator(".guide-hero").waitFor();
    await page.goto("/level");
    await page.getByText("Начать тест", { exact: true }).first().click();
    for (let i = 0; i < 26; i++) {
      await page.locator(".lvl-choice").first().click();
      await page.locator(".lvl-next").click();
    }
    const level = await page.locator(".lvl-badge__cefr").innerText();
    const target = await page
      .locator(".guide-result a")
      .first()
      .getAttribute("href");
    assert.ok(target.includes("level=" + level));
    assert.ok(
      target.includes(
        level.startsWith("A") ? "lesson=introductions" : "lesson=interview",
      ),
    );
    await page.locator(".guide-result a").nth(1).click();
    await page.locator(".practice").waitFor();
    console.log(
      "Local preview student and 26 real anonymous questions, score and practice recommendation OK",
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
