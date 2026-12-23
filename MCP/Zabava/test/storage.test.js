import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, safeText, storageLimit } from "../src/storage.js";

const temp = () => mkdtempSync(join(tmpdir(), "zabava-"));

test("папка игры не растёт выше предела: уходят самые старые файлы, чужие игры не трогаются", () => {
  const store = new Store({ root: temp(), limit: 2500 });
  const write = (game, name, minutesAgo) => {
    const path = store.write(game, name, Buffer.alloc(1000));
    const time = new Date(Date.now() - minutesAgo * 60_000);
    utimesSync(path, time, time);
  };
  write(2, "чужая.jpg", 90);
  write(1, "старый.jpg", 30);
  write(1, "средний.jpg", 20);
  write(1, "новый.jpg", 10);
  assert.deepEqual(readdirSync(store.folder(1)).sort(), ["новый.jpg", "средний.jpg"]);
  assert.deepEqual(readdirSync(store.folder(2)), ["чужая.jpg"]);
  // Файл, который только что записан, остаётся, даже если один больше предела
  store.write(1, "большой.json", Buffer.alloc(4000));
  assert.deepEqual(readdirSync(store.folder(1)), ["большой.json"]);
});

test("предел: 50 МБ по умолчанию, меняется в config.json и переменной среды", () => {
  const root = temp();
  const saved = process.env.ZABAVA_STORAGE_MB;
  delete process.env.ZABAVA_STORAGE_MB;
  try {
    assert.equal(storageLimit(root), 50 * 1024 * 1024);
    writeFileSync(join(root, "config.json"), JSON.stringify({ storage_mb: 200 }));
    assert.equal(storageLimit(root), 200 * 1024 * 1024);
    process.env.ZABAVA_STORAGE_MB = "10";
    assert.equal(storageLimit(root), 10 * 1024 * 1024);
  } finally { if (saved === undefined) delete process.env.ZABAVA_STORAGE_MB; else process.env.ZABAVA_STORAGE_MB = saved; }
});

test("журнал: причина ошибки остаётся, cookie и токены — нет", () => {
  const text = safeText("apiRequestContext.fetch: read ECONNRESET\nCall log:\n  - cookie: session=SECRET\n  - GET https://preview.example/play/SECRETPATH/Build/game.data?sig=SECRET2");
  assert.match(text, /ECONNRESET/);
  assert.match(text, /preview\.example\/…\/game\.data/);
  assert.doesNotMatch(text, /SECRET/);
  const store = new Store({ root: temp() });
  store.log("tool_error", { tool: "upload_build", error: "сбой\nx-xsrf-token: SECRET" });
  const [line] = readFileSync(join(store.root, "log.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual([line.event, line.tool, line.error], ["tool_error", "upload_build", "сбой"]);
});
