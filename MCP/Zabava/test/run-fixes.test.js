// Случаи, на которых прогон ломался на настоящем кабинете.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { GAME_INFO, ask, done, openCabinet, start } from "../fixtures/cabinet.js";

const yes = (evidence) => ({ button: "Yes", evidence });
const withCabinet = (name, setup, run) => test(name, { timeout: 90_000, concurrency: true }, async () => {
  const cabinet = await openCabinet(setup);
  try { await run(cabinet); } finally { await cabinet.browser.close(); }
});
const UI = [start(7, "User interface"), ask(7, "Does your game have an in-game exit or quit button? (Playables disallow this.)"), ask(7, "Do all buttons across menus, settings, and overlays work correctly?"), done(7), start(8, "Mobile")];
const AUDIO = [start(3, "Audio"), ask(3, "Does your game have audio?"), done(3), start(4, "Pause / resume")];

test.describe("прогон на копии кабинета", { concurrency: 4 }, () => {
  withCabinet("кабинет не записал раздел: расхождение видно и в run, и в close", { steps: UI, passed: 6, saves: false }, async ({ manual }) => {
    await manual.open(GAME_INFO);
    const facts = { exit_button: { button: "No", evidence: "В меню и настройках кнопки выхода нет" }, buttons_work: yes("Все кнопки меню нажаты и сработали") };
    const { info } = await manual.run({ until: 7, answers: facts });
    assert.equal(info.status, "section_done", JSON.stringify(info));
    assert.match(info.not_saved, /показывает 7 из 8, а в черновике 6\/8/);
    assert.match((await manual.close()).not_saved, /6\/8/);
  });

  withCabinet("пошаговый проход: close сам нажимает «Next section»", { steps: UI, passed: 6 }, async ({ manual, state, site }) => {
    await manual.open(GAME_INFO);
    await manual.answer({ button: "Start User interface certification" });
    await manual.answer({ button: "No", evidence: "В меню и настройках кнопки выхода нет", quiet: true, wait_ms: 0 });
    await manual.answer({ button: "Yes", evidence: "Все кнопки меню нажаты и сработали", quiet: true, wait_ms: 0 });
    assert.equal(state.saved, 6);
    assert.ok(!(await site().evaluate(() => window.clicked)).includes("Next section"));
    assert.equal((await manual.close()).saved, "7/8");
    assert.equal(state.saved, 7);
  });

  withCabinet("rewarded: награда по умолчанию, отказ по выбору, снимок необязателен", { steps: AUDIO }, async ({ manual, send, seen }) => {
    await manual.open(GAME_INFO);
    await manual.answer({ button: "Start Audio certification" });
    await send("rewarded");
    const granted = await manual.play([{ tap: [0.5, 0.5] }], { image: false });
    assert.deepEqual(granted.info.ads, { "Grant Reward": 1 });
    assert.equal(granted.image, undefined, "image: false — без снимка");
    assert.ok(granted.info.game.fps > 0, "измерения остаются");
    await send("rewarded");
    await manual.play([{ ad: "refuse" }]);
    assert.deepEqual((await seen()).ads, ["Grant Reward", "Close without Reward"]);
  });

  withCabinet("кнопка «Yes» пропала до нажатия: прогон перечитывает страницу и продолжает", { steps: [start(3, "Audio"), ask(3, "Does your game have audio?", { flicker: 3 }), done(3), start(4, "Pause / resume")], passed: 2 }, async ({ manual, state }) => {
    await manual.open(GAME_INFO);
    const { info } = await manual.run({ until: 3 });
    assert.deepEqual([info.status, info.answered, info.saved, state.saved], ["section_done", "has_audio=Yes", "3/8", 3], JSON.stringify(info));
    assert.equal((await manual.close({ full: true })).answers.length, 1, "повторное нажатие не задваивает ответ");
  });

  withCabinet("ошибка посреди прогона: данные ответы не теряются, точка под кнопкой кабинета названа", {
    steps: [start(3, "Audio"), ask(3, "Does your game have audio?"), ask(3, "Does your game have separate in-game audio settings (music / SFX)?")] }, async ({ manual, seen }) => {
    await manual.open(GAME_INFO);
    const { info } = await manual.run({ plan: { settings: [{ tap: [0.03, 0.015] }] } });
    assert.equal(info.status, "error", JSON.stringify(info));
    assert.equal(info.answered, "has_audio=Yes");
    assert.match(info.error, /0\.03,0\.015 .*«Full screen»/);
    assert.equal((await seen()).taps.length, 0);
    const next = await manual.run({ plan: { settings: [{ tap: [0.5, 0.5] }] } });
    assert.equal(next.info.status, "needs_answer", "после ошибки тест продолжается");
  });

  withCabinet("поворот: нажатие ждёт, пока окно игры перестанет менять размер", { steps: [...AUDIO.slice(0, 1), { section: 3, text: "Next, we'll test landscape", buttons: ["Continue"] }, { ...ask(3, "Is your game playable in the current screen?<br>Landscape 16:9"), landscape: true }] }, async ({ manual, seen, send }) => {
    await manual.open(GAME_INFO);
    await manual.answer({ button: "Start Audio certification" });
    await manual.play([{ tap: [0.5, 0.5] }], { image: false });
    await manual.answer({ button: "Continue", wait_ms: 50, quiet: true });
    const { info } = await manual.play([{ tap: [0.9, 0.9] }], { image: false });
    assert.deepEqual([info.game.width, info.game.height], [844, 390]);
    const [x, y] = (await seen()).taps.at(-1);
    assert.ok(Math.abs(x - 0.9) < 0.01 && Math.abs(y - 0.9) < 0.01, `${x}, ${y}`);
  });

  withCabinet("бег с прыжком: два пальца одновременно", { steps: AUDIO }, async ({ manual, seen }) => {
    await manual.open(GAME_INFO);
    await manual.answer({ button: "Start Audio certification" });
    await manual.play([{ drag: { from: [0.25, 0.9], to: [0.25, 0.8] }, tap: [0.8, 0.9], hold_ms: 500 }], { image: false });
    const { touches } = await seen();
    assert.equal(touches[0], "touchstart:1");
    // Второй палец нажат и отпущен, пока первый держит джойстик, и только потом отпущен первый
    assert.deepEqual(touches.filter((item) => !item.startsWith("touchmove")), ["touchstart:1", "touchstart:2", "touchend:1", "touchend:0"]);
  });

  // Последнего шага в копии нет, поэтому вопрос не сменяется, что ни нажимай
  withCabinet("кабинет не принимает ответ: прогон останавливается, ответ в отчёте один", { steps: AUDIO.slice(0, 2) }, async ({ manual }) => {
    await manual.open(GAME_INFO);
    const { info } = await manual.run({});
    assert.match(info.error, /не принимает ответ на вопрос has_audio/);
    assert.equal((await manual.close()).answered, 1);
  });

  withCabinet("пауза: измерение повторяется, пока картинка не замрёт", { steps: [start(4, "Pause / resume"),
    { section: 4, text: "This test checks if your game pauses when the platform sends onPause.", buttons: ["Start"] },
    ask(4, "While paused, did gameplay, music, network activity, and rendering stop?", { message: "pause" }), done(4), start(5, "Cloud save")], passed: 3 }, async ({ manual }) => {
    await manual.open(GAME_INFO);
    const { info } = await manual.run({ until: 4 });
    assert.deepEqual([info.status, info.answered], ["section_done", "paused=Yes"], JSON.stringify(info));
  });

  withCabinet("предупреждения кабинета попадают в ответ целиком, снимок страницы краткий", { steps: AUDIO, alerts: [["error", "gameReady was called twice"], ["warning", "Console warning: Shader not found (3)"], ["warning", "Third row, hidden until Show all"]] }, async ({ manual }) => {
    await manual.open(GAME_INFO);
    const short = await manual.look("page");
    assert.deepEqual(short.info.runtime_alerts, ["error: gameReady was called twice", "warning: Console warning: Shader not found (3)", "warning: Third row, hidden until Show all"]);
    assert.equal(short.info.questionnaire, undefined);
    assert.ok(short.info.buttons.includes("Start Audio certification"));
    const full = await manual.look("page", { full: true });
    assert.match(full.info.questionnaire, /This section tests Audio/);
    const width = (image) => { for (let i = 2; ; i += 2 + image.readUInt16BE(i + 2)) if (image[i + 1] === 0xc0) return image.readUInt16BE(i + 7); };
    assert.deepEqual([width(short.image), width(full.image)], [800, 1600]);
    assert.equal((await manual.run({ until: 3 })).info.runtime_alerts?.length, 3);
  });

  const STUCK = [start(1, "Startup"), { section: 1, text: "The game has not called gameReady in 30 seconds. Answer based on what you see in the preview.", buttons: [] }];
  const GOOD = [start(1, "Startup"), ask(1, "Was gameReady called while non-interactive... gameReady called while non-interactable?")];
  withCabinet("игра не скачалась: раздел открывается заново, план и отчёт остаются", { steps: GOOD, pages: [STUCK, GOOD], passed: 0 }, async ({ manual, state, context, store }) => {
    // Превью при первой загрузке не отвечает
    let blocked = true;
    await context.route("https://preview.example/**", (route) => blocked ? route.abort() : route.fallback());
    await manual.open(GAME_INFO);
    context.pages()[0].on("framenavigated", () => { if (state.loads > 1) blocked = false; });
    const plan = { ui: [{ tap: [0.5, 0.5] }] };
    const { info } = await manual.run({ plan });
    assert.deepEqual([info.status, info.reopened, state.loads], ["needs_answer", 1, 2], JSON.stringify(info));
    assert.match(info.questions.loading_at_game_ready, /«Yes» = в игре проблема/);
    assert.deepEqual(manual.plan, plan);
    const { report } = await manual.close();

    // Повторное открытие той же сборки: план на месте, отчёт тот же
    const again = await manual.open(GAME_INFO);
    assert.deepEqual([again.plan_kept, manual.plan], [["ui"], plan]);
    await manual.run({});
    assert.equal((await manual.close()).report, report);
    assert.equal(readdirSync(store.folder(1)).filter((name) => name.endsWith(".json")).length, 1);
    assert.equal(JSON.parse(readFileSync(report, "utf8")).opened.length, 2);

    // Другая сборка — другой отчёт
    await manual.open({ ...GAME_INFO, draft_version: { archive: { id: 8, original_name: "new.zip", checksum: "def" } } });
    await manual.run({});
    const other = (await manual.close()).report;
    assert.ok(other !== report && existsSync(other));
  });

  withCabinet("игра так и не скачалась: stuck после двух переоткрытий", { steps: STUCK, passed: 0 }, async ({ manual, state, context }) => {
    await context.route("https://preview.example/**", (route) => route.abort());
    await manual.open(GAME_INFO);
    const { info } = await manual.run({});
    assert.deepEqual([info.status, info.reopened, state.loads], ["stuck", 2, 3], JSON.stringify(info));
  });
});
