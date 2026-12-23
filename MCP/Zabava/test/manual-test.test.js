import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer, isAllowedButton, isAllowedRequest, isKnownButton } from "../src/manual-test.js";

const api = "https://developers.zabava.games/api/testing/games/1/versions/2";

test("сеть: проходит только то, что нужно тесту", () => {
  assert.equal(isAllowedRequest("GET", `${api}`), true);
  assert.equal(isAllowedRequest("POST", `${api}/manual-test-checklist`), true);
  assert.equal(isAllowedRequest("POST", `${api}/preview-token`), true);
  for (const action of ["submit", "withdraw", "publish", "details", "age-rating"])
    assert.equal(isAllowedRequest("POST", `${api}/${action}`), false, action);
  assert.equal(isAllowedRequest("PUT", `${api}/details`), false);
  assert.equal(isAllowedRequest("DELETE", "https://developers.zabava.games/api/testing/games/1/cloud-save"), true);
  assert.equal(isAllowedRequest("DELETE", "https://developers.zabava.games/api/testing/games/1"), false);
  assert.equal(isAllowedRequest("DELETE", `${api}/manual-test-checklist`), false);
});

test("кнопки: переход дальше и отправка остаются человеку", () => {
  for (const label of ["Next", "Далее", "Submit for moderation", "Отправить на модерацию"]) assert.equal(isAllowedButton(label), false, label);
  for (const label of ["Yes", "No", "Continue", "Next section", "Start Audio certification"]) assert.equal(isAllowedButton(label), true, label);
});

test("ответ: нужно наблюдение, а для Mobile — телефон", () => {
  const evidence = "После паузы картинка неподвижна, still = true";
  assert.throws(() => checkAnswer({ button: "Yes" }, ""), /evidence/);
  assert.throws(() => checkAnswer({ button: "No", evidence: "нет" }, ""), /evidence/);
  assert.doesNotThrow(() => checkAnswer({ button: "Yes", evidence }, ""));
  assert.throws(() => checkAnswer({ button: "Yes", evidence }, "Mobile"), /телефон/);
  assert.doesNotThrow(() => checkAnswer({ button: "Yes", evidence, device: "Pixel 8" }, "Mobile"));
  assert.doesNotThrow(() => checkAnswer({ button: "Continue" }, "Mobile"));
});

test("самопроверка: кнопки опросника известны, новая надпись заметна", () => {
  for (const label of ["Yes", "No", "Continue", "Next section", "Start Audio certification", "Cold boot (muted)", "Start Muting Test", "Reload Game", "Finish certification", "Try again", "Copy link", "Start checklist again", "Continue certification"])
    assert.equal(isKnownButton(label), true, label);
  for (const label of ["Skip section", "Да", "Start audio"]) assert.equal(isKnownButton(label), false, label);
});
