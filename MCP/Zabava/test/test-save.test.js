import test from "node:test";
import assert from "node:assert/strict";
import { patchSave } from "../src/test-save.js";
import { autoAnswer, questionId } from "../src/manual-test.js";

test("сейв: правки проходят внутрь вложенного JSON, остальные строки не меняются", () => {
  const inner = JSON.stringify({ TutorialDone: false, Gamemodes: [{ SceneId: 2, Currency: 500 }], Keep: "да" });
  const patch = { gameSaveJson: { TutorialDone: true, Gamemodes: { 0: { Currency: 1e6 } } } };
  const lines = patchSave(`YG2YT:1\n${JSON.stringify({ idSave: 3, gameSaveJson: inner })}\n{"ads":1}`, patch).split("\n");
  assert.deepEqual([lines[0], lines[2]], ["YG2YT:1", '{"ads":1}']);
  const outer = JSON.parse(lines[1]);
  assert.equal(outer.idSave, 3);
  assert.deepEqual(JSON.parse(outer.gameSaveJson), { TutorialDone: true, Gamemodes: [{ SceneId: 2, Currency: 1e6 }], Keep: "да" });
  assert.deepEqual(JSON.parse(patchSave('{\n "money": 1,\n "keep": 2\n}', { money: 5 })), { money: 5, keep: 2 });
  assert.throws(() => patchSave("пусто", {}), /JSON/);
});

test("вопросы узнаются по тексту", () => {
  assert.equal(questionId("Landscape 16:9 Is the game fully playable in the current screen?"), "playable_landscape");
  assert.equal(questionId("While paused, has all audio stopped?"), "paused_audio");
  assert.equal(questionId("Something new"), null);
});

test("автоответ — только когда измерение прошло", () => {
  assert.equal(autoAnswer("has_audio", { audio: { peak: 0.09 } }).button, "Yes");
  assert.equal(autoAnswer("has_audio", { audio: { peak: 0 } }), null);
  assert.equal(autoAnswer("paused", { still: false, fps: 0 }), null);
  assert.equal(autoAnswer("in_game_mute", { audio: { peak: 0 } }), null, "звук в игре никто не выключал");
  assert.equal(autoAnswer("visibility_api", { visibility_listeners: 0 }).button, "No");
  assert.equal(autoAnswer("visibility_api", { visibility_listeners: 1 }), null);
  assert.equal(autoAnswer("text_readable_portrait", { fps: 60 }), null, "читаемость решает агент по снимку");
});
