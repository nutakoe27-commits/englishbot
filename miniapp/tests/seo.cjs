const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
launch(async (_, base, browser) => {
  const origin = "https://englishbot.krichigindocs.ru";
  const urls = (await (await fetch(base + "/sitemap.xml")).text())
    .split("<loc>")
    .slice(1)
    .map((s) => s.split("</loc>")[0]);
  assert.equal(urls.length, 20);
  const robots = await (await fetch(base + "/robots.txt")).text();
  assert.ok(robots.includes(origin + "/sitemap.xml"));
  const ctx = await browser.newContext({
    javaScriptEnabled: false,
    serviceWorkers: "block",
  });
  await ctx.route("**/*", (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  const p = await ctx.newPage();
  const titles = new Set(),
    desc = new Set(),
    heads = new Set(),
    links = new Set([
      "/sw.js",
      "/site.webmanifest",
      "/.well-known/assetlinks.json",
      "/og-cover.png",
      "/lucide.min.js",
    ]);
  for (const url of urls) {
    const path = url.slice(origin.length);
    assert.ok(/^\/[a-z.\/-]*$/.test(path));
    for (const query of [
      "",
      "?utm_source=fixture&mt_iid=synthetic&yclid=masked",
    ]) {
      const res = await p.goto(base + path + query);
      assert.equal(res.status(), 200, path);
      const html = await res.text();
      assert.doesNotMatch(
        html,
        /fixture|synthetic|masked|Bearer |eyJ[A-Za-z0-9_-]+\./,
      );
      assert.equal(await p.locator("html").getAttribute("lang"), "ru");
      assert.equal(await p.locator("h1").count(), 1, path);
      assert.equal(
        await p.locator("link[rel=canonical]").getAttribute("href"),
        url,
      );
      if (query) continue;
      titles.add(await p.title());
      heads.add(await p.locator("h1").innerText());
      if (!path.endsWith(".html")) {
        const description = await p
          .locator("meta[name=description]")
          .getAttribute("content");
        assert.ok(description.length > 55);
        desc.add(description);
        assert.equal(
          await p.locator('meta[property="og:url"]').getAttribute("content"),
          url,
        );
        assert.equal(
          await p
            .locator('meta[property="og:description"]')
            .getAttribute("content"),
          description,
        );
        assert.ok((await p.locator("body").innerText()).length > 500, path);
        assert.ok(await p.locator('a[href="/schools"]').count());
        assert.ok(await p.locator('a[href="/level"]').count());
      }
      for (const item of await p
        .locator("link[href],a[href],script[src],img[src]")
        .evaluateAll((el) => el.map((n) => n.href || n.src))) {
        const u = new URL(item);
        if (u.origin === base || u.origin === origin) links.add(u.pathname);
      }
    }
  }
  assert.equal(titles.size, 20);
  assert.equal(heads.size, 20);
  assert.equal(desc.size, 15);
  // The container sees plain HTTP behind the TLS terminator. Keep redirects relative.
  if (process.env.TEST_ORIGIN) {
    const r = await fetch(base + "/dialogues/shop/?step=1", { redirect: "manual" });
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "/dialogues/shop?step=1");
  }
  for (const path of links) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.ok((await r.arrayBuffer()).byteLength > 0, path);
  }
  for (const path of [
    "/app",
    "/subscribe",
    "/offline.html",
    "/missing",
    "/dialogues/does-not-exist",
  ]) {
    const r = await fetch(base + path);
    assert.equal(
      r.status,
      path.startsWith("/missing") || path.includes("does-not") ? 404 : 200,
      path,
    );
    assert.match(await r.text(), /name="robots" content="noindex/);
    if (["/app", "/subscribe"].includes(path))
      assert.match(r.headers.get("cache-control"), /no-store/);
  }
  assert.ok(
    Array.isArray(
      await (await fetch(base + "/.well-known/assetlinks.json")).json(),
    ),
  );
  const manifest = await (await fetch(base + "/site.webmanifest")).json();
  assert.equal(manifest.start_url, "/?source=pwa");
  for (const icon of manifest.icons)
    assert.ok((await fetch(new URL(icon.src, base))).ok, icon.src);
  console.log(
    "No JS: 20 canonical URLs x2, titles, 15 descriptions and Open Graph,",
    links.size,
    "internal paths, private shells, 404, robots and manifest OK",
  );
  await ctx.close();
});
