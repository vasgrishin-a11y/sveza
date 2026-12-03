// A static file server only. No application API or database is required.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const args = process.argv.slice(2),
  arg = (name, fallback) => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : args[i + 1];
  };
const port = Number(arg("--port", 4173)),
  root = resolve(arg("--root", "dist"));
const prefix =
  "/" +
  arg("--prefix", "/").split("/").filter(Boolean).join("/") +
  (arg("--prefix", "/").split("/").filter(Boolean).length ? "/" : "");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json",
  ".geojson": "application/geo+json",
  ".png": "image/png",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://static.local").pathname,
    );
    if (
      prefix !== "/" &&
      (pathname === "/" || pathname === prefix.slice(0, -1))
    ) {
      res.writeHead(302, { Location: prefix });
      res.end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    let file = resolve(root, pathname.slice(prefix.length) || "index.html");
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}).listen(port, "0.0.0.0", () =>
  console.log(`Статическое демо: http://0.0.0.0:${port}${prefix}`),
);
