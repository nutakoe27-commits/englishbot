const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
launch(async (_, base, browser) => {
  // Serve v1 then v2 at the same scope, without changing project files.
  const old = process.env.OLD_BUILD
    ? fs.readFileSync(process.env.OLD_BUILD + "/sw.js", "utf8")
    : fs.readFileSync("dist/sw.js", "utf8").replace("et-v2", "et-v1");
  let before = true;
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (before && req.url === "/sw.js") {
      res.setHeader("content-type", "text/javascript");
      return res.end(old);
    }
    const local = await fetch(base + req.url);
    res.setHeader("content-type", local.headers.get("content-type"));
    res.statusCode = local.status;
    res.end(Buffer.from(await local.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + server.address().port;
  const offlineBrowser = await browser
    .browserType()
    .launch({
      executablePath: process.env.CHROME_BIN,
      args: [
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--no-proxy-server",
      ],
    });
  const ctx = await offlineBrowser.newContext({
    baseURL: origin,
    serviceWorkers: "allow",
  });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8500);
    await p.goto("/speaking");
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await p.waitForFunction(async () =>
      (await caches.keys()).includes("et-v1"),
    );
    await p.evaluate(async () => {
      const old = await caches.open("et-v1");
      await old.put("/", new Response("obsolete"));
      await caches.open("unrelated");
    });
    before = false;
    await p.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      await r.update();
    });
    await p.waitForFunction(async () => {
      const keys = await caches.keys();
      return (
        keys.includes("et-v2") &&
        keys.includes("unrelated") &&
        !keys.includes("et-v1")
      );
    });
    await p.goto("/dialogues/shop");
    await p.locator(".practice").waitFor();
    assert.match(await p.locator("h1").innerText(), /магазине/);
    await p.waitForLoadState("networkidle");
    await p
      .locator('.lp-footer a[href="/android"]')
      .click({ noWaitAfter: true });
    await p.locator(".guide-shots").waitFor();
    const paths = await p.evaluate(async () => {
      const c = await caches.open("et-v2");
      return (await c.keys()).map((x) => new URL(x.url).pathname);
    });
    assert.ok(paths.includes("/offline.html"));
    assert.ok(
      !paths.some((x) =>
        ["/", "/app", "/android", "/dialogues/shop"].includes(x),
      ),
    );
    await ctx.setOffline(true);
    await p.goto("/app");
    assert.equal(await p.locator("h1").innerText(), "Нет соединения");
    console.log(
      "SW upgrade v1 → v2, unrelated cache retained, no HTML substitution, offline screen OK",
    );
  } finally {
    await ctx.close();
    await offlineBrowser.close();
    server.close();
  }
});
