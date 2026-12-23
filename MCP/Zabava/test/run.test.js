// Прогон целиком на копии опросника: настоящий Chrome, без сайта и телефона.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { GAME_INFO, ask, done, openCabinet, start } from "../fixtures/cabinet.js";
import { ManualTest } from "../src/manual-test.js";

const PORTRAIT = ["Does the game completely fill the current screen?", "Is your game playable in the current screen?", "Is the game oriented right-side up?", "Are all buttons and UI elements functional, not overlapping, and working as expected?", "Is all text readable and not overlapping, distorted, or hidden?"];
const STEPS = [
  start(2, "Aspect ratio"), ...PORTRAIT.map((text) => ask(2, `${text}<br>Portrait 9:16`)), done(2),
  start(3, "Audio"), ask(3, "Does your game have audio?"),
  { section: 3, text: "Play through your game until audio is playing, then continue.", buttons: ["Continue"] },
  { section: 3, text: "This test checks if your game responds when the platform mutes audio.", buttons: ["Start Muting Test"] },
  ask(3, "Your game should now be muted. Is it muted?", { message: "mute" }), ask(3, "Your game should now be unmuted. Is it unmuted?", { message: "unmute" }), done(3),
  start(4, "Pause / resume"),
];

let cabinet;
before(async () => { cabinet = await openCabinet({ steps: STEPS }); });
after(() => cabinet?.browser.close());

test("прогон: останавливается на снимках, измеримое отвечает сам, отправку не нажимает", { timeout: 90_000 }, async () => {
  const { manual, phone, store, context, state } = cabinet;
  const opened = await manual.open(GAME_INFO, { scenario: { name: "копия", plan: { portrait: [{ tap: [0.5, 0.5] }, { wait_ms: 300, shot: "портрет: нажатие" }] } } });
  assert.equal(opened.progress, "Section 2 of 8 1 of 8 sections completed");
  assert.equal(opened.phone, "Телефон не подключён.");

  const first = await manual.run({ until: 3 });
  assert.equal(first.info.status, "needs_answer", JSON.stringify(first.info));
  assert.equal(Object.keys(first.info.questions).length, 5);
  assert.equal(first.info.questions.text_readable_portrait, PORTRAIT[4], "вопрос группы — полным текстом");
  await cabinet.send("interstitial");
  assert.ok(first.image.length > 1000);

  await assert.rejects(manual.run({ answers: { portait: { button: "Yes", evidence: "опечатка в ключе ответа" } } }), /Нет таких вопросов: portait/);
  const played = await manual.play([{ tap: [0.5, 0.5] }]);
  assert.ok(played.image, "после остановки играть можно как обычно, со снимком");

  const second = await manual.run({ until: 3, answers: { portrait: { button: "Yes", evidence: "Картинка занимает весь экран и отвечает на нажатия" } } });
  assert.equal(second.info.status, "section_done", JSON.stringify(second.info));
  assert.match(second.info.answered, /has_audio=Yes, muted=Yes, unmuted=Yes/);
  assert.deepEqual(played.info.ads, { Skip: 1 }, "реклама закрыта");
  // Кабинет сохраняет раздел только по «Next section»: показанное и записанное должны совпасть
  assert.match(second.info.progress, /Section 4 of 8 3 of 8/);
  assert.deepEqual([second.info.saved, state.saved], ["3/8", 3]);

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
  const { phone, store } = cabinet;
  const broken = new ManualTest({ browser: async () => { throw new Error("нет браузера"); }, hold() {} }, phone, store);
  await assert.rejects(broken.open({ id: 2, title: "Копия" }), /не открылся/);
  assert.equal(phone.stopped, 2);
  assert.equal(existsSync(store.folder(2)), false, "без ответов отчёт не создаётся");
});
