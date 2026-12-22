const { launch } = require("./browser.cjs");
const assert = require("node:assert/strict");
launch(async (ctx) => {
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    localStorage.setItem("englishbot_jwt", "fixture");
    localStorage.setItem(
      "englishbot.tutorSettings.v1",
      JSON.stringify({ mode: "chat" }),
    );
    window.sockets = [];
    window.WebSocket = class {
      constructor(url) {
        window.sockets.push(url);
      }
      close() {}
    };
  });
  await p.goto("/speaking");
  for (const href of [
    "/speaking/interview",
    "/speaking/travel",
    "/dialogues",
    "/level",
  ])
    assert.ok(await p.locator('main a[href="' + href + '"]').count());
  await p.goto("/dialogues");
  const count = await p.locator(".scene-list a").count();
  assert.ok(count >= 2);
  await p.locator(".guide-catalog").getByText("A2", { exact: true }).click();
  await p.locator('.scene-list a[href^="/dialogues/shop"]').click();
  await p
    .locator(".guide-kicker")
    .filter({ hasText: "Твоя реплика · A2" })
    .waitFor();
  await p.getByText("Скрыть · Покупатель").click();
  assert.equal(await p.locator(".dialogue li details").count(), 3);
  assert.equal(
    await p.locator(".dialogue li details b").first().isVisible(),
    false,
  );
  await p.locator(".dialogue li summary").first().click();
  assert.ok(await p.locator(".dialogue li details b").first().isVisible());
  const tests = [
    ["/dialogues/shop", 2, "Could you check another store?", /another store/],
    [
      "/dialogues/shop",
      3,
      "Would you like to try another pair on?",
      /customer/,
    ],
    ["/dialogues/airport", 1, "A window seat, please.", /window seat/],
    [
      "/speaking/interview",
      2,
      "As a result, we sold out.",
      /interviewer.*results/,
    ],
    ["/speaking/travel", 1, "Can I check in after nine?", /late check-in/],
  ];
  for (const [path, index, phrase, role] of tests) {
    await p.goto(path);
    assert.ok((await p.locator(".dialogue li").count()) >= 6);
    await p.locator(".scene-steps button").nth(index).click();
    await p.locator("textarea").fill(phrase);
    await p.getByText("Сравнить с образцом").click();
    await p.getByText("Нужная конструкция есть.").waitFor();
    await p.locator(".practice a").click();
    const label = await p.locator("[data-scenario]").innerText();
    assert.ok(label.includes("шаг " + (index + 1)));
    await p.locator(".conversation-start button").click();
    await p.waitForFunction(() => window.sockets.length);
    const params = new URL(await p.evaluate(() => window.sockets[0]))
      .searchParams;
    assert.match(params.get("role_custom"), role);
    assert.ok(label.includes(params.get("level")));
    console.log(path, index, "role and socket OK");
  }
});
