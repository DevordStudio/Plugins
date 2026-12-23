import test from "node:test";
import assert from "node:assert/strict";
import { ZabavaError, canRetry, canRetryChunk, describeError, networkError } from "../src/client.js";

const leak = new Error("apiRequestContext.fetch: read ECONNRESET\nCall log:\n  - cookie: token=SECRET");

test("сетевая ошибка не раскрывает cookie", () => {
  const { message } = networkError(leak);
  assert.match(message, /ECONNRESET/);
  assert.doesNotMatch(message, /SECRET|cookie|token/);
});

test("повтор: чтение при обрыве — да, запись — только до установки соединения", () => {
  assert.equal(canRetry("GET", leak), true);
  assert.equal(canRetry("PUT", leak), false);
  assert.equal(canRetry("PUT", new Error("disconnected before secure TLS connection was established")), true);
});

test("ответы кабинета: вход и конфликт версий понятны", () => {
  assert.match(describeError(401, {}), /zabava_login/);
  assert.match(describeError(409, {}), /заново/);
});

test("часть загрузки повторяется при обрыве и сбое сервера, но не при отказе кабинета", () => {
  assert.equal(canRetryChunk(networkError(leak)), true);
  assert.equal(canRetryChunk(new ZabavaError("сбой", 502)), true);
  assert.equal(canRetryChunk(new ZabavaError("нет входа", 401)), false);
  assert.equal(canRetryChunk(new ZabavaError("слишком большой", 413)), false);
});
