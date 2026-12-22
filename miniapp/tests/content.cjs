const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const vm = require("node:vm");
const bundle = buildSync({
  stdin: {
    contents: `export * from './src/site/routes';export * from './src/site/scenes';export * from './src/site/Practice';export * from './src/site/Podcasts';export * from './src/entry';`,
    resolveDir: process.cwd(),
  },
  write: false,
  bundle: true,
  format: "cjs",
  jsx: "automatic",
  define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
});
const out = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: out,
  URL,
  URLSearchParams,
});
const { pages, topics, scenes, evening, episodes, resolveEntry, practiceLink } =
  out.exports;
test("every scene has a translated sample, matching steps, valid role and working answer key", () => {
  assert.equal(Object.keys(pages).length, 15);
  const all = {
    ...scenes,
    speaking: { tasks: evening },
    podcasts: { tasks: episodes.map((x) => x.prompt) },
  };
  for (const [id, scene] of Object.entries(all)) {
    assert.ok(
      Object.keys(pages).some((s) => s.endsWith("/" + id)),
      id,
    );
    if (scene.lines) {
      assert.ok(scene.lines.length >= 6, id);
      assert.ok(
        scene.lines.every(([a, b]) => a.trim().length && /[а-я]/i.test(b)),
        id,
      );
      assert.ok(pages[scene.next], id);
    }
    assert.equal(scene.tasks.length, topics[id].next?.length || 1, id);
    for (const [index, item] of scene.tasks.entries()) {
      const { level = "B1", reverse = false, link, sample, check } = item;
      const role = reverse
        ? topics[id].partner
        : topics[id].next?.[index] || topics[id].role;
      assert.match(role, /^[a-zA-Z0-9 '-]{1,80}$/);
      if (link) assert.ok(pages[link], link);
      assert.match(sample, check, id + " step " + index);
      const entry = resolveEntry(
        new URL(
          practiceLink(id, level, index, reverse),
          "https://example.invalid",
        ),
        false,
      );
      assert.equal(entry.lesson.id, id);
      assert.equal(entry.lesson.step, index);
      assert.equal(entry.lesson.level, level);
      assert.equal(entry.lesson.reverse, reverse);
    }
  }
});
test("only supported targets are parsed and a payment takes priority", () => {
  const get = (str, installed = false) =>
    resolveEntry(new URL(str, "https://example.invalid"), installed);
  assert.equal(get("/app?lesson=__proto__").lesson, undefined);
  assert.equal(get("/app?lesson=shop&step=500&level=Z7").lesson.step, 0);
  assert.equal(get("/?promo=https://other.invalid/").study, false);
  assert.equal(get("/?app=1&mode=invalid", true).mode, null);
  assert.equal(get("/?battle=22_b&payment_id=49&mode=speaking").mode, null);
  assert.equal(get("/?battle=22_b&payment_id=49").battle, null);
  assert.equal(get("/?battle=22_b").battle.side, "b");
  assert.equal(get("/?school=demo_1").school, "demo_1");
  assert.equal(get("/?payment_id=44&org=1").path, "/schools");
  assert.equal(get("/level", true).mode, "level");
  assert.equal(get("/podcasts", true).mode, "listening");
  assert.equal(get("/bogus", true).study, false);
});
