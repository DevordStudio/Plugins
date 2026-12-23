import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkScenario, loadScenario, saveScenario } from "../src/scenario.js";
import { autoAnswer, brief, expandAnswers } from "../src/manual-test.js";

test("сценарии: локальные файлы правильные, игра без сценария проходит с пустым планом", () => {
  // Папка scenarios в .gitignore: на свежем клоне её нет, проверяются только сценарии этого компьютера
  const local = new URL("../scenarios", import.meta.url);
  for (const file of existsSync(local) ? readdirSync(local) : []) assert.ok(loadScenario("", file.replace(".json", "")).plan, file);
  const empty = join(mkdtempSync(join(tmpdir(), "zabava-")), "нет-папки");
  assert.deepEqual(loadScenario("Нет такой игры", undefined, empty), { name: null, plan: {} });
  assert.throws(() => loadScenario("", "нет", empty), /Нет сценария «нет». Есть: ничего/);
});

test("сценарий: пиксели, опечатки и ответы, зависящие от сборки, не проходят", () => {
  assert.throws(() => checkScenario({ ui: [{ tap: [26, 27] }] }), /ui/);
  assert.throws(() => checkScenario({ portait: [] }), /сценарии/);
  assert.throws(() => checkScenario({ facts: { phone_smooth: { button: "Yes", evidence: "на телефоне всё плавно" } } }), /facts/);
});

test("измерения без лишнего", () => {
  assert.deepEqual(brief({ fps: 60, audio: { peak: 0.1, context: "running" }, console_errors: [], still: false, canvas: true, visibility_listeners: 0 }), { fps: 60, peak: 0.1 });
  assert.deepEqual(brief({ fps: 60, console_errors: ["сбой"] }), { fps: 60, console_errors: ["сбой"] });
});

test("пустой экран после 0×0 не засчитывается", () => {
  assert.equal(autoAnswer("renders_after_zero_viewport", { detail: 0.02, fps: 60 }), null);
  assert.equal(autoAnswer("renders_after_zero_viewport", { detail: 0.2, fps: 60 }).button, "Yes");
});

test("тишина на паузе засчитывается, только если до паузы звук был", () => {
  assert.equal(autoAnswer("paused_audio", { audio: { peak: 0 }, before: { audio: { peak: 0 } } }), null);
  assert.equal(autoAnswer("paused_audio", { audio: { peak: 0 }, before: { audio: { peak: 0.1 } } }).button, "Yes");
});

test("один ответ на группу, отдельный ответ важнее", () => {
  const [yes, no] = [{ button: "Yes" }, { button: "No" }];
  const result = expandAnswers({ portrait: yes, text_readable_portrait: no });
  assert.equal(Object.keys(result).length, 5);
  assert.equal(result.playable_portrait, yes);
  assert.equal(result.text_readable_portrait, no);
});

test("сценарий сохраняется под названием игры и читается обратно", () => {
  const folder = join(mkdtempSync(join(tmpdir(), "zabava-")), "scenarios");
  const plan = { move: [{ tap: [0.5, 0.5] }], facts: { exit_button: { button: "No", evidence: "В меню и настройках кнопки выхода нет" } } };
  const saved = saveScenario("Obby Parkour!", plan, undefined, folder);
  assert.deepEqual([saved.name, saved.replaced, saved.sections], ["obby-parkour", false, ["move", "facts"]]);
  assert.equal(readFileSync(saved.file, "utf8").split("\n").length, 5, "одна строка на раздел");
  assert.deepEqual(loadScenario("obby parkour", undefined, folder).plan, plan);
  assert.equal(saveScenario("Obby Parkour", plan, undefined, folder).replaced, true);
  assert.throws(() => saveScenario("Obby Parkour", {}, undefined, folder), /пустой/);
  assert.throws(() => saveScenario("Obby Parkour", { ui: [{ tap: [26, 27] }] }, undefined, folder), /ui/);
});
