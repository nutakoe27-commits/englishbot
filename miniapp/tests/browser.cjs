const { chromium } = require("playwright");
const assert = require("node:assert/strict");
async function launch(run) {
  const server = (await import("../scripts/preview.mjs")).preview(
    process.env.BASELINE || "dist",
    !!process.env.BASELINE,
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  if (
    process.env.TEST_ORIGIN &&
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEST_ORIGIN)
  )
    throw Error("Local preview required");
  const base =
    process.env.TEST_ORIGIN || "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
  });
  try {
    const context = await browser.newContext({
      baseURL: base,
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
    const errors = [];
    context.on("page", (p) => {
      p.setDefaultTimeout(4000);
      p.on("pageerror", (e) => errors.push(String(e)));
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      if (url.pathname === "/api/me/level")
        return route.fulfill({
          json: {
            level: 1,
            lifetime_points: 0,
            into_level: 0,
            level_span: 25,
            progress_pct: 0,
          },
        });
      if (url.pathname.includes("pricing"))
        return route.fulfill({ status: 503, json: {} });
      if (url.pathname.startsWith("/api/"))
        return route.fulfill({
          json:
            url.pathname === "/api/me/progress"
              ? { streak: { current: 1 }, total_minutes: 2, total_words: 3 }
              : url.pathname === "/api/auth/me"
                ? {
                    id: 1,
                    first_name: "Alex",
                    has_subscription: true,
                    tutorial_done: true,
                  }
                : {},
        });
      return route.abort();
    });
    await run(context, base, browser);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}
module.exports = { launch };
