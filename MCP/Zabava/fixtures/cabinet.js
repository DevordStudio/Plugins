// Копия страницы «Ручного теста» для проверок: опросник, запись раздела, кнопка «Full screen» над игрой, предупреждения, реклама.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../src/client.js";
import { ManualTest } from "../src/manual-test.js";
import { Store } from "../src/storage.js";

/** Игра стоит на другом адресе, как и настоящее превью. Нажатия и кнопки рекламы пишутся в window.seen. */
const GAME = `<body style="margin:0;overflow:hidden"><canvas id="c" width="351" height="760" style="width:100vw;height:100vh;display:block;touch-action:none"></canvas><script>
  const g = c.getContext("2d"), seen = window.seen = { taps: [], touches: [], ads: [] }; let taps = 0;
  onpointerdown = (e) => { taps++; if (e.target === c) seen.taps.push([e.clientX / innerWidth, e.clientY / innerHeight]); };
  for (const type of ["touchstart", "touchmove", "touchend"]) c.addEventListener(type, (e) => seen.touches.push(type + ":" + e.touches.length));
  const paint = (t) => { for (let i = 0; i < 40; i++) { g.fillStyle = "hsl(" + (t / 9 + i * 40 + taps * 90) % 360 + " 80% 50%)"; g.fillRect((i % 5) * 70, (i / 5 | 0) * 95, 70, 95); } };
  const draw = (t) => { paint(t); requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
  const audio = new AudioContext(), tone = audio.createOscillator(), gain = audio.createGain();
  gain.gain.value = 0.1; tone.connect(gain).connect(audio.destination); tone.start();
  const real = window.requestAnimationFrame.bind(window); let waiting = [];
  const ad = (labels) => { const box = document.createElement("div"); box.id = "__mcplayAdBreakOverlay"; box.style = "position:fixed;inset:0;background:#000";
    for (const label of labels) { const button = document.createElement("button"); button.textContent = label; button.onclick = () => { seen.ads.push(label); box.remove(); }; box.append(button); } document.body.append(box); };
  onmessage = ({ data }) => {
    if (data === "mute") gain.gain.value = 0;
    if (data === "unmute") gain.gain.value = 0.1;
    if (data === "interstitial") ad(["Skip"]);
    if (data === "rewarded") ad(["Grant Reward", "Close without Reward"]);
    // Пауза: кадры встали сразу, а последняя дорисовка пришла через несколько секунд
    if (data === "pause") { gain.gain.value = 0; window.requestAnimationFrame = (call) => waiting.push(call); const late = setInterval(() => paint(Math.random() * 9999), 200); setTimeout(() => clearInterval(late), 6000); }
  };
</script>`;

