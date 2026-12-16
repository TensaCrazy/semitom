import puppeteer from "puppeteer-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = join(process.cwd(), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = createServer(async (req, res) => {
  try {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
    const data = await readFile(path);
    res.writeHead(200, { "Content-Type": types[extname(path)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: process.env.HOME + "/.cache/puppeteer/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell",
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
page.on("console", (m) => console.log("[browser]", m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(`http://127.0.0.1:${port}/tests/pitch-test.html`, { waitUntil: "load", timeout: 60000 });
await page.waitForFunction(() => window.__done === true, { timeout: 120000 });
const result = await page.$eval("#result", (el) => el.textContent);
console.log(result);

// Smoke test da interface principal
await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "load", timeout: 60000 });
await page.click("#demoBtn");
await new Promise((r) => setTimeout(r, 2500));
const ui = await page.evaluate(() => ({
  title: document.getElementById("trackTitle").textContent,
  playLabel: document.getElementById("playBtn").textContent,
  time: document.getElementById("timeCurrent").textContent,
  shift: document.getElementById("shiftValue").textContent,
}));
console.log("UI smoke:", JSON.stringify(ui));
await page.click("#shiftUpBtn");
await page.click("#shiftUpBtn");
const shiftAfter = await page.$eval("#shiftValue", (el) => el.textContent);
console.log("Shift apos +2 cliques:", shiftAfter);

await browser.close();
server.close();
const parsed = JSON.parse(result);
if (!parsed.allPass || shiftAfter !== "+2") process.exit(1);
console.log("TODOS OS TESTES DE NAVEGADOR PASSARAM");
