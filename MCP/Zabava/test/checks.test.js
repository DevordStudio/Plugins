import test from "node:test";
import assert from "node:assert/strict";
import { shortDraft, summarizeDraft } from "../src/draft.js";
import { touchStep } from "../src/gestures.js";
import { QUESTIONS, autoAnswer, judge, questionId, questionText } from "../src/manual-test.js";
import { adScript } from "../src/phone.js";
import { checkScenario } from "../src/scenario.js";
import { selfcheck } from "../src/selfcheck.js";

const draft = (changes = {}) => ({ id: 1, title: "Игра", version_status: "pending", version_status_state: "draft", draft_version: {
  id: 2, status: "pending", status_state: "draft", lock_version: 1, version: "1", details: {}, archive: null, age_rating: null, latest_validation_run: null, manual_test_checklist: null, ...changes } });
const FILLED = { details: { description: "Описание", primary_genre_id: 1, primary_engine_id: 1 }, changelog: "Первая версия", rewarded_ads_description: "По кнопке", interstitial_ads_description: "Между этапами", music_absent: true,
  archive: { id: 7, original_name: "build.zip", validation_status: "passed" }, age_rating: {}, age_rating_completed_at: "2026", verification_completed_at: "2026", latest_validation_run: { status: "passed", checks: [] } };

test("вопросы: полный текст узнаётся, обратные помечены", () => {
  for (const [id, , text] of QUESTIONS) assert.equal(questionId(text), id);
  assert.match(questionText("exit_button"), /exit or quit button.*«Yes» = в игре проблема/);
  assert.equal(questionText("playable_landscape"), "Is your game playable in the current screen?");
  assert.equal(questionText("has_audio", "Does your game have audio? | Yes | No"), "Does your game have audio?");
  assert.equal(questionText(null, "Новый вопрос? | Yes | No"), "Новый вопрос?");
});

test("нет автоответа — названо невыполненное условие", () => {
  assert.deepEqual(judge("paused", { fps: 0, still: false }).failed, ["два снимка подряд различаются: что-то на экране меняется"]);
  assert.deepEqual(judge("paused", { fps: 0, still: true, still_loading: ["game.data: 5 с"] }).failed, ["идёт загрузка: game.data: 5 с"]);
  assert.match(judge("steady_fps", {}).failed[0], /нет gameplay/);
  assert.match(judge("in_game_mute", { audio: { peak: 0.2 } }).failed.join(), /нет действий.*звук есть/);
  assert.equal(autoAnswer("paused", { fps: 0, still: true }).button, "Yes");
  assert.equal(autoAnswer("steady_fps", { played: { fps: 60, longest_frame_ms: 30 }, runtime_errors: true }), null, "ошибка в панели кабинета — решает агент");
  assert.deepEqual(judge("text_readable_portrait", {}), {}, "неизмеримый вопрос объяснения не требует");
});

test("реклама: выбор кнопки одинаков на компьютере и на телефоне", () => {
  const press = (labels, choice) => {
    const buttons = labels.map((textContent) => ({ textContent, click() {} }));
    return new Function("document", `return ${adScript(choice)}`)({ querySelectorAll: () => buttons });
  };
  const rewarded = ["Grant Reward", "Close without Reward"];
  assert.equal(press(rewarded), "Grant Reward");
  assert.equal(press([...rewarded].reverse()), "Grant Reward");
  assert.equal(press(rewarded, "refuse"), "Close without Reward");
  for (const choice of ["grant", "refuse"]) assert.equal(press(["Skip"], choice), "Skip");
  assert.equal(press([]), null);
  assert.equal(checkScenario({ ui: [{ tap: [0.5, 0.5], ad: "refuse" }] }).ui[0].ad, "refuse");
  assert.throws(() => checkScenario({ ui: [{ ad: "close" }] }), /ui/);
});

test("касания телефона: один палец как раньше, tap и drag вместе — два", async () => {
  const record = async (step) => { const sent = []; await touchStep(async (type, points) => sent.push(`${type}:${points.map(({ id }) => id).join("")}`), step, ([x, y]) => [x * 100, y * 100]); return sent.filter((item) => item !== "touchMove:0").join(" "); };
  assert.equal(await record({ tap: [0.5, 0.5], hold_ms: 0 }), "touchStart:0 touchEnd:");
  assert.equal(await record({ drag: { from: [0, 0], to: [1, 1] }, hold_ms: 0 }), "touchStart:0 touchEnd:");
  assert.equal(await record({ drag: { from: [0, 0], to: [1, 1] }, tap: [0.5, 0.5], hold_ms: 0 }), "touchStart:0 touchStart:01 touchEnd:");
});

/** Самопроверка на придуманном кабинете. */
const check = (item, { open = async () => {}, isOpen = false, game = null } = {}) => {
  const calls = { opened: 0 };
  const manualTest = { isOpen, game, open: async () => { calls.opened++; await open(); }, close: async () => {}, check: async () => ({ progress: "Section 1 of 8 0 of 8 sections completed", buttons: ["Yes"], problems: [] }) };
  const deps = { manualTest, client: { get: async (path) => path.endsWith("cover-sets") ? [{ id: 1 }] : {} }, listGames: async () => [draft()], dictionary: async () => [{ name: "a", slug: "a" }], loadGame: async () => item };
  return selfcheck(deps, 1).then((result) => ({ ...result, ...calls }));
};

test("самопроверка: незаполненный черновик — примечание, а не проблема", async () => {
  const result = await check(draft());
  assert.deepEqual([result.problems, result.opened], [[], 0]);
  assert.match(result.notes[0], /не проверена.*age_rating: анкета/);
  assert.ok(!result.checked.includes("страница теста"));
});

test("самопроверка: готовый черновик открывает страницу, настоящая поломка остаётся проблемой", async () => {
  const good = await check(draft(FILLED));
  assert.deepEqual([good.problems, good.opened], [[], 1]);
  assert.ok(good.checked.includes("страница теста"));
  assert.match((await check(draft(FILLED), { open: async () => { throw new Error("не открылся"); } })).problems[0], /страница теста: не открылся/);
  const { lock_version, ...lost } = draft(FILLED).draft_version;
  assert.match((await check({ ...draft(), draft_version: lost })).problems[0], /нет полей: lock_version/);
  const busy = await check(draft(FILLED), { isOpen: true, game: { id: 5, title: "Другая" } });
  assert.deepEqual(busy.problems, []);
  assert.match(busy.notes[0], /тест другой игры/);
});

test("краткий черновик: без текстов полей, но со всем, что осталось сделать", () => {
  const full = summarizeDraft(draft(FILLED), [{ id: 1 }]);
  const short = shortDraft(full);
  assert.deepEqual(short.missing, full.missing);
  assert.deepEqual([short.archive, short.verification, short.manual_test.status, short.ready], ["build.zip", "passed", "not_started", false]);
  assert.ok(!("details" in short) && !("gameplay_description" in short));
});
