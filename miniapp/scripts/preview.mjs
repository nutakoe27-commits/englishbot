import { gzipSync } from "node:zlib";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};
export function preview(root = "dist", baseline = false) {
  const dir = resolve(root);
  return createServer((req, res) => {
    let pathname =
      new URL(req.url, "http://localhost").pathname.replace(/\/+$/, "") ||
      "/index.html";
    let filename = [pathname, pathname + ".html"]
      .map((x) => dir + x)
      .find((x) => existsSync(x) && statSync(x).isFile());
    if (!filename) {
      res.statusCode = baseline ? 200 : 404;
      filename = dir + (baseline ? "/index.html" : "/404.html");
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Type",
      types[extname(filename)] || "application/octet-stream",
    );
    const body = readFileSync(filename);
    if (
      /gzip/.test(req.headers["accept-encoding"] || "") &&
      /\.(html|css|js|json|svg|xml)$/.test(filename)
    ) {
      res.setHeader("Content-Encoding", "gzip");
      res.end(gzipSync(body, { level: 4 }));
    } else res.end(body);
  });
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  preview().listen(4187, "127.0.0.1", () =>
    console.log("http://127.0.0.1:4187"),
  );
