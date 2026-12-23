// Телефон для раздела Mobile: слежение через adb, экран не гаснет на время теста, проверка игры в Chrome.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";
import { DATA, ZabavaError, chromePath } from "./client.js";

const RESTORE_FILE = join(DATA, "phone-restore.json");
const NEVER = "2147483647";
const POLL_MS = 5000;
const MAX_TEST_MS = 3 * 3600_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findAdb() {
  if (process.env.ZABAVA_ADB) return process.env.ZABAVA_ADB;
  const tail = ["platform-tools", process.platform === "win32" ? "adb.exe" : "adb"];
  const candidates = [process.env.ANDROID_HOME, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Android", "Sdk")]
    .filter(Boolean).map((root) => join(root, ...tail));
  const editors = join(process.env.ProgramFiles ?? "", "Unity", "Hub", "Editor");
  if (existsSync(editors)) for (const version of readdirSync(editors).sort().reverse())
    candidates.push(join(editors, version, "Editor", "Data", "PlaybackEngines", "AndroidPlayer", "SDK", ...tail));
  return candidates.find(existsSync) ?? "adb";
}

/** Вывод `adb devices` → что с телефоном. */
export function parseDevices(text) {
  const rows = text.split(/\r?\n/).slice(1).map((line) => line.trim().split(/\s+/)).filter((row) => row.length >= 2);
  const ready = rows.filter(([, state]) => state === "device");
  if (ready.length === 1) return { serial: ready[0][0] };
  if (ready.length > 1) return { problem: "Подключено несколько устройств, оставь один телефон." };
  if (rows.some(([, state]) => state === "unauthorized")) return { problem: "Телефон ждёт разрешения отладки по USB: подтверди запрос на экране." };
  return { problem: "Телефон не подключён." };
}

export function parseLocked(text) {
  const match = text.match(/\(current\)[^\n]*deviceLocked=(\d)/) ?? text.match(/deviceLocked=(\d)/);
  return match ? match[1] === "1" : false;
}

/** Плавность по отметкам кадров. */
export function frameStats(times) {
  const gaps = times.slice(1).map((time, index) => time - times[index]).sort((a, b) => a - b);
  if (!gaps.length) return { fps: 0 };
  return {
    fps: Math.round(gaps.length / ((times.at(-1) - times[0]) / 1000)),
    longest_frame_ms: Math.round(gaps.at(-1)),
    frames_over_100ms: gaps.filter((gap) => gap > 100).length,
  };
}

/**
 * Передаёт на телефон ту же страницу превью через компьютер. Слушает только 127.0.0.1 и ходит только на сервер превью.
 * Файлы скачивает Chrome: Node до этого сервера дозванивается не всегда.
 */
async function startProxy(origin) {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--disable-quic"] });
  const page = await browser.newPage();
  for (let attempt = 1; ; attempt++) {
    try { await page.goto(`${origin}/robots.txt`, { timeout: 15_000 }); break; } catch {
      if (attempt < 3) continue;
      await browser.close();
      throw new ZabavaError("Сервер превью не отвечает и с компьютера. Повтори позже.");
    }
  }
  const load = (request) => page.evaluate(async ({ url, method, type, body }) => {
    // Сервер превью иногда бросает загрузку на середине: ждём, пока идут данные, и обрываем, если их нет 8 секунд
    const stop = new AbortController();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), 8000); };
    alive();
    const response = await fetch(url, { signal: stop.signal, method, credentials: "include", headers: type ? { "content-type": type } : {}, body });
    const parts = [];
    for (const reader = response.body?.getReader(); reader;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      parts.push(value);
    }
    clearTimeout(timer);
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { status: response.status, type: response.headers.get("content-type") ?? "", moved: response.redirected ? response.url : null, body: btoa(text) };
  }, request);
  const state = { error: null, loading: new Map() };
  let own;
  const server = http.createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const what = { url: origin + request.url, method: request.method, type: request.headers["content-type"], body: chunks.length ? Buffer.concat(chunks).toString() : undefined };
      const name = request.url.split("?")[0].split("/").pop();
      state.loading.set(name, Date.now());
      let file;
      for (let attempt = 1; !file; attempt++) file = await load(what).catch((error) => { if (attempt === 4) throw error; });
      state.loading.delete(name);
      if (file.moved?.startsWith(origin) && request.headers["sec-fetch-dest"] === "document") {
        response.writeHead(302, { location: file.moved.replace(origin, own) });
        return response.end();
      }
      let body = Buffer.from(file.body, "base64");
      if (/html|javascript|json/.test(file.type)) body = Buffer.from(body.toString().replaceAll(origin, own));
      response.writeHead(file.status, { "content-type": file.type, "cache-control": "no-store" });
      response.end(body);
    } catch (error) {
      state.error ??= String(error.message).split("\n")[0];
      response.statusCode = 502;
      response.end();
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  own = `http://localhost:${port}`;
  return { port, own, state, close: () => { server.closeAllConnections(); server.close(); return browser.close().catch(() => {}); } };
}