const page = ({ steps, alerts, passed }) => `<body style="margin:0"><div id="progress"></div>
  <div style="position:relative;width:min-content"><iframe style="border:0;display:block;width:351px;height:760px" allow="autoplay"></iframe><button aria-label="Full screen" style="position:absolute;left:0;top:0;width:36px;height:36px"></button></div>
  ${alerts ? `<div class="admin-runtime-alert" role="alert"><span>Runtime integrity alerts</span><div class="admin-runtime-alert__list"></div><button class="admin-runtime-alert__toggle">Show all</button></div>` : ""}
  <div class="admin-playables-certification-checklist"><button>Submit for moderation</button><button>Start checklist again</button><div id="step" class="admin-playables-certification-step--active"></div></div>
  <script>const steps = ${JSON.stringify(steps)}; let index = 0; const clicked = window.clicked = []; const frame = document.querySelector("iframe");
  const rows = ${JSON.stringify(alerts ?? [])}, list = document.querySelector(".admin-runtime-alert__list");
  const fill = (count) => { list.innerHTML = ""; for (const [kind, text] of rows.slice(0, count)) { const row = document.createElement("p"); row.className = "admin-runtime-alert__row admin-runtime-alert__row--" + kind; row.textContent = text; list.append(row); } };
  if (list) { fill(2); document.querySelector(".admin-runtime-alert__toggle").onclick = () => { list.classList.add("admin-runtime-alert__list--expanded"); fill(99); }; }
  const show = () => { const { section, text, buttons, message, flicker, landscape } = steps[index]; let blinks = flicker ?? 0;
    progress.innerText = "Section " + section + " of 8\\n" + (${passed} + steps.slice(0, index).filter((item) => item.buttons.includes("Next section")).length) + " of 8 sections completed";
    step.innerHTML = "<p>" + text + "</p>"; if (message) frame.contentWindow.postMessage(message, "*");
    if (landscape) { frame.style.transition = "width 1s, height 1s"; frame.style.width = "844px"; frame.style.height = "390px"; }
    for (const label of buttons) { const button = document.createElement("button"); button.textContent = label;
      // Кабинет перезапускает игру: кнопка видна при чтении страницы и пропадает до нажатия
      if (blinks) Object.defineProperty(button, "innerText", { get() { if (blinks-- > 0) setTimeout(() => { button.hidden = true; setTimeout(() => { button.hidden = false; }, 700); }); return label; } });
      button.onclick = () => { clicked.push(label);
        if (/^Start .+ certification$/.test(label) && !frame.src) frame.src = "https://preview.example/game";
        if (label === "Next section") fetch("/api/testing/games/1/versions/2/manual-test-checklist", { method: "POST" });
        index++; show(); }; step.append(button); } };
  show();</script>`;

/** steps: { section, text, buttons, message, flicker, landscape }; pages — что отдавать при каждой загрузке страницы (последнее повторяется). */
export async function openCabinet({ steps, pages = [steps], alerts, passed = 1, saves = true, options = {} }) {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  const context = await browser.newContext();
  const state = { saved: passed, loads: 0 };
  await context.route("**/*", (route) => {
    const request = route.request();
    if (request.url().startsWith("https://preview.example/")) return route.fulfill({ contentType: "text/html", body: GAME });
    if (request.method() === "POST") {
      if (saves) state.saved++;
      return route.fulfill({ contentType: "application/json", body: "{}" });
    }
    return route.fulfill({ contentType: "text/html", body: page({ steps: pages[Math.min(state.loads++, pages.length - 1)], alerts, passed }) });
  });
  const names = ["startup", "aspect_ratio", "audio", "pause_resume", "cloud_save", "gameplay", "ui", "mobile"];
  const client = {
    browser: async () => context, hold() {},
    get: async () => ({ draft_version: { archive: { id: 7 }, manual_test_checklist: { archiveId: 7, sections: Object.fromEntries(names.map((name, index) => [name, { status: index < state.saved ? "passed" : "not_started" }])) } } }),
  };
  const phone = { last: { ready: false, problem: "Телефон не подключён." }, stopped: 0, async start() { return this.last; }, async stop() { this.stopped++; return { restored: true }; } };
  const store = new Store({ root: mkdtempSync(join(tmpdir(), "zabava-")) });
  const manual = new ManualTest(client, phone, store, { reopenPauses: [100, 100], saveTimeout: 1500, ...options });
  const site = () => context.pages()[0];
  const game = () => site().frames().find((frame) => frame.url().startsWith("https://preview.example/"));
  return { browser, context, manual, phone, store, state, site, game, seen: () => game().evaluate(() => window.seen), send: (message) => game().evaluate((data) => postMessage(data, "*"), message) };
}

export const GAME_INFO = { id: 1, title: "Копия", draft_version: { archive: { id: 7, original_name: "build.zip", checksum: "abc" } } };
export const start = (section, name) => ({ section, text: `This section tests ${name} with your Playable.`, buttons: [`Start ${name} certification`] });
export const ask = (section, text, extra) => ({ section, text, buttons: ["Yes", "No"], ...extra });
export const done = (section) => ({ section, text: "Section completed", buttons: ["Next section"] });
