const { launch } = require("./browser.cjs");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const folder = process.env.SHOTS;
if (folder) fs.mkdirSync(folder, { recursive: true });
const paths = fs
  .readFileSync("dist/sitemap.xml", "utf8")
  .split("<loc>")
  .slice(1)
  .map((s) => new URL(s.split("</loc>")[0]).pathname)
  .filter((x) => !x.endsWith(".html"));
launch(async (ctx) => {
  const p = await ctx.newPage();
  const issues = [];
  for (const width of [360, 390, 768, 1440]) {
    const height = width < 500 ? 820 : 1000;
    await p.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      await p.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      for (const path of paths) {
        await p.goto(path);
        await p.locator('html[data-theme="' + theme + '"] h1').waitFor();
        await p.evaluate(() => document.fonts.ready);
        const info = await p.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          header: document.querySelector(".lp-header")?.scrollWidth,
          bodyHeight: document.body.scrollHeight,
          visible: document.querySelector("h1").getBoundingClientRect().top,
        }));
        if (
          info.scroll > width + 1 ||
          info.header > width + 1 ||
          info.visible >= height
        )
          issues.push({ path, width, theme, ...info });
        if (
          folder &&
          [
            "/",
            "/dialogues/shop",
            "/level",
            "/android",
            "/speaking",
            "/schools",
            "/podcasts",
          ].includes(path)
        ) {
          await p.screenshot({
            path:
              folder +
              "/" +
              (path.slice(1).replace("/", "-") || "home") +
              "-" +
              width +
              "-" +
              theme +
              ".png",
          });
        }
      }
      console.log(width, theme, paths.length);
    }
    if (width < 900) {
      await p.goto("/dialogues/shop");
      await p.locator(".lp-burger").click();
      await p.locator(".lp-drawer__cta").waitFor();
      await p.keyboard.press("Escape");
      await p.locator(".lp-drawer__cta").waitFor({ state: "hidden" });
      await p.setViewportSize({ width, height: 410 });
      await p.locator("textarea").fill("a".repeat(350));
      await p.getByText("Сравнить с образцом").click();
      await p.getByText("Попробовать ещё раз").click();
      assert.ok(
        await p
          .locator("textarea")
          .evaluate((e) => e === document.activeElement),
      );
      await p.setViewportSize({ width, height });
      await p.goto("/?app=1");
      await p.getByText("Регистрация в English Tutor").waitFor();
      if (folder)
        await p.screenshot({ path: folder + "/signup-" + width + ".png" });
      await p.evaluate(() => sessionStorage.clear());
    }
  }
  await p.goto("/speaking");
  const toggle = p.locator(".lp-nav--desktop .et-icon-btn");
  await toggle.focus();
  await p.keyboard.press("Enter");
  await p.locator("html[data-theme=light]").waitFor();
  await p.keyboard.press("Space");
  await p.locator("html[data-theme=dark]").waitFor();
  await p.reload();
  assert.equal(
    await p.evaluate(() => localStorage.getItem("et_theme")),
    "dark",
  );
  assert.deepEqual(issues, []);
});
