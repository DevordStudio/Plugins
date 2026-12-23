// Прогон целиком на копии опросника: настоящий Chrome, без сайта и телефона.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../src/client.js";
import { ManualTest } from "../src/manual-test.js";
import { Store } from "../src/storage.js";

const GAME = `<body style="margin:0"><canvas id="c" width="351" height="760"></canvas><script>
  const g = c.getContext("2d"); let taps = 0, muted = false;
  onpointerdown = () => taps++;
  const draw = (t) => { for (let i = 0; i < 40; i++) { g.fillStyle = "hsl(" + (t / 9 + i * 40 + taps * 90) % 360 + " 80% 50%)"; g.fillRect((i % 5) * 70, (i / 5 | 0) * 95, 70, 95); } requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
  const audio = new AudioContext(), tone = audio.createOscillator(), gain = audio.createGain();
  gain.gain.value = 0.1; tone.connect(gain).connect(audio.destination); tone.start();
  onmessage = ({ data }) => { gain.gain.value = data === "mute" ? 0 : 0.1; };
  setTimeout(() => { const ad = document.createElement("div"); ad.id = "__mcplayAdBreakOverlay"; ad.innerHTML = "<button>Skip</button>"; ad.onclick = () => ad.remove(); document.body.append(ad); }, 1500);
</script>`;
const PORTRAIT = ["Does the game completely fill the current screen?", "Is your game playable in the current screen?", "Is the game oriented right-side up?", "Are buttons and UI elements functional?", "Is all text readable?"];
const STEPS = [
  [2, "This section tests Aspect ratio with your Playable.", ["Start Aspect ratio certification"]],
  ...PORTRAIT.map((text) => [2, `${text}<br>Portrait 9:16`, ["Yes", "No"]]),
  [2, "Section completed", ["Next section"]],
  [3, "This section tests Audio with your Playable.", ["Start Audio certification"]],
  [3, "Does your game have audio?", ["Yes", "No"]],
  [3, "Play through your game until audio is playing, then continue.", ["Continue"]],
  [3, "Start the muting test", ["Start Muting Test"]],
  [3, "All audio should now be muted. Is it?", ["Yes", "No"], "mute"],
  [3, "All audio should now be unmuted. Is it?", ["Yes", "No"], "unmute"],
  [3, "Section completed", ["Next section"]],
];
const PAGE = `<body><div id="progress"></div><iframe style="border:0;width:351px;height:760px"></iframe>
  <div class="admin-playables-certification-checklist"><button>Submit for moderation</button><div id="step" class="admin-playables-certification-step--active"></div></div>
  <script>const steps = ${JSON.stringify(STEPS)}; let index = 0; const clicked = window.clicked = []; const frame = document.querySelector("iframe");
  const show = () => { const [section, text, buttons, message] = steps[index];
    progress.innerText = "Section " + section + " of 8\\n" + (section - 1) + " of 8 sections completed";
    step.innerHTML = "<p>" + text + "</p>"; if (message) frame.contentWindow.postMessage(message, "*");
    for (const label of buttons) { const button = document.createElement("button"); button.textContent = label;
      button.onclick = () => { clicked.push(label); if (/^Start .+ certification$/.test(label) && !frame.srcdoc) frame.srcdoc = ${JSON.stringify(GAME).replaceAll("</", "<\\/")}; index++; show(); }; step.append(button); } };
  show();</script>`;

let browser, context, manual;
const store = new Store({ root: mkdtempSync(join(tmpdir(), "zabava-")) });
const phone = { last: { ready: false, problem: "Телефон не подключён." }, stopped: 0, async start() { return this.last; }, async stop() { this.stopped++; return { restored: true }; } };

before(async () => {
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  context = await browser.newContext();
  await context.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  manual = new ManualTest({ browser: async () => context, hold() {} }, phone, store);
});
after(() => browser?.close());

test("прогон: останавливается на снимках, измеримое отвечает сам, отправку не нажимает", { timeout: 90_000 }, async () => {
  const opened = await manual.open({ id: 1, title: "Копия" }, { scenario: { name: "копия", plan: { portrait: [{ tap: [0.5, 0.5] }, { wait_ms: 300, shot: "портрет: нажатие" }] } } });
  assert.equal(opened.progress, "Section 2 of 8 1 of 8 sections completed");
  assert.equal(opened.phone, "Телефон не подключён.");

  const first = await manual.run({ until: 3 });
  assert.equal(first.info.status, "needs_answer", JSON.stringify(first.info));
  assert.equal(first.info.questions.length, 5);
  assert.ok(first.image.length > 1000);

  await assert.rejects(manual.run({ answers: { portait: { button: "Yes", evidence: "опечатка в ключе ответа" } } }), /Нет таких вопросов: portait/);
  const played = await manual.play([{ tap: [0.5, 0.5] }]);
  assert.ok(played.image, "после остановки играть можно как обычно, со снимком");

  const second = await manual.run({ until: 3, answers: { portrait: { button: "Yes", evidence: "Картинка занимает весь экран и отвечает на нажатия" } } });
  assert.equal(second.info.status, "section_done", JSON.stringify(second.info));
  assert.match(second.info.answered, /has_audio=Yes, muted=Yes, unmuted=Yes/);
  assert.ok((played.info.ads_skipped ?? second.info.ads_skipped ?? first.info.ads_skipped) >= 1, "реклама закрыта");

  const clicked = await context.pages()[0].evaluate(() => window.clicked);
  assert.ok(!clicked.includes("Submit for moderation"));
  const page = await manual.check();
  assert.deepEqual(page.problems, [], "страница копии опросника узнаётся целиком");
  const closed = await manual.close();
  assert.deepEqual({ ...closed, report: undefined }, { game: "Копия", answered: 8, report: undefined, phone: "настройки как до теста" });
  assert.equal(phone.stopped, 1);

  // Отчёт лежит в папке игры: ответы с обоснованиями и листы снимков, на которых агент их давал
  const report = JSON.parse(readFileSync(closed.report, "utf8"));
  assert.equal(report.answers.length, 8);
  assert.equal(report.game.title, "Копия");
  assert.ok(report.closed_at);
  const files = readdirSync(store.folder(1));
  assert.ok(report.sheets.length >= 1 && report.sheets.every((name) => files.includes(name)), files.join());
});

test("раздел не открылся: настройки телефона возвращаются", { timeout: 30_000 }, async () => {
  const broken = new ManualTest({ browser: async () => { throw new Error("нет браузера"); }, hold() {} }, phone, store);
  await assert.rejects(broken.open({ id: 2, title: "Копия" }), /не открылся/);
  assert.equal(phone.stopped, 2);
  assert.equal(existsSync(store.folder(2)), false, "без ответов отчёт не создаётся");
});
