const { launch } = require("./browser.cjs");
launch(async (_, base, browser) => {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 390, height: 844 },
      isMobile: true,
    });
    const p = await ctx.newPage();
    await ctx.route("**/*", (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    const client = await ctx.newCDPSession(p);
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 85,
      downloadThroughput: 200000,
      uploadThroughput: 95000,
    });
    await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await p.addInitScript(() => {
      window.lcp = 0;
      new PerformanceObserver((l) => {
        window.lcp = l.getEntries().at(-1).startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    await p.goto(base, { waitUntil: "networkidle" });
    await p.locator("h1").first().waitFor();
    await p.waitForTimeout(500);
    samples.push(
      await p.evaluate(() => {
        const local = performance
          .getEntriesByType("resource")
          .filter((x) => x.name.startsWith(location.origin));
        const bytes = (extension) =>
          local
            .filter((e) => e.name.endsWith(extension))
            .reduce((n, e) => n + e.encodedBodySize, 0);
        return {
          FCP: Math.round(
            performance.getEntriesByName("first-contentful-paint")[0]
              ?.startTime,
          ),
          LCP: Math.round(window.lcp),
          js: bytes(".js"),
          css: bytes(".css"),
          bytes:
            bytes("") +
            performance.getEntriesByType("navigation")[0].encodedBodySize,
        };
      }),
    );
    await ctx.close();
  }
  console.log(process.env.BASELINE ? "before" : "after", samples);
});
