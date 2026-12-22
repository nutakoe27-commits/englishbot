import { build } from "vite";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { gzipSync } from "node:zlib";
await build({ build: { manifest: true } });
await writeFile(
  "dist/lucide.min.js",
  await readFile("node_modules/lucide/dist/umd/lucide.min.js"),
);
const outDir = "node_modules/.cache/et-render";
await build({
  build: {
    ssr: "src/render.tsx",
    outDir,
    emptyOutDir: true,
    copyPublicDir: false,
  },
});
const { pages, render } = await import("../" + outDir + "/render.js");
const host = "https://englishbot.krichigindocs.ru";
const template = await readFile("dist/index.html", "utf8");
const routes = Object.keys(pages);
const enc = (x) =>
  x.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
for (const path of [...routes, "/app", "/subscribe", "/404"]) {
  const [name, summary] = pages[path] || [
    path === "/404" ? "Страница не найдена" : "Занятия",
    "",
  ];
  const title = enc(name + " · English Tutor");
  const html = pages[path] || path === "/404" ? render(path) : "";
  const head =
    `<title>${title}</title>` +
    (pages[path]
      ? `
    <meta name="description" content="${enc(summary)}">
    <link rel="canonical" href="${host + path}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${enc(summary)}">
    <meta property="og:url" content="${host + path}">
    <meta property="og:image" content="${host}/og-cover.png">
    <meta property="og:type" content="website">
    <meta property="og:locale" content="ru_RU">`
      : '<meta name="robots" content="noindex,nofollow">');
  const file = "dist" + (path === "/" ? "/index" : path) + ".html";
  await mkdir(dirname(file), { recursive: true });
  await writeFile(
    file,
    template
      .replace(/<title>.*?<\/title>/, () => head)
      .replace(
        '<div id="root"></div>',
        () => '<div id="root">' + html + "</div>",
      ),
  );
}
// Legal documents retain their authored text. Add missing head tags only.
for (const [slug, description] of Object.entries({
  oferta:
    "Условия доступа к English Tutor, стоимость, продление, отмена и возврат оплаты.",
  "oferta-school":
    "Условия подключения школ к English Tutor, предоставление мест и оплата для организаций.",
})) {
  const file = "dist/" + slug + ".html";
  const legal = await readFile(file, "utf8");
  const extra =
    (legal.includes('rel="canonical"')
      ? ""
      : '<link rel="canonical" href="' + host + "/" + slug + '.html">') +
    (legal.includes('name="description"')
      ? ""
      : '<meta name="description" content="' + description + '">');
  await writeFile(file, legal.replace("</head>", extra + "</head>"));
}
await rm("dist/screenshots/README.md", { force: true });
const urls = [
  ...routes,
  "/angliyskiy-s-ii.html",
  "/oferta.html",
  "/oferta-school.html",
  "/privacy.html",
  "/terms.html",
];
await writeFile(
  "dist/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((path) => "  <url><loc>" + host + path + "</loc></url>").join("\n")}
</urlset>\n`,
);
const manifest = JSON.parse(await readFile("dist/.vite/manifest.json"));
const entry = manifest["index.html"];
for (const file of [entry.file, ...(entry.css || [])])
  console.log(
    "Initial",
    file,
    gzipSync(await readFile("dist/" + file)).length,
    "bytes gzip",
  );
await rm("dist/.vite/manifest.json");
