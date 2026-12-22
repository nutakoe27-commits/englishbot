const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
launch(async (ctx) => {
  for (const signed of [false, true]) {
    const page = await ctx.newPage();
    if (signed)
      await page.addInitScript(() =>
        localStorage.setItem("englishbot_jwt", "fixture"),
      );
    for (const url of [
      "/",
      "/schools",
      "/level",
      "/app",
      "/missing-route",
      "/?app=1",
    ]) {
      const r = await page.goto(url);
      await page
        .waitForFunction(() => document.querySelector("h1,.app-shell"))
        .catch(async () => {
          throw Error((await page.locator("body").innerText()).slice(0, 460));
        });
      const screen = await page.evaluate(() =>
        document.querySelector(".app-shell")
          ? "study"
          : document.querySelector(".login-v2")
            ? "auth"
            : document.querySelector("h1")?.innerText || "site",
      );
      console.log(
        signed ? "member" : "guest",
        url,
        r.status(),
        screen.replace(/\s+/g, " "),
      );
      if (!process.env.BASELINE) {
        if (url === "/app" || url.includes("?"))
          assert.equal(screen, signed ? "study" : "auth");
        else assert.ok(!["study", "auth"].includes(screen));
        assert.equal(r.status(), url.startsWith("/missing") ? 404 : 200);
      }
      if (url === "/")
        console.log(
          await page.evaluate(() => ({
            dom: Math.round(
              performance.getEntriesByType("navigation")[0]
                .domContentLoadedEventEnd,
            ),
            js: performance
              .getEntriesByType("resource")
              .filter(
                (e) => e.name.includes("/assets/") && e.name.endsWith(".js"),
              )
              .reduce((n, e) => n + e.decodedBodySize, 0),
          })),
        );
    }
    await page.close();
  }
});