/** Вкладка Chrome на телефоне. Подключается только к вкладке с игрой; остальные вкладки не читает. */
class Tab {
  #socket;
  #pending = new Map();
  #id = 0;
  errors = [];

  static async find(port, prefix, timeout = 10_000) {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(400)) {
      const list = await fetch(`http://127.0.0.1:${port}/json`).then((response) => response.json()).catch(() => []);
      const found = list.find((item) => item.type === "page" && item.url.startsWith(prefix));
      if (!found) continue;
      const tab = new Tab();
      tab.id = found.id;
      await tab.#connect(`ws://127.0.0.1:${port}${new URL(found.webSocketDebuggerUrl).pathname}`);
      return tab;
    }
    return null;
  }

  async #connect(url) {
    this.#socket = new WebSocket(url);
    await new Promise((resolve, reject) => { this.#socket.onopen = resolve; this.#socket.onerror = () => reject(new ZabavaError("Chrome на телефоне не дал подключиться к вкладке игры.")); });
    this.#socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) { this.#pending.get(message.id)?.(message); this.#pending.delete(message.id); }
      else if (message.method === "Runtime.exceptionThrown") this.errors.push(String(message.params.exceptionDetails.text).slice(0, 200));
      else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") this.errors.push(String(message.params.args[0]?.value ?? "").slice(0, 200));
    };
    await this.send("Runtime.enable");
  }

  send(method, params = {}) {
    const id = ++this.#id;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.#pending.delete(id); resolve({}); }, 15_000);
      this.#pending.set(id, (message) => { clearTimeout(timer); resolve(message.result ?? {}); });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) { return (await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value; }
  close() { this.#socket?.close(); }
}

const LOADED = `(() => { const files = performance.getEntriesByType("resource"); return {
  canvas: !!document.querySelector("canvas"), ready: (window.__ytgameCalls || []).some((call) => call.name === "gameReady"), mb: Math.round(files.reduce((sum, file) => sum + (file.encodedBodySize || file.transferSize || 0), 0) / 1e5) / 10 }; })()`;
const START_FRAMES = `(() => { window.__zabavaFrames = []; const own = window.__zabavaFrames; const tick = (time) => { if (window.__zabavaFrames !== own) return; own.push(time); requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`;
const STOP_FRAMES = `(() => { const frames = window.__zabavaFrames || []; window.__zabavaFrames = null; return frames.map(Math.round); })()`;
const SKIP_AD = `(() => { const button = [...document.querySelectorAll("#__mcplayAdBreakOverlay button")].at(-1); button?.click(); return !!button; })()`;

export class Phone {
  #timer;
  #busy;
  #active = false;
  #awake; // телефон, которому экран уже включён: повторять команду каждые 5 секунд незачем
  #last = { ready: false, problem: "Телефон ещё не проверен." };

  constructor({ adb, restoreFile = RESTORE_FILE } = {}) {
    this.restoreFile = restoreFile;
    this.path = findAdb();
    this.adb = adb ?? ((args, options = {}) => new Promise((resolve, reject) =>
      execFile(this.path, args, { encoding: "utf8", timeout: 20_000, windowsHide: true, maxBuffer: 32e6, ...options }, (error, stdout) => error && !stdout ? reject(error) : resolve(stdout))));
    if (this.#saved()) this.#poll(); // прошлый тест не вернул настройки или ещё идёт в другой сессии: дождаться и вернуть
  }

  get last() { return this.#last; }
  #saved() { try { return JSON.parse(readFileSync(this.restoreFile, "utf8")); } catch { return null; } }
  /** Настройки ждут возврата, а тест, который их поменял, уже не работает. */
  #abandoned() {
    const saved = this.#saved();
    if (!saved || saved.pid === process.pid) return !!saved;
    if (Date.now() - (saved.at ?? 0) > MAX_TEST_MS) return true; // номер процесса мог достаться другой программе
    try { process.kill(saved.pid, 0); return false; } catch { return true; }
  }
  #shell(serial, command) { return this.adb(["-s", serial, "shell", command]); }

  /** Подключён ли телефон и разблокирован ли он. */
  async status() {
    try {
      const { serial, problem } = parseDevices(await this.adb(["devices"]));
      if (!serial) return this.#last = { ready: false, problem };
      const [trust, info] = await Promise.all([this.#shell(serial, "dumpsys trust"), this.#shell(serial, "getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release")]);
      const [maker, model, android] = info.trim().split(/\r?\n/);
      const device = `${model.startsWith(maker) ? model : `${maker} ${model}`}, Android ${android}`;
      return this.#last = parseLocked(trust)
        ? { ready: false, serial, device, problem: "Телефон подключён, но заблокирован: разблокируй экран." }
        : { ready: true, serial, device };
    } catch (error) {
      return this.#last = { ready: false, problem: error.code === "ENOENT" ? "Не найден adb. Укажи путь в переменной ZABAVA_ADB." : "Телефон не отвечает." };
    }
  }

  /** Начало теста: следить за телефоном и не давать экрану гаснуть, как только он станет доступен. */
  async start() {
    this.#active = true;
    await this.#tick();
    this.#poll();
    return this.#last;
  }

  /** Конец теста: вернуть настройки. Если телефон отключён, они вернутся, когда он появится. */
  async stop() {
    this.#active = false;
    this.#awake = undefined;
    await this.#busy;
    await this.#tick();
    if (!this.#saved()) clearInterval(this.#timer);
    return { restored: !this.#saved() };
  }

  #poll() {
    clearInterval(this.#timer);
    this.#timer = setInterval(() => this.#tick(), POLL_MS);
    this.#timer.unref();
  }

  #tick() {
    return this.#busy ??= (async () => {
      const state = await this.status();
      if (!state.ready) this.#awake = undefined; // заблокировали или отключили: после возврата экран включится заново
      if (this.#active) { if (state.ready) await this.#keepAwake(state.serial); } else if (state.serial) await this.#restore(state.serial);
    })().catch(() => { // отключили в момент обращения: следующая проверка увидит это
      this.#last = { ready: false, problem: "Телефон не отвечает." };
    }).finally(() => { this.#busy = undefined; });
  }

  async #keepAwake(serial) {
    const saved = this.#saved();
    if (saved && saved.serial !== serial) return;
    // Настройки остались от прерванного теста: теперь за их возврат отвечаем мы
    if (saved && saved.pid !== process.pid && this.#abandoned()) writeFileSync(this.restoreFile, JSON.stringify({ ...saved, pid: process.pid, at: Date.now() }));
    if (!saved) {
      const [timeout, auto, rotation] = (await this.#shell(serial, "settings get system screen_off_timeout; settings get system accelerometer_rotation; settings get system user_rotation")).trim().split(/\r?\n/);
      if (!/^\d+$/.test(timeout ?? "")) return;
      mkdirSync(dirname(this.restoreFile), { recursive: true });
      writeFileSync(this.restoreFile, JSON.stringify({ pid: process.pid, at: Date.now(), serial, timeout, auto, rotation }));
    }
    if (this.#awake === serial) return;
    await this.#shell(serial, `settings put system screen_off_timeout ${NEVER}; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard`);
    this.#awake = serial;
  }

  async #restore(serial) {
    const saved = this.#saved();
    if (!saved || saved.serial !== serial || !this.#abandoned()) return;
    const put = (name, value) => /^\d+$/.test(value ?? "") ? `settings put system ${name} ${value};` : `settings delete system ${name};`;
    await this.#shell(serial, put("accelerometer_rotation", saved.auto) + put("user_rotation", saved.rotation) + put("screen_off_timeout", saved.timeout));
    const now = (await this.#shell(serial, "settings get system screen_off_timeout")).trim();
    if (now === saved.timeout) rmSync(this.restoreFile, { force: true });
  }

  /** Ждать подключения и разблокировки не дольше minutes. Экран удерживается, только если идёт тест. */
  async wait(minutes = 5) {
    const check = () => this.#active ? this.#tick() : this.status();
    await check();
    for (const end = Date.now() + minutes * 60_000; !this.#last.ready && Date.now() < end;) { await sleep(2000); await check(); }
    return this.#last;
  }

  async #screenshot(serial) {
    const raw = await this.adb(["-s", serial, "exec-out", "screencap -p 2>/dev/null"], { encoding: "buffer" });
    const start = raw.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])); // прошивка может печатать предупреждение перед PNG
    if (start < 0) throw new ZabavaError("Телефон не отдал снимок экрана.");
    return raw.subarray(start);
  }

  /** Открыть игру по ссылке раздела Mobile, поиграть в двух положениях, измерить плавность, снять экран. Координаты действий — доли окна 0..1. */
  async test(link, { portrait = [], landscape = [] } = {}) {
    const { ready, serial, device, problem } = await this.status();
    if (!ready) throw new ZabavaError(problem);
    const shell = (command) => this.#shell(serial, command);
    const open = (url) => shell(`am start -a android.intent.action.VIEW -p com.android.chrome -d '${url}'`);
    const received = async () => (await shell("cat /proc/net/dev")).split("\n").filter((line) => /^\s*(wlan|rmnet|ccmni)/.test(line)).reduce((sum, line) => sum + Number(line.split(":")[1]?.trim().split(/\s+/)[0] ?? 0), 0);
    const origin = new URL(link).origin;
    const cdp = Number((await this.adb(["-s", serial, "forward", "tcp:0", "localabstract:chrome_devtools_remote"])).trim());
    const views = [], tabs = [];
    let proxy, tab, network = "интернет телефона";
    try {
      await shell("settings put system accelerometer_rotation 0; settings put system user_rotation 0");
      const before = await received();
      await open(link);
      await sleep(12_000);
      tab = await Tab.find(cdp, `${origin}/`, 4000);
      if (tab) tabs.push(tab.id);
      if (!tab || (await received()) - before < 4e6 && (await tab.evaluate(LOADED))?.mb < 20) {
        tab?.close();
        network = "через USB: сеть телефона не качала превью";
        proxy = await startProxy(origin);
        await this.adb(["-s", serial, "reverse", `tcp:${proxy.port}`, `tcp:${proxy.port}`]);
        await open(link.replace(origin, proxy.own));
        tab = await Tab.find(cdp, `${proxy.own}/`);
        if (!tab) throw new ZabavaError("Chrome на телефоне не открыл игру.");
        tabs.push(tab.id);
      }
      const started = Date.now();
      const frames = async (ms) => { await tab.evaluate(START_FRAMES); await sleep(ms); return frameStats(await tab.evaluate(STOP_FRAMES) ?? []); };
      // Загружена = игра сама вызвала gameReady, а кадры идут без долгих пауз
      let loaded = false;
      while (Date.now() - started < 90_000 && !loaded) {
        await sleep(1000);
        const state = await tab.evaluate(LOADED);
        if (proxy?.state.error && !state?.canvas) throw new ZabavaError(`Не удалось передать игру на телефон: ${proxy.state.error}`);
        if (!state?.ready) continue;
        const stats = await frames(2500);
        loaded = stats.fps >= 15 && stats.longest_frame_ms < 400;
      }
      if (!loaded) { views.push({ name: "телефон: игра не загрузилась", image: await this.#screenshot(serial) }); return { device, network, loaded, ...(proxy?.state.loading.size && { still_loading: [...proxy.state.loading.keys()] }), views, errors: tab.errors }; }
      const load_seconds = Math.round((Date.now() - started) / 1000);
      const play = async (name, steps) => {
        await tab.evaluate(SKIP_AD);
        const size = await tab.evaluate("[innerWidth, innerHeight]");
        await tab.evaluate(START_FRAMES);
        for (const step of steps) await this.#touch(tab, step, size);
        if (!steps.length) await sleep(5000);
        const stats = frameStats(await tab.evaluate(STOP_FRAMES) ?? []);
        await tab.evaluate(SKIP_AD);
        views.push({ name, image: await this.#screenshot(serial) });
        return { ...stats, window: size?.join("×") };
      };
      views.push({ name: "телефон: после загрузки", image: await this.#screenshot(serial) });
      const result = { portrait: await play("телефон: портрет", portrait) };
      await shell("settings put system user_rotation 1");
      await sleep(2500);
      result.landscape = await play("телефон: альбом", landscape);
      await shell("settings put system user_rotation 0");
      await sleep(2000);
      result.back_to_portrait = await play("телефон: снова портрет", [{ wait_ms: 2500 }]);
      return { device, network, loaded, load_seconds, ...result, errors: tab.errors.slice(0, 5), views };
    } finally {
      tab?.close();
      for (const id of tabs) await fetch(`http://127.0.0.1:${cdp}/json/close/${id}`).catch(() => {});
      await proxy?.close();
      if (proxy) await this.adb(["-s", serial, "reverse", "--remove", `tcp:${proxy.port}`]).catch(() => {});
      await this.adb(["-s", serial, "forward", "--remove", `tcp:${cdp}`]).catch(() => {});
      await shell("input keyevent KEYCODE_HOME").catch(() => {});
    }
  }

  async #touch(tab, step, [width, height]) {
    const at = ([x, y]) => [{ x: Math.round(x * width), y: Math.round(y * height) }];
    const send = (type, touchPoints) => tab.send("Input.dispatchTouchEvent", { type, touchPoints });
    if (step.tap) {
      await send("touchStart", at(step.tap));
      await sleep(step.hold_ms ?? 120);
      await send("touchEnd", []);
    } else if (step.drag) {
      const { from, to } = step.drag;
      await send("touchStart", at(from));
      for (let i = 1; i <= 8; i++) await send("touchMove", at([from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8]));
      await sleep(step.hold_ms ?? 100);
      await send("touchEnd", []);
    } else await sleep(step.wait_ms ?? 1000);
    await sleep(200);
  }
}
