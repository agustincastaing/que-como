#!/usr/bin/env node
// The App Store product page header (iOS 27): the video that plays by itself above the app's name. Draws
// scripts/store-header/scene.html frame by frame in headless Chrome and encodes it to Apple's spec, 3840 × 1646:
//   node scripts/store-header.mjs                  dist/store/header.mp4 and its poster, header.png
//   node scripts/store-header.mjs --draft          the same at half the size and half the frames, to look at
//   node scripts/store-header.mjs --at 0,9.4       only those seconds, as dist/store/header-<s>.png
// https://developer.apple.com/help/app-store-connect/reference/app-information/creative-assets-specifications/
// Apple's content rules: no prices, no logos of others, and what matters inside the safe area.
// Needs ffmpeg and Chrome (CHROME_BIN if it isn't found). With the photo masters in assets/recipes/source (or in
// RECIPE_SOURCE) the front plate is sharper; without them it uses the bundled 900 px photos.
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { light } from "../src/theme/tokens.ts";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist/store");
const DRAFT = process.argv.includes("--draft");
const FPS = DRAFT ? 30 : 60;
const started = Date.now();

// The week it shows. Short names, as you'd say them; each must be a dish of the catalog.
// focus/zoom: what to keep of the photo in the circle.
const WEEK = [
  { name: "Lunes", dish: { id: "milanesas-con-pure", name: "Milanesas con puré", zoom: 1.25, focus: [0.6, 0.85] } },
  { name: "Martes", dish: { id: "ensalada-cesar-con-pollo", name: "Ensalada César" }, instead: { id: "empanadas-de-carne", name: "Empanadas", zoom: 1.35, focus: [0.6, 0.6] } },
  { name: "Miércoles", dish: { id: "estofado-de-carne", name: "Estofado de carne", zoom: 1.15 } },
  { name: "Jueves", dish: { id: "wok-de-pollo", name: "Wok de pollo" } },
  { name: "Viernes", dish: { id: "pizza-casera", name: "Pizza casera" } },
  { name: "Sábado", dish: { id: "bife-con-ensalada", name: "Bife con ensalada", zoom: 1.35, focus: [0.3, 0.9] } },
  { name: "Domingo", dish: { id: "fideos-con-tuco", name: "Fideos con tuco" } },
];

const catalog = new Set(JSON.parse(readFileSync(join(root, "src/data/recipes.json"), "utf8")).map((r) => r.id));
const masters = process.env.RECIPE_SOURCE ?? join(root, "assets/recipes/source");
const url = (file) => pathToFileURL(file).href;
const withPhoto = (dish) => {
  if (!dish) return undefined;
  if (!catalog.has(dish.id)) throw new Error(`"${dish.id}" is not in the catalog`);
  const master = join(masters, `${dish.id}.jpg`);
  return { ...dish, photo: url(existsSync(master) ? master : join(root, `assets/recipes/${dish.id}.webp`)) };
};
const font = (dir) => url(join(root, `node_modules/@expo-google-fonts/hanken-grotesk/${dir}/HankenGrotesk_${dir}.ttf`));
const config = {
  scale: DRAFT ? 0.5 : 1,
  week: WEEK.map((d) => ({ ...d, dish: withPhoto(d.dish), instead: withPhoto(d.instead) })),
  palette: light,
  fonts: { medium: font("500Medium"), heavy: font("800ExtraBold") },
};

const browser = await openChrome();
try {
  const at = process.argv.includes("--at") ? process.argv[process.argv.indexOf("--at") + 1].split(",").map(Number) : null;
  mkdirSync(out, { recursive: true });
  const workers = at ? 1 : Math.max(1, Math.min(8, cpus().length >> 1));
  const scene = url(join(import.meta.dirname, "store-header/scene.html"));
  const pages = await Promise.all(Array.from({ length: workers }, () => browser.page(scene)));
  const [length] = await Promise.all(pages.map((p) => p(`setup(${JSON.stringify(config)})`)));
  if (at) {
    for (const t of at) writeFileSync(join(out, `header-${t}.png`), Buffer.from(await pages[0](`frame(${t})`), "base64"));
  } else {
    // The frame after the last one has to be the first one, or the loop jumps.
    const same = await pages[0](`(async () => (await frame(0)) === (await frame(LENGTH)))()`);
    if (!same) throw new Error("The loop doesn't close: the end is not the beginning");
    await encode(pages, Math.round(length * FPS));
  }
} finally {
  await browser.close();
}

