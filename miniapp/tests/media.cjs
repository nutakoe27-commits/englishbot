const assert = require("node:assert/strict");
const { launch } = require("./browser.cjs");
launch(async (ctx) => {
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    window.audioLog = [];
    window.ym = (...payload) => window.audioLog.push(payload[2]);
    window.noVoice = false;
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => (window.noVoice ? [] : [{ lang: "en-GB" }]),
        speak: (u) => {
          window.audioLog.push("speak");
          u.onstart();
        },
        cancel: () => window.audioLog.push("cancel"),
        resume: () => window.audioLog.push("resume"),
        pause: () => window.audioLog.push("pause"),
      },
    });
    window.mediaCount = 0;
    window.streams = [];
    navigator.mediaDevices.getUserMedia = async () => {
      window.mediaCount++;
      if (window.deny) throw Error();
      const context = new AudioContext();
      const stream = context.createMediaStreamDestination().stream;
      window.streams.push(stream);
      return stream;
    };
  });
  await p.goto("/podcasts");
  const click = async (t) => p.getByText(t, { exact: true }).first().click();
  await click("▶ Послушать");
  await click("Пауза");
  await click("Продолжить");
  await click("↻ Сначала");
  await click("B2");
  const log = await p.evaluate(() => window.audioLog);
  assert.equal(log.filter((x) => x === "speak").length, 2);
  assert.equal(log.filter((x) => x === "pause").length, 1);
  assert.equal(log.filter((x) => x === "cancel").length, 2);
  await click("Расшифровка и фразы");
  await p.getByText(/When our high street/).waitFor();
  await click("It set aside time for vans");
  await p.getByText("Верно!").waitFor();
  await p.evaluate(() => (window.noVoice = true));
  await click("▶ Послушать");
  await p.getByText(/Английская озвучка недоступна/).waitFor();
  await p.goto("/speaking");
  assert.equal(await p.evaluate(() => window.mediaCount), 0);
  await p.evaluate(() => (window.deny = true));
  await click("Записать голос");
  await p.getByText(/Не удалось записать голос/).waitFor();
  await p.locator("textarea").fill("I usually read.");
  await click("Сравнить с образцом");
  await p.getByText("Нужная конструкция есть.").waitFor();
  await click("Попробовать ещё раз");
  await p.evaluate(() => (window.deny = false));
  await click("Записать голос");
  await p.waitForTimeout(380);
  await click("Остановить запись");
  await p.locator('audio[src^="blob:"]').waitFor();
  await click("Записать заново");
  await p.getByText("Остановить запись").waitFor();
  await click("B1 · Причина");
  await p.waitForFunction(
    () =>
      window.streams.length === 2 &&
      window.streams.every((stream) =>
        stream.getTracks().every((t) => t.readyState === "ended"),
      ),
  );
  assert.equal(await p.locator("audio").count(), 0);
  for (const name of ["demo_start", "demo_attempt", "demo_retry"])
    assert.equal(
      await p.evaluate(
        (n) => window.audioLog.filter((v) => v === n).length,
        name,
      ),
      1,
      name,
    );
  console.log(
    "speech controls, quiz, missing voice, mic denied, MediaRecorder, local playback, track release, events OK",
  );
});
