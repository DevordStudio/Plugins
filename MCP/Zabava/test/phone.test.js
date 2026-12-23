import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Phone, frameStats, parseDevices, parseLocked } from "../src/phone.js";

/** Телефон в памяти: настройки, блокировка и подключение. */
function fakePhone(restoreFile = join(mkdtempSync(join(tmpdir(), "zabava-")), "restore.json")) {
  const device = { connected: true, locked: false, settings: { screen_off_timeout: "60000", accelerometer_rotation: "1", user_rotation: "0" } };
  const adb = async (args) => {
    if (args[0] === "devices") return `List of devices attached\n${device.connected ? "ABC\tdevice\n" : ""}`;
    if (!device.connected) throw new Error("offline");
    const command = args.at(-1);
    if (command === "dumpsys trust") return ` User "x" (id=0) (current): trusted=0, deviceLocked=${device.locked ? 1 : 0}`;
    if (command.startsWith("getprop")) return "TECNO\nTECNO LF7n\n12\n";
    for (const [, name, value] of command.matchAll(/settings put system (\w+) (\d+)/g)) device.settings[name] = value;
    return [...command.matchAll(/settings get system (\w+)/g)].map(([, name]) => device.settings[name]).join("\n");
  };
  return { device, restoreFile, adb, phone: new Phone({ adb, restoreFile }) };
}

test("состояние телефона из вывода adb", () => {
  assert.deepEqual(parseDevices("List of devices attached\nABC\tdevice\n"), { serial: "ABC" });
  assert.match(parseDevices("List of devices attached\n").problem, /не подключён/);
  assert.match(parseDevices("List of devices attached\nABC\tunauthorized\n").problem, /разрешения/);
  assert.match(parseDevices("List\nA\tdevice\nB\tdevice\n").problem, /несколько/);
  assert.equal(parseLocked('User "a" (id=0) (current): deviceLocked=1\nUser "b" (id=10): deviceLocked=0'), true);
  assert.equal(parseLocked('User "a" (id=0) (current): deviceLocked=0'), false);
});

test("экран не гаснет только на время теста", async () => {
  const { device, phone, restoreFile } = fakePhone();
  assert.equal((await phone.start()).ready, true);
  assert.equal(device.settings.screen_off_timeout, "2147483647");
  device.settings.accelerometer_rotation = "0";
  assert.deepEqual(await phone.stop(), { restored: true });
  assert.deepEqual(device.settings, { screen_off_timeout: "60000", accelerometer_rotation: "1", user_rotation: "0" });
  assert.equal(existsSync(restoreFile), false);
});

test("заблокированный телефон не трогаем", async () => {
  const { device, phone } = fakePhone();
  device.locked = true;
  const state = await phone.start();
  assert.equal(state.ready, false);
  assert.match(state.problem, /разблокируй/);
  assert.equal(device.settings.screen_off_timeout, "60000");
  await phone.stop();
});

test("телефон отключили до конца теста: настройки вернутся при подключении", async () => {
  const { device, phone } = fakePhone();
  await phone.start();
  device.connected = false;
  assert.deepEqual(await phone.stop(), { restored: false });
  device.connected = true;
  assert.deepEqual(await phone.stop(), { restored: true });
  assert.equal(device.settings.screen_off_timeout, "60000");
});

test("чужой идущий тест не сбивается", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "zabava-")), "restore.json");
  writeFileSync(file, JSON.stringify({ pid: process.ppid, at: Date.now(), serial: "ABC", timeout: "60000", auto: "1", rotation: "0" }));
  const { device, phone } = fakePhone(file);
  device.settings.screen_off_timeout = "2147483647";
  await phone.stop();
  assert.equal(device.settings.screen_off_timeout, "2147483647");
  assert.equal(existsSync(file), true);
});

test("плавность по отметкам кадров", () => {
  assert.deepEqual(frameStats([0, 20, 40, 240]), { fps: 13, longest_frame_ms: 200, frames_over_100ms: 1 });
  assert.deepEqual(frameStats([]), { fps: 0 });
});

test("брошенный тест: старая запись возвращает настройки, даже если номер процесса занят", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "zabava-")), "restore.json");
  writeFileSync(file, JSON.stringify({ pid: process.ppid, at: Date.now() - 5 * 3600_000, serial: "ABC", timeout: "60000", auto: "1", rotation: "0" }));
  const { device, phone } = fakePhone(file);
  device.settings.screen_off_timeout = "2147483647";
  await phone.stop();
  assert.equal(device.settings.screen_off_timeout, "60000");
});

test("ожидание без открытого теста не меняет настройки телефона", async () => {
  const { device, phone, restoreFile } = fakePhone();
  assert.equal((await phone.wait(0)).ready, true);
  assert.equal(device.settings.screen_off_timeout, "60000");
  assert.equal(existsSync(restoreFile), false);
});

test("телефон отключили в момент обращения: тест продолжается", async () => {
  const { device, phone, adb } = fakePhone();
  phone.adb = async (args) => { if (String(args.at(-1)).includes("settings")) throw new Error("device offline"); return adb(args); };
  assert.equal((await phone.start()).ready, false);
  phone.adb = adb;
  assert.equal((await phone.start()).ready, true);
  assert.equal(device.settings.screen_off_timeout, "2147483647");
  await phone.stop();
});