/** Each page draws and encodes its own stretch; the stretches are joined as they are. */
async function encode(pages, frames) {
  const file = join(out, DRAFT ? "header-draft.mp4" : "header.mp4");
  const parts = mkdtempSync(join(out, "parts-"));
  try {
    const each = Math.ceil(frames / pages.length);
    await Promise.all(pages.map((page, i) => stretch(page, join(parts, `${i}.mp4`), i * each, Math.min(frames, (i + 1) * each))));
    writeFileSync(join(parts, "list.txt"), pages.map((_, i) => `file '${i}.mp4'\n`).join(""));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-i", join(parts, "list.txt"), "-c", "copy", "-movflags", "+faststart", file], { stdio: "inherit" });
  } finally {
    rmSync(parts, { recursive: true, force: true });
  }
  if (!DRAFT) writeFileSync(join(out, "header.png"), Buffer.from(await pages[0](`frame(0)`), "base64"));
  const info = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration,level:format=size", "-of", "compact=p=0", file], { encoding: "utf8" });
  console.log(`${file}\n${info.trim()}\n${Math.round((Date.now() - started) / 1000)} s`);
}

async function stretch(page, file, from, to) {
  // prettier-ignore
  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-framerate", String(FPS), "-i", "-",
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", DRAFT ? "veryfast" : "slow", "-crf", "15", "-profile:v", "high", "-threads", "2",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv", "-video_track_timescale", "15360", file], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((ok, fail) => ffmpeg.on("error", fail).on("close", (code) => (code ? fail(new Error(`ffmpeg: ${code}`)) : ok())));
  ffmpeg.stdin.on("error", () => {}); // if it stops reading, `done` says why
  for (let i = from; i < to; i++) {
    const png = Buffer.from(await page(`frame(${i / FPS})`), "base64");
    if (!ffmpeg.stdin.write(png)) await Promise.race([new Promise((r) => ffmpeg.stdin.once("drain", r)), done]);
  }
  ffmpeg.stdin.end();
  await done;
}

/** Headless Chrome over its debugging socket: enough to open a page and run something in it. */
async function openChrome() {
  const bin = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
  if (!bin) throw new Error("Chrome not found: set CHROME_BIN");
  const profile = mkdtempSync(join(tmpdir(), "store-header-"));
  // The scene is a local file that reads the photos' pixels back, which Chrome only allows with this flag. Ubuntu
  // doesn't let an unpackaged Chrome start its sandbox; the only page it opens is ours.
  const chrome = spawn(bin, ["--headless=new", "--remote-debugging-port=0", "--allow-file-access-from-files", "--force-color-profile=srgb", "--no-first-run", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", ...(process.platform === "linux" ? ["--no-sandbox"] : []), `--user-data-dir=${profile}`], { stdio: ["ignore", "ignore", "pipe"] });
  process.on("exit", () => chrome.kill());
  const address = await new Promise((ok, fail) => {
    let text = "";
    chrome.on("error", fail).on("exit", () => fail(new Error(`Chrome closed:\n${text}`)));
    chrome.stderr.on("data", (d) => {
      text += d;
      const m = /DevTools listening on (ws:\S+)/.exec(text);
      if (m) ok(m[1]);
    });
  });
  const socket = new WebSocket(address);
  await new Promise((ok, fail) => ((socket.onopen = ok), (socket.onerror = fail)));
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params, sessionId) =>
    new Promise((ok, fail) => {
      // A frame takes under a second: a minute without an answer is a page that hung.
      const late = setTimeout(() => fail(new Error(`${method}: no answer from Chrome`)), 60_000);
      waiting.set(++id, (m) => (clearTimeout(late), m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return {
    async page(address) {
      const { targetId } = await send("Target.createTarget", { url: address });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      // Chrome stops decoding and encoding images in a page it takes to be in the background.
      await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      const run = async (expression) => {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      };
      while (!(await run(`document.readyState === "complete" && typeof setup === "function"`))) await new Promise((r) => setTimeout(r, 50));
      return run;
    },
    async close() {
      const gone = new Promise((r) => chrome.removeAllListeners("exit").on("exit", r));
      chrome.kill();
      await gone;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}
