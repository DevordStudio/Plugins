import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBuild, sha256, zipEntries } from "../src/zip.js";

/** ZIP без сжатия: размеры в оглавлении можно задать любыми, данные не нужны. */
function zip(files) {
  const records = Object.entries(files).map(([name, size]) => {
    const record = Buffer.alloc(46 + Buffer.byteLength(name));
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt32LE(size, 20);
    record.writeUInt32LE(size, 24);
    record.writeUInt16LE(Buffer.byteLength(name), 28);
    record.write(name, 46);
    return record;
  });
  const directory = Buffer.concat(records);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(4, 16);
  const path = join(mkdtempSync(join(tmpdir(), "zabava-")), "build.zip");
  writeFileSync(path, Buffer.concat([Buffer.from("data"), directory, end]));
  return path;
}
const check = async (files) => checkBuild(await zipEntries(zip(files)));

test("сборка: index.html в корне, папки и большие файлы видны до загрузки", async () => {
  const good = await check({ "index.html": 900, "Build/": 0, "Build/game.data": 20 * 1024 * 1024, "Build/game.wasm": 1000 });
  assert.deepEqual(good.problems, []);
  assert.equal(good.stats.files, 3);
  assert.match(good.warnings[0], /game\.data — 20 МБ/);
  assert.match((await check({ "StealASMR/index.html": 900 })).problems[0], /в корне архива/);
  assert.match((await check({ "readme.txt": 5 })).problems[0], /нет index\.html/);
  assert.match((await check({})).problems[0], /пустой/);
});

test("сборка: пути из Compress-Archive и сжатые заранее файлы", async () => {
  const bad = await check({ "index.html": 1, "Build\\game.data": 5, "../x.js": 1 });
  assert.match(bad.problems[0], /Недопустимые пути/);
  assert.match((await check({ "index.html": 1, "Build/game.data.br": 5 })).warnings[0], /bundle_precompressed_assets/);
  assert.deepEqual(checkBuild(null).problems, []);
});

test("не ZIP отклоняется, sha256 считается по файлу", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "zabava-")), "fake.zip");
  writeFileSync(path, "abc");
  await assert.rejects(zipEntries(path), /не похож на ZIP/);
  assert.equal(await sha256(path), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
