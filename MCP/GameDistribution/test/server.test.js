import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { HOME, MD5, reset, state } from "./fake.js";

const { save, login } = await import("../src/auth.js");
const { call, handle } = await import("../src/server.js");
const json = async (name, args) => JSON.parse(await call(name, args));
const sent = (method) => state.requests.filter((item) => item.method === method && item.path !== "token");

await save({ access_token: "A1", expires_in: 3600, refresh_token: "R" });
beforeEach(reset);
process.on("exit", () => rmSync(HOME, { recursive: true, force: true }));

function jpeg(width, height) {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255]);
  return Buffer.concat([head, Buffer.alloc(20)]);
}
function zip(files) {
  const [locals, central] = [[], []];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
const file = (name, content) => { const path = join(HOME, name); writeFileSync(path, content); return path; };

test("токен на диске зашифрован", () => {
  assert.doesNotMatch(readFileSync(join(HOME, "token.bin"), "latin1"), /access|A1/);
});

test("обновление полей: остальные поля целы, флаг рекламы не отправляется", async () => {
  const result = await json("gd_update_game", { game_id: 7, title: "New", genres: ["shooter", "Casual"], tags: ["Sniper"], ages: ["kids"] });
  assert.deepEqual(result.saved.sort(), ["ages", "genres", "tags", "title"]);
  const body = JSON.parse(sent("PUT")[0].body);
  assert.equal(body.secretField, "keep");
  assert.ok(!("rewardedAds" in body));
  assert.deepEqual(body.gameUpdateChanges.sort(), ["ageGroup", "categories", "tags", "title"]);
  assert.deepEqual(body.categories, [{ id: 2, title: "Shooter" }, { id: 1, title: "Casual" }]);
});

test("несохранённое поле видно в ответе", async () => {
  state.ignore = ["title"];
  assert.deepEqual(await json("gd_update_game", { game_id: 7, title: "New", width: 800 }).then(({ saved, not_saved }) => ({ saved, not_saved })), { saved: ["width"], not_saved: ["title"] });
});

test("dry_run и те же значения ничего не записывают", async () => {
  assert.deepEqual(await json("gd_update_game", { game_id: 7, title: "New", dry_run: true }), { dry_run: true, will_replace: { title: "Old" } });
  assert.match(await call("gd_update_game", { game_id: 7, title: "Old", genres: ["Casual"] }), /уже стоят/);
  assert.equal(sent("PUT").length, 0);
});

test("ошибки ввода останавливают запись", async () => {
  await assert.rejects(call("gd_update_game", { game_id: 7, titel: "x" }), /Нет параметра titel/);
  await assert.rejects(call("gd_update_game", { game_id: 7, description: "short" }), /120-500/);
  await assert.rejects(call("gd_update_game", { game_id: 7, genres: ["Shoter"] }), /Похожие: Shooter/);
  await assert.rejects(call("gd_update_game", { game_id: 7, compatibility: "both" }), /play_mode/);
  await assert.rejects(call("gd_update_game", { game_id: 7, ages: ["old"] }), /допустимо/);
  assert.equal(sent("PUT").length, 0);
});

test("не черновик меняется только с разрешения", async () => {
  state.game.reviewStatus = 1;
  const cover = file("c.jpg", jpeg(512, 384));
  await assert.rejects(call("gd_update_game", { game_id: 7, title: "New" }), /не черновик/);
  await assert.rejects(call("gd_upload_covers", { game_id: 7, paths: [cover] }), /не черновик/);
  assert.equal(sent("PUT").length + sent("POST").length, 0);
  await call("gd_update_game", { game_id: 7, title: "New", allow_not_draft: true });
  assert.equal(state.game.title, "New");
});

test("обложки: набор одним вызовом, неверный размер не отправляет ничего", async () => {
  const good = [file("a.jpg", jpeg(512, 384)), file("b.jpg", jpeg(200, 120))];
  await assert.rejects(call("gd_upload_covers", { game_id: 7, paths: [...good, file("x.jpg", jpeg(10, 10))] }), /размер 10x10/);
  assert.equal(sent("POST").length, 0);
  const result = await json("gd_upload_covers", { game_id: 7, paths: good });
  assert.deepEqual(result.uploaded, ["512x384", "200x120"]);
  assert.ok(result.missing.includes("cover 512x512"));
  assert.match(sent("POST")[0].body.toString("latin1"), new RegExp(`filename="${MD5}-512x384.jpg"\\r\\nContent-Type: image/jpeg`));
});

test("билд: файл доходит без изменений, плохие архивы отклоняются", async () => {
  const content = zip({ "index.html": `<script>gameId:"${MD5}"</script>`, "Build/a.data": "x".repeat(5000) });
  const result = await json("gd_upload_build", { game_id: 7, path: file("ok.zip", content) });
  assert.ok(!result.missing.includes("build"));
  const [{ body, headers }] = sent("POST");
  assert.ok(body.includes(content));
  assert.equal(+headers["content-length"], body.length);
  const bad = (files) => call("gd_upload_build", { game_id: 7, path: file("bad.zip", zip(files)) });
  await assert.rejects(bad({ "index.html": "no id" }), /нет Game ID/);
  await assert.rejects(bad({ "game/index.html": MD5 }), /нет index.html/);
  await assert.rejects(bad({ "index.html": MD5, "Build\\a.data": "x" }), /обратной чертой/);
  await assert.rejects(call("gd_upload_build", { game_id: 7, path: file("bad.zip", content.subarray(0, -30)) }), /обрезан/);
  assert.equal(sent("POST").length, 1);
});

test("отклонённый токен обновляется один раз на все одновременные вызовы", async () => {
  const before = state.refreshes;
  state.access = "revoked";
  await Promise.all([call("gd_game", { game_id: 7 }), call("gd_game", { game_id: 7 }), call("gd_games", {})]);
  assert.equal(state.refreshes, before + 1);
});

test("вход из браузера: чужой ответ не принимается, код обменивается на токен", async () => {
  await login(async (url) => {
    const query = new URL(url).searchParams;
    assert.equal((await fetch("http://localhost:3000/?code=evil&state=wrong")).status, 404);
    assert.equal((await fetch(`http://localhost:3000/?code=C&state=${query.get("state")}`)).status, 200);
  });
  const form = new URLSearchParams(state.requests.at(-1).body.toString());
  assert.equal(form.get("code"), "C");
  assert.ok(form.get("code_verifier").length >= 43);
});

test("истёкший вход просит gd_login и не раскрывает токен", async () => {
  await save({ access_token: "SECRET", expires_in: -1, refresh_token: "dead", refresh_expires_in: 7200 });
  const { isError, content } = await handle({ method: "tools/call", params: { name: "gd_game", arguments: { game_id: 7 } } });
  assert.ok(isError);
  assert.match(content[0].text, /gd_login/);
  assert.doesNotMatch(content[0].text, /SECRET|dead/);
});

test("сервер отвечает по stdio, а описание инструментов остаётся коротким", async () => {
  const child = spawn(process.execPath, [join(import.meta.dirname, "../src/server.js")], { stdio: ["pipe", "pipe", "inherit"] });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stdin.end('{"jsonrpc":"2.0","method":"notifications/initialized"}\nне json\n{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n{"jsonrpc":"2.0","id":2,"method":"nope"}\n');
  await new Promise((resolve) => child.once("close", resolve));
  const replies = output.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies.length, 2);
  assert.equal(replies.find(({ id }) => id === 1).result.tools.length, 7);
  assert.equal(replies.find(({ id }) => id === 2).error.code, -32601);
  assert.ok(output.length < 4200, `описание выросло до ${output.length} символов`);
});
