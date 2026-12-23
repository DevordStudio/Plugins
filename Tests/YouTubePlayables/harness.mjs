// Мост YouTubePlayablesYG.jslib без Unity и браузера: линкуется как в Emscripten, SDK и страница - имитация.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const PLATFORM = 'Assets/PluginYourGames/Platforms/YouTubePlayables/';
const PACKAGE = fileURLToPath(new URL('../../Platforms/Ytgames/YtgamesPlatformForYG2.unitypackage', import.meta.url));

/** Файлы платформы: путь внутри неё -> Buffer. По умолчанию из пакета, YG2YT_SOURCE - папка платформы или другой пакет. */
export function readPlatform(source = process.env.YG2YT_SOURCE || PACKAGE) {
  return fs.statSync(source).isDirectory() ? readFolder(source) : readPackage(source);
}

function readFolder(root) {
  const files = new Map();
  for (const name of fs.readdirSync(root, { recursive: true })) {
    const full = path.join(root, name);
    if (!name.includes('.omc') && fs.statSync(full).isFile()) files.set(name.replaceAll('\\', '/'), fs.readFileSync(full));
  }
  return files;
}

// .unitypackage - tar.gz: <guid>/pathname, <guid>/asset
function readPackage(file) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const field = (at, size) => tar.toString('utf8', at, at + size).replace(/\0.*$/s, '').trim();
  const entries = new Map();
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(field(at + 124, 12) || '0', 8);
    entries.set(field(at, 100).replace(/^\.\//, ''), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const files = new Map();
  for (const [name, data] of entries) {
    if (!name.endsWith('/pathname')) continue;
    const asset = entries.get(name.replace(/pathname$/, 'asset'));
    const target = data.toString('utf8').split('\n')[0].trim();
    if (asset && target.startsWith(PLATFORM)) files.set(target.slice(PLATFORM.length), asset);
  }
  return files;
}

export const platform = readPlatform();
export const jslib = platform.get('Plugins/WebGL/YouTubePlayablesYG.jslib').toString('utf8');

/** Библиотека, которую jslib отдаёт в mergeInto. */
export function readLibrary() {
  const LibraryManager = { library: {} };
  vm.runInNewContext(jslib, { LibraryManager, mergeInto: Object.assign });
  return LibraryManager.library;
}

// Emscripten переносит в framework.js только текст функций: переменные файла jslib в сборке недоступны
function toSource(value) {
  if (typeof value === 'function') return '(' + value.toString() + ')';
  if (Array.isArray(value)) return '[' + value.map(toSource).join(',') + ']';
  if (value && typeof value === 'object')
    return '{' + Object.entries(value).map(([key, item]) => JSON.stringify(key) + ':' + toSource(item)).join(',') + '}';
  return JSON.stringify(value);
}

/** Промисы доходят до конца. */
export const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

function createClock() {
  let now = 1_000_000, nextId = 1;
  const timers = new Map();
  const add = (callback, delay = 0, repeat = false) => {
    timers.set(nextId, { callback, at: now + delay, every: repeat ? Math.max(1, delay) : 0 });
    return nextId++;
  };
  const clear = id => timers.delete(id);
  return {
    now: () => now, clear,
    setTimeout: (callback, delay) => add(callback, delay),
    setInterval: (callback, delay) => add(callback, delay, true),
    async advance(ms) {
      const end = now + ms;
      await settle();
      for (;;) {
        const [id, timer] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!timer) break;
        now = timer.at;
        if (timer.every) timer.at += timer.every; else timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
    },
  };
}

/**
 * Страница с запущенным мостом.
 * inEnv - внутри YouTube; audio - звук включён; language, load - функции ответа SDK; early - ответы, начатые шаблоном;
 * storage - 'ok' | 'null' | 'denied'; init: false - не вызывать YG2YT_Init.
 */
export function createPage({
  inEnv = true, sdkLoaded = true, audio = true, language = async () => 'en-US', load = async () => '',
  early, storage = 'ok', search = '', pauseMainLoop = true, localSaves = true, init = true,
} = {}) {
  const clock = createClock();
  const calls = [];                                   // вызовы SDK и движка по порядку
  const messages = [];                                // SendMessage в C#: [метод, значение]
  const logs = { error: [], warn: [] };
  const saves = [], interstitials = [], rewarded = [];  // запросы ждут resolve/reject из теста
  const host = {}, cover = { shown: false };
  const pending = (list, data) => new Promise((resolve, reject) => list.push({ data, resolve, reject }));
  const record = (name, result) => (...args) => { calls.push(name); return result?.(...args); };

  const ytgame = {
    IN_PLAYABLES_ENV: inEnv, SDK_VERSION: '1.0-test',
    game: {
      firstFrameReady: record('firstFrameReady'), gameReady: record('gameReady'),
      loadData: record('loadData', load), saveData: record('saveData', data => pending(saves, data)),
    },
    system: {
      isAudioEnabled: () => audio, getLanguage: record('getLanguage', language),
      onPause: callback => { host.pause = callback; }, onResume: callback => { host.resume = callback; },
      onAudioEnabledChange: callback => { host.audio = callback; },
    },
    ads: {
      requestInterstitialAd: record('interstitial', () => pending(interstitials)),
      requestRewardedAd: record('rewarded', id => pending(rewarded, id)),
    },
    engagement: { sendScore: record('sendScore', async () => {}), openYTContent: record('openYTContent', async () => {}) },
    health: { logError: record('logError'), logWarning: record('logWarning') },
  };

  // --- Страница ---
  class Storage {
    #items = new Map();
    getItem(key) { return this.#items.get(key) ?? null; }
    setItem(key, value) { this.#items.set(key, String(value)); }
    removeItem(key) { this.#items.delete(key); }
  }
  const pageStorage = new Storage();
  const frames = [], listeners = new Map(), opened = [];
  let frameId = 1;
  class AudioContext {
    state = 'running'; output = { name: 'speakers' };
    get destination() { return this.output; }
    createGain() { return { gain: { value: 1 }, connect(target) { this.target = target; } }; }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  class Element {}
  const window = {
    location: { search }, AudioContext, YG2YT_early: early,
    setInterval: clock.setInterval,
    requestAnimationFrame: callback => { frames.push({ id: frameId, callback }); return frameId++; },
    cancelAnimationFrame: id => { const at = frames.findIndex(f => f.id === id); if (at >= 0) frames.splice(at, 1); },
    addEventListener: (type, callback) => listeners.set(type, [...(listeners.get(type) ?? []), callback]),
    removeEventListener: (type, callback) => listeners.set(type, (listeners.get(type) ?? []).filter(l => l !== callback)),
    open: url => { opened.push(url); return {}; },
  };
  Object.defineProperty(window, 'localStorage', {
    configurable: storage !== 'denied',
    get() {
      if (storage === 'denied') throw new Error('SecurityError');
      return storage === 'null' ? null : pageStorage;
    },
  });

  const context = vm.createContext({
    window, Element, Storage, URLSearchParams,
    document: {
      getElementById: id => id === 'loading-cover' ? { style: {}, getClientRects: () => cover.shown ? [{}] : [] } : null,
      addEventListener() {},
    },
    navigator: { userAgent: 'test', maxTouchPoints: 0 },
    console: { log() {}, info() {}, warn: (...a) => logs.warn.push(a.join(' ')), error: (...a) => logs.error.push(a.join(' ')) },
    setTimeout: clock.setTimeout, clearTimeout: clock.clear, setInterval: clock.setInterval, clearInterval: clock.clear,
    performance: { now: clock.now },
    Module: { SendMessage: (receiver, method, value) => { calls.push(method); messages.push([method, value]); } },
    WEBAudio: { audioContext: null },
    UTF8ToString: value => value,
    _emscripten_pause_main_loop: record('pauseLoop'), _emscripten_resume_main_loop: record('resumeLoop'),
    _emscripten_set_interval: (callback, delay) => window.setInterval(callback, delay),
    ...(sdkLoaded ? { ytgame } : {}),
  });
  context.now = clock.now;
  vm.runInContext('Date.now = now', context);

  // --- Линковка: $имя - переменная, остальное - функции, затем postset ---
  const library = readLibrary();
  const names = Object.keys(library).filter(name => !name.endsWith('__deps') && !name.endsWith('__postset'));
  for (const name of names) vm.runInContext(`var ${name.replace(/^\$/, '')} = ${toSource(library[name])};`, context);
  vm.runInContext(library.$YG2YT__postset, context);

  if (init) context.YG2YT_Init('YTGameYG', pauseMainLoop ? 1 : 0, localSaves ? 1 : 0);

  return {
    window, context, clock, calls, messages, logs, saves, interstitials, rewarded, host, cover, opened, pageStorage,
    call: (name, ...args) => context[name](...args),
    /** Значения всех сообщений метода. */
    sent: method => messages.filter(([name]) => name === method).map(([, value]) => value),
    initReply() { return JSON.parse(this.sent('YTInitComplete')[0]); },
    count: name => calls.filter(call => call === name).length,
    input(type = 'pointerdown', isTrusted = true) { for (const l of listeners.get(type) ?? []) l({ isTrusted }); },
    /** Браузер рисует кадр: возвращает, сколько колбэков выполнено. */
    frame() { const due = frames.splice(0); due.forEach(f => f.callback()); return due.length; },
    createAudio() { return context.WEBAudio.audioContext = new window.AudioContext(); },
  };
}

/** Страница, на которой loadData и getLanguage уже ответили. */
export async function readyPage(options) {
  const page = createPage(options);
  await settle();
  return page;
}
