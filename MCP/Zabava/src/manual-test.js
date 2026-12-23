// «Ручной тест» кабинета: настоящая страница теста в профиле MCP. Чек-лист сохраняет сам сайт, когда пройдены все разделы.
import { chromium } from "playwright-core";
import { SITE, ZabavaError, chromePath } from "./client.js";
import { Phone } from "./phone.js";
import { patchSave } from "./test-save.js";
import { Store } from "./storage.js";

const VIEWPORT = { width: 1600, height: 1500 };
const PANEL = ":is(.admin-playables-certification-checklist, .admin-playables-certification-success)";
const ACTIVE = ".admin-playables-certification-step--active, .admin-playables-certification-step--failed";
const ANSWERS = /^(yes|no|да|нет)$/i;
/** Кнопки опросника, которые прогон умеет нажимать. Другая надпись значит, что сайт изменился. */
const KNOWN_BUTTONS = [/^(Yes|No|Continue|Next section|Finish certification|Start|Start over|Reload Game|Start Muting Test)$/, /^Start .+ certification$/,
  /^(Retry|Try again)/i, /^Cold boot/, /^(Start from beginning|Start checklist again)$/];
export const isKnownButton = (label) => KNOWN_BUTTONS.some((pattern) => pattern.test(label.trim()));

/** Страница теста может менять только сам тест. Всё остальное, включая отправку на модерацию, не уходит в сеть. */
export function isAllowedRequest(method, url) {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  const { origin, pathname } = new URL(url);
  if (origin !== SITE) return !/zabava\.games$/.test(new URL(url).hostname);
  // Раздел «Cloud save» начинается со сброса тестового сохранения превью
  if (method === "DELETE") return /^\/api\/testing\/games\/\d+\/cloud-save$/.test(pathname);
  return /\/(preview-token|heap-probe|public-play-link|manual-test-checklist|manual-test-checklist\/clear)$/.test(pathname);
}

/** Запрос игры к своему сохранению в превью. */
export function isCloudSave(method, url) {
  return ["GET", "PUT"].includes(method) && /cloud-?save/i.test(new URL(url).pathname);
}

/** Кнопки, которые разрешено нажимать в опроснике: переходы к отправке и соседним шагам мастера сюда не входят. */
export function isAllowedButton(label) {
  return !/(submit|moderation|publish|отправ|модерац|опублик)/i.test(label) && !/^(next|back|далее|назад)$/i.test(label.trim());
}

// Вопросы опросника. auto — ответ по измерению, остальные решает агент по снимкам.
const QUESTIONS = [
  ["loading_at_game_ready", /gameReady called while non-interactable/i],
  ["renders_after_zero_viewport", /After the frame expanded/i],
  ["fills_screen", /completely fill the current screen/i],
  ["playable", /playable in the current screen/i],
  ["oriented", /oriented right-side up/i],
  ["ui_functional", /buttons and UI elements functional/i],
  ["text_readable", /all text readable/i],
  ["state_preserved", /maintain its previous state/i],
  ["has_audio", /Does your game have audio/i],
  ["muted", /should now be muted/i],
  ["unmuted", /should now be unmuted/i],
  ["boot_muted", /starts properly when muted/i],
  ["boot_unmuted", /starts properly when unmuted/i],
  ["audio_settings", /separate in-game audio settings/i],
  ["in_game_mute", /Using in-game mute/i],
  ["in_game_unmute", /Using in-game unmute/i],
  ["paused", /While paused, did gameplay/i],
  ["paused_audio", /While paused, has all audio/i],
  ["resumed", /After resume, did gameplay/i],
  ["resumed_audio", /After resume, has audio/i],
  ["visibility_api", /Page Visibility API/i],
  ["has_progress", /material game progress/i],
  ["progress_loaded", /progress correctly loaded/i],
  ["progress_cleared", /After clearing cloud save/i],
  ["steady_fps", /steady frame rate/i],
  ["mouse_only", /using only a mouse/i],
  ["definitive_end", /definitive end/i],
  ["completion_clear", /clearly communicate completion/i],
  ["exit_button", /exit or quit button/i],
  ["buttons_work", /Do all buttons across/i],
  ["phone_loaded", /load correctly on your devices/i],
  ["phone_smooth", /run smoothly on devices/i],
  ["phone_rotation", /When rotating devices/i],
];

export function questionId(step) {
  const id = QUESTIONS.find(([, pattern]) => pattern.test(step ?? ""))?.[0];
  if (!id) return null;
  return /Portrait 9:16/.test(step) ? `${id}_portrait` : /Landscape 16:9/.test(step) ? `${id}_landscape` : id;
}

const PORTRAIT = ["fills_screen", "playable", "oriented", "ui_functional", "text_readable"].map((id) => `${id}_portrait`);
const LANDSCAPE = ["playable", "oriented", "ui_functional", "text_readable", "state_preserved"].map((id) => `${id}_landscape`);
/** Вопросы, на которые отвечают по одному набору снимков. */
const GROUPS = [PORTRAIT, LANDSCAPE, ["mouse_only", "definitive_end"], ["exit_button", "buttons_work"], ["phone_loaded", "phone_smooth", "phone_rotation"]];
const LOUD = 0.01;
const KNOWN = new Set([...PORTRAIT, ...LANDSCAPE, ...QUESTIONS.map(([id]) => id)]);

/** Один ответ сразу на группу: portrait, landscape, phone. Отдельный ответ на вопрос важнее. */
export function expandAnswers(answers) {
  const { portrait, landscape, phone, ...single } = answers;
  const spread = (ids, answer) => answer ? Object.fromEntries(ids.map((id) => [id, answer])) : {};
  return { ...spread(PORTRAIT, portrait), ...spread(LANDSCAPE, landscape), ...spread(GROUPS.at(-1), phone), ...single };
}

/** Измерения без лишнего: ошибки и загрузки — только когда они есть. */
export function brief({ audio, console_errors, visibility_listeners, canvas, still, ...rest } = {}) {
  return { ...rest, ...(still && { still }), ...(audio && { peak: audio.peak }), ...(console_errors?.length && { console_errors }) };
}

/** Ответ по измерению. null — измерение не прошло, решает агент. */
export function autoAnswer(id, m) {
  const peak = m.audio?.peak ?? 0;
  const loud = peak > LOUD;
  const silent = peak === 0;
  const yes = (ok, evidence) => ok ? { button: "Yes", evidence } : null;
  switch (id) {
    // Пустой экран сжимается почти в ноль, игровая сцена — нет
    case "renders_after_zero_viewport": return yes(m.detail > 0.08 && m.fps >= 20, `После запуска в 0×0 экран не пустой (${m.detail} байт на пиксель), ${m.fps} fps`);
    case "has_audio": return yes(loud, `Измерена громкость игры: пик ${peak}`);
    case "muted": return yes(silent && m.before?.audio?.peak > LOUD, `После mute платформы пик упал с ${m.before?.audio?.peak} до 0`);
    case "unmuted": return yes(loud, `После unmute платформы пик вернулся: ${peak}`);
    case "boot_muted": return yes(silent && m.fps > 0, `Запуск без звука: пик 0, игра идёт, ${m.fps} fps`);
    case "boot_unmuted": return yes(loud && m.fps > 0, `Запуск со звуком: пик ${peak}, ${m.fps} fps`);
    case "in_game_mute": return yes(silent && m.acted, "Звук выключен в настройках игры: измеренный пик 0");
    case "in_game_unmute": return yes(loud && m.acted, `Звук включён в настройках игры: пик ${peak}`);
    case "paused": return yes(m.still && m.fps === 0 && !m.still_loading, "На паузе 0 fps, два снимка совпадают побайтно, загрузок нет");
    case "paused_audio": return yes(silent && m.before?.audio?.peak > LOUD, `До паузы пик ${m.before?.audio?.peak}, на паузе 0, AudioContext ${m.audio?.context ?? "нет"}`);
    case "resumed": return yes(m.fps > 0 && m.acted && m.moved, `После resume ${m.fps} fps, действия игрока меняют картинку`);
    case "resumed_audio": return yes(loud, `После resume звук вернулся: пик ${peak}`);
    case "visibility_api": return m.visibility_listeners === 0 ? { button: "No", evidence: "Игра не подписалась ни на одно событие visibilitychange" } : null;
    case "steady_fps": return yes(m.played?.fps >= 30 && m.played.longest_frame_ms < 250 && !m.console_errors?.length,
      `Во время игры ${m.played?.fps} fps, самый долгий кадр ${m.played?.longest_frame_ms} мс, ошибок в консоли нет`);
    default: return null;
  }
}

/** Ответ «да/нет» — заявление тестировщика, поэтому без наблюдения он не принимается, а «Mobile» — без телефона. */
export function checkAnswer({ button, evidence, device }, section) {
  if (!isAllowedButton(button)) throw new Error(`Кнопку «${button}» нажимает только пользователь в кабинете.`);
  if (!ANSWERS.test(button.trim())) return;
  if (!evidence || evidence.trim().length < 15)
    throw new Error("Для ответа «да/нет» опиши в evidence, что именно ты увидел или измерил в игре.");
  if (/mobile|мобил/i.test(section) && !device?.trim())
    throw new Error("Раздел Mobile проходят на настоящем телефоне. Укажи в device модель телефона, на котором игра проверена, или оставь раздел пользователю.");
}

// Работает во всех фреймах страницы и только наблюдает: считает кадры и меряет громкость на выходе Web Audio.
function probe() {
  const state = { frames: [], peaks: [], contexts: [], visibility: 0 };
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (type === "visibilitychange") state.visibility++;
    return listen.call(this, type, ...rest);
  };
  Object.defineProperty(window, "__zabavaProbe", { value: state });
  const tick = (time) => {
    state.frames.push(time);
    while (state.frames.length && time - state.frames[0] > 3000) state.frames.shift();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  if (!window.AudioNode) return;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      let entry = state.contexts.find((item) => item.context === this.context);
      if (!entry) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 16384;
        entry = { context: this.context, analyser, data: new Float32Array(16384) };
        state.contexts.push(entry);
      }
      connect.call(this, entry.analyser);
    }
    return connect.call(this, target, ...rest);
  };
  setInterval(() => {
    let peak = 0;
    for (const { context, analyser, data } of state.contexts) {
      if (context.state !== "running") continue;
      analyser.getFloatTimeDomainData(data);
      for (const value of data) peak = Math.max(peak, Math.abs(value));
    }
    state.peaks.push([performance.now(), peak]);
    while (state.peaks.length && performance.now() - state.peaks[0][0] > 3000) state.peaks.shift();
  }, 250);
}

const readProbe = () => {
  const state = window.__zabavaProbe;
  if (!state) return null;
  const now = performance.now();
  const frames = state.frames.filter((time) => now - time < 3000);
  const gaps = frames.slice(1).map((time, index) => time - frames[index]);
  return {
    canvas: !!document.querySelector("canvas"),
    visibility_listeners: state.visibility,
    fps: Math.round(frames.length / 3),
    longest_frame_ms: Math.round(Math.max(0, ...gaps)),
    audio: state.contexts.length ? {
      context: state.contexts.map(({ context }) => context.state).join(","),
      peak: Number(Math.max(0, ...state.peaks.map(([, peak]) => peak)).toFixed(4)),
    } : null,
  };
};

const fileName = (request) => new URL(request.url()).pathname.split("/").pop() || "/";

export class ManualTest {
  #page;
  #game;
  #blocked = [];
  #answers = [];
  #console = [];
  #loading = new Map();
  #failed = [];
  #mobileLink;
  #testSave;
  #savePatch;
  #saveNote;
  #readingSave = false;
  #plan = {};
  #given = {};
  #run = {};
  #report;

  constructor(client, phone = new Phone(), store = new Store()) { this.client = client; this.phone = phone; this.store = store; }

  /** Сценарий с заменами, переданными в этом тесте: его сохраняет manual_test_save_scenario. */
  get plan() { return this.#plan; }
  get game() { return this.isOpen ? this.#game : null; }

  get isOpen() { return !!this.#page && !this.#page.isClosed(); }

  async open(game, { restart = false, scenario = { name: null, plan: {} }, watchPhone = true } = {}) {
    if (this.isOpen) await this.#closePage();
    const phone = watchPhone ? this.phone.start() : this.phone.last;
    try {
      const context = await this.client.browser();
      this.client.hold(true);
      const page = this.#page = await context.newPage();
      this.#game = game;
      this.#blocked = [];
      this.#answers = [];
      this.#console = [];
      this.#loading.clear();
      this.#failed = [];
      this.#mobileLink = undefined;
      this.#testSave = undefined;
      this.#savePatch = undefined;
      this.#saveNote = undefined;
      this.#plan = { ...scenario.plan };
      this.#given = {};
      this.#run = {};
      const archive = game.draft_version?.archive;
      this.#report = { name: new Date().toISOString().slice(0, 19).replace(/:/g, "-"), file: null, sheets: 0, data: {
        game: { id: game.id, title: game.title },
        build: archive ? { name: archive.original_name, sha256: archive.checksum, archive_id: archive.id } : null,
        scenario: scenario.name, started_at: new Date().toISOString(), status: "open", answers: this.#answers, sheets: [] } };
      page.once("close", () => this.client.hold(false));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        this.#console.push(message.text().slice(0, 200));
        if (this.#console.length > 30) this.#console.shift();
      });
      // Файлы игры: без этого не отличить медленную сеть от зависшей игры
      page.on("request", (request) => { if (ofGame(request)) this.#loading.set(request, Date.now()); });
      page.on("requestfinished", (request) => this.#loading.delete(request));
      page.on("requestfailed", (request) => {
        if (!this.#loading.delete(request)) return;
        this.#failed.push(`${fileName(request)}: ${request.failure()?.errorText ?? "ошибка"}`);
        if (this.#failed.length > 10) this.#failed.shift();
      });
      page.on("response", async (response) => {
        if (!/\/public-play-link$/.test(new URL(response.url()).pathname) || !response.ok()) return;
        const url = JSON.stringify(await response.json().catch(() => null))?.match(/"url":"(https:[^"]+)"/)?.[1];
        if (url) this.#mobileLink = JSON.parse(`"${url}"`);
      });
      page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
      const ofGame = (request) => { try { return request.frame() !== page.mainFrame(); } catch { return false; } };
      await page.route("**/*", (route) => {
        const request = route.request();
        // Тестовое сохранение видит только игра в этом окне, настоящий сейв превью не меняется
        if (this.#savePatch && !this.#readingSave && isCloudSave(request.method(), request.url()) && ofGame(request))
          return this.#serveTestSave(route, request).catch((error) => {
            this.#saveNote = `не подставлено: ${String(error.message).split("\n")[0]}`;
            return route.continue().catch(() => {});
          });
        if (isAllowedRequest(request.method(), request.url())) return route.fallback();
        this.#blocked.push(`${request.method()} ${new URL(request.url()).pathname}`);
        return route.abort();
      });
      await page.addInitScript(probe);
      await page.setViewportSize(VIEWPORT);
      await page.goto(`${SITE}/testing/games/${game.id}?step=manual_test`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(PANEL).first().waitFor({ timeout: 45_000 });
      // До ответа сервера страница показывает «0 из 8»: раздел, начатый в этот момент, стёр бы пройденные
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(1500);
      if (restart) await this.#restart();
    } catch (error) {
      await this.#closePage();
      await this.phone.stop();
      throw error instanceof ZabavaError ? error : new ZabavaError("Раздел «Ручной тест» не открылся. Проверь, что «Детали», «Возрастной рейтинг» и «Проверка» готовы.");
    }
    const phoneState = await phone;
    return { progress: (await this.state()).progress, scenario: scenario.name ?? "нет, действия передай в plan", phone: this.#phoneNote(phoneState) };
  }

  #phoneNote({ ready, problem }) { return ready ? "готов" : problem; }

  async #restart() {
    const button = this.#page.getByRole("button", { name: /^(Start from beginning|Start checklist again)$/ }).first();
    await button.click({ timeout: 10_000 });
    await this.#page.waitForTimeout(1500);
    const { progress } = await this.state();
    if (!/ 0 of 8 /.test(` ${progress} `)) throw new ZabavaError(`Тест не сбросился: ${progress}.`);
  }

  async #closePage() {
    const page = this.#page;
    this.#page = undefined;
    await page?.close().catch(() => {});
    this.client.hold(false);
  }

  async close({ full = false } = {}) {
    await this.#closePage();
    const { restored } = await this.phone.stop();
    if (this.#report?.file) this.#saveReport({ closed_at: new Date().toISOString() });
    const report = this.#report?.file;
    this.#report = undefined;
    return { game: this.#game?.title ?? null, answered: this.#answers.length, ...(full && { answers: this.#answers }), ...(report && { report }),
      phone: restored ? "настройки как до теста" : "настройки вернутся, когда телефон подключат" };
  }

  /** Отчёт пишется после каждого ответа: падение сервера или сессии не стирает обоснования. */
  #saveReport(changes = {}, sheet) {
    const report = this.#report;
    if (!report) return;
    try {
      Object.assign(report.data, changes);
      if (sheet) {
        const name = `${report.name}-${String(++report.sheets).padStart(2, "0")}.jpg`;
        this.store.write(this.#game.id, name, sheet, report.file ? [report.file] : []);
        report.data.sheets.push(name);
      }
      report.file = this.store.write(this.#game.id, `${report.name}.json`, JSON.stringify(report.data, null, 1));
    } catch (error) { this.store.log("report_failed", { error: error.message }); }
  }

  /** Самопроверка без нажатий: узнаёт ли MCP то, что сейчас показывает страница теста. */
  async check() {
    const state = await this.state();
    const question = state.buttons.some((button) => ANSWERS.test(button));
    const problems = [];
    if (state.questionnaire === "Опросник не найден") problems.push("Не найдена панель опросника: изменилась вёрстка страницы теста.");
    if (!/^Section \d+ of \d+ \d+ of \d+ sections completed$/.test(state.progress ?? "")) problems.push(`Не разобрана строка прогресса («${state.progress ?? "нет"}»). MCP рассчитан на английский интерфейс кабинета.`);
    const unknown = state.buttons.filter((button) => !isKnownButton(button));
    if (unknown.length) problems.push(`Незнакомые кнопки: ${unknown.join(", ")}.`);
    if (question && !questionId(state.current_step)) problems.push(`Незнакомый вопрос: ${state.current_step}`);
    return { progress: state.progress, current_step: state.current_step, buttons: state.buttons, problems };
  }

  /** Только имена файлов: в адресах превью есть токен. */
  #network() {
    const waiting = [...this.#loading].map(([request, since]) => [fileName(request), Math.round((Date.now() - since) / 1000)])
      .filter(([, seconds]) => seconds >= 3).map(([name, seconds]) => `${name}: ${seconds} с`);
    return { ...(waiting.length && { still_loading: waiting }), ...(this.#failed.length && { failed_files: this.#failed.slice(-5) }) };
  }

  #require() {
    if (!this.isOpen) throw new ZabavaError("Тест не открыт. Вызови manual_test_open.");
    return this.#page;
  }

  async #frameBox() {
    const page = this.#require();
    const frames = page.locator("iframe");
    for (let index = 0; index < await frames.count(); index++) {
      const frame = frames.nth(index);
      await frame.scrollIntoViewIfNeeded().catch(() => {});
      const box = await frame.boundingBox();
      if (box && box.width > 100 && box.height > 100) return box;
    }
    return null;
  }

  async #metrics() {
    const results = await Promise.all(this.#page.frames().slice(1).map((frame) =>
      Promise.race([frame.evaluate(readProbe).catch(() => null), new Promise((resolve) => setTimeout(resolve, 2000, null))])));
    const found = results.filter(Boolean);
    return found.find((item) => item.canvas) ?? null;
  }

  async state() {
    const page = this.#require();
    const panel = await page.evaluate(([selector, active]) => {
      const root = document.querySelector(selector);
      if (!root) return null;
      const visible = (element) => element.offsetParent !== null;
      return {
        text: root.innerText.replace(/\n{2,}/g, "\n").trim(),
        step: [...root.querySelectorAll(active)].map((item) => item.innerText.replace(/\s*\n\s*/g, " | ").trim()).join("\n"),
        buttons: [...root.querySelectorAll("button")].filter((button) => visible(button) && !button.disabled)
          .map((button) => button.innerText.trim()).filter(Boolean),
      };
    }, [PANEL, ACTIVE]);
    const progress = (await page.locator("body").innerText()).match(/Section \d+ of \d+\s+\d+ of \d+ sections completed|Раздел \d+ из \d+[^\n]*\n[^\n]*/)?.[0];
    return {
      progress: progress?.replace(/\s+/g, " ") ?? null,
      current_step: panel?.step || null,
      questionnaire: panel?.text ?? "Опросник не найден",
      buttons: (panel?.buttons ?? []).filter(isAllowedButton),
      ...(this.#mobileLink && { mobile_link: this.#mobileLink }),
      ...(this.#blocked.length && { blocked_requests: [...new Set(this.#blocked)] }),
    };
  }

  /** area: game — только окно игры (координаты для manual_test_play), page — страница целиком. */
  async look(area = "game") {
    const page = this.#require();
    const box = await this.#frameBox();
    const clip = area === "game" && box ? {
      x: Math.max(0, box.x), y: Math.max(0, box.y),
      width: Math.min(box.width, VIEWPORT.width - box.x), height: Math.min(box.height, VIEWPORT.height - box.y),
    } : undefined;
    const shoot = () => page.screenshot({ type: "jpeg", quality: 80, clip, scale: "css", timeout: 20_000 });
    const first = await shoot();
    await page.waitForTimeout(700);
    const image = await shoot();
    return {
      image,
      info: {
        ...(area === "page" ? await this.state() : {}),
        game: box ? {
          width: Math.round(box.width), height: Math.round(box.height), still: first.equals(image),
          ...(await this.#metrics()), ...this.#network(), console_errors: this.#console.slice(-5),
        } : "Игра не загружена",
      },
    };
  }

  /** Действия игрока; координаты — в пикселях снимка окна игры. */
  async play(steps) {
    const page = this.#require();
    for (const step of steps) {
      await this.#skipAd();
      const box = await this.#frameBox();
      if (!box) throw new ZabavaError("Игра не загружена: начни раздел в опроснике.");
      const point = ([x, y]) => {
        // Доли экрана: размер окна игры в разных разделах разный
        if (x <= 1 && y <= 1) return [box.x + x * box.width, box.y + y * box.height];
        if (x < 0 || y < 0 || x > box.width || y > box.height) throw new ZabavaError(`Точка ${x},${y} вне окна игры ${Math.round(box.width)}×${Math.round(box.height)}.`);
        return [box.x + x, box.y + y];
      };
      if (step.tap) {
        await page.mouse.move(...point(step.tap));
        await page.mouse.down();
        await page.waitForTimeout(step.hold_ms ?? 120);
        await page.mouse.up();
      } else if (step.drag) {
        const [from, to] = [point(step.drag.from), point(step.drag.to)];
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.waitForTimeout(80);
        await page.mouse.move(...to, { steps: 10 });
        await page.waitForTimeout(step.hold_ms ?? 100);
        await page.mouse.up();
      } else if (step.keys) {
        await page.locator("iframe").first().focus().catch(() => {});
        for (const key of step.keys) await page.keyboard.down(key);
        await page.waitForTimeout(step.hold_ms ?? 150);
        for (const key of [...step.keys].reverse()) await page.keyboard.up(key);
      } else {
        await page.waitForTimeout(step.wait_ms ?? (step.shot ? 0 : 1000));
      }
      await page.waitForTimeout(150);
      if (step.shot) { await this.#skipAd(); this.#run.views?.push({ name: step.shot, image: await this.#shoot() }); }
    }
    return this.#run.views ? null : this.look("game");
  }

  /** Первое чтение берёт настоящий сейв с сервера и правит его, дальше сейв живёт в памяти. */
  async #serveTestSave(route, request) {
    if (request.method() === "PUT") {
      if (this.#testSave !== undefined) this.#testSave = request.postDataJSON()?.data ?? this.#testSave;
    } else if (this.#testSave === undefined) {
      // Читает сама страница игры: до сервера превью Node не всегда дозванивается, а Chrome — да
      this.#readingSave = true;
      const real = await request.frame().evaluate((url) => fetch(url, { credentials: "include" }).then((response) => response.json()).then((body) => body?.data), request.url())
        .finally(() => { this.#readingSave = false; });
      try {
        this.#testSave = patchSave(String(real ?? ""), this.#savePatch);
        this.#saveNote = "подставлено";
      } catch (error) {
        this.#saveNote = `не подставлено: ${real ? error.message : "у превью ещё нет сейва игры"}`;
        return route.continue();
      }
    }
    const origin = request.headers().origin;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: this.#testSave ?? "" }),
      headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {} });
  }

  /** Заглушка рекламы кабинета закрывает игру: дальше играть можно только после неё. */
  async #skipAd() {
    for (const frame of this.#page.frames().slice(1)) {
      const skipped = await Promise.race([
        frame.evaluate(() => { const button = [...document.querySelectorAll("#__mcplayAdBreakOverlay button")].at(-1); button?.click(); return !!button; }).catch(() => false),
        new Promise((resolve) => setTimeout(resolve, 1500, false)),
      ]);
      if (!skipped) continue;
      this.#run.ads = (this.#run.ads ?? 0) + 1;
      await this.#page.waitForTimeout(400);
    }
  }

  async #shoot() {
    const box = await this.#frameBox();
    if (!box) return null;
    return this.#page.screenshot({ type: "jpeg", quality: 80, scale: "css", timeout: 20_000, clip: {
      x: Math.max(0, box.x), y: Math.max(0, box.y), width: Math.min(box.width, VIEWPORT.width - box.x), height: Math.min(box.height, VIEWPORT.height - box.y) } });
  }

  async #measure() {
    const first = await this.#shoot();
    await this.#page.waitForTimeout(500);
    const second = await this.#shoot();
    return { still: !!first && !!second && first.equals(second), ...(await this.#metrics()), ...this.#network(), console_errors: this.#console.slice(-5) };
  }

  async #act(steps) {
    if (!steps?.length) return { acted: false };
    const before = await this.#shoot();
    await this.play(steps);
    return { acted: true, moved: !before?.equals(await this.#shoot() ?? Buffer.alloc(0)) };
  }

  /** Снимки одним листом с подписями: агент смотрит их за один раз. */
  async #sheet(views) {
    const shown = views.filter((view) => view.image);
    if (!shown.length) return undefined;
    // Отдельный браузер: вторая вкладка рядом с игрой сделала бы её фоновой, и Chrome урезал бы ей кадры до 1 fps
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    const page = await browser.newPage();
    try {
      const type = (image) => image[0] === 0x89 ? "png" : "jpeg";
      const escape = (text) => String(text).replace(/[&<>]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[sign]);
      // Размер снимка — это токены агента: крупно только там, где проверяется читаемость текста, и без пустого фона
      const height = shown.some((view) => /^(портрет|альбом)/.test(view.name)) ? 640 : shown.length > 4 ? 420 : 480;
      await page.setViewportSize({ width: 1540, height: 400 });
      await page.setContent(`<body style="margin:0"><div id="sheet" style="display:inline-flex;flex-wrap:wrap;gap:6px;padding:4px;font:14px sans-serif;background:#222;color:#fff">${shown
        .map((view, index) => `<figure style="margin:0"><figcaption style="padding:2px">${index + 1}. ${escape(view.name)}</figcaption><img style="max-width:${shown.length > 2 ? 600 : 730}px;max-height:${height}px" src="data:image/${type(view.image)};base64,${view.image.toString("base64")}"></figure>`).join("")}</div></body>`);
      // Число колонок, при котором лист меньше всего
      await page.evaluate(async () => {
        await Promise.all([...document.images].map((image) => image.decode()));
        const sheet = document.querySelector("#sheet"), widths = [...sheet.children].map((item) => item.getBoundingClientRect().width);
        let best, width = 9;
        for (const item of widths) {
          sheet.style.width = `${Math.ceil(width += item)}px`;
          width += 6;
          const { width: w, height: h } = sheet.getBoundingClientRect();
          if (!best || Math.max(w, h) <= 1500 && (w * h < best.area || best.long)) best = { area: w * h, size: sheet.style.width, long: Math.max(w, h) > 1500 };
        }
        sheet.style.width = best.size;
      });
      return await page.locator("#sheet").screenshot({ type: "jpeg", quality: 82 });
    } finally { await browser.close().catch(() => {}); }
  }

  /**
   * Проходит разделы подряд. На измеримые вопросы отвечает сам, у остальных останавливается и отдаёт снимки.
   * answers — ответы агента по id вопросов; plan — что делать в игре; until — на каком разделе остановиться.
   */
  async run({ answers = {}, plan = {}, until = 8, max_seconds = 240 } = {}) {
    this.#require();
    const given = expandAnswers(answers);
    const unknown = Object.keys(given).filter((id) => !KNOWN.has(id));
    if (unknown.length) throw new ZabavaError(`Нет таких вопросов: ${unknown.join(", ")}. Ключи бери из questions.`);
    this.#plan = { ...this.#plan, ...plan };
    this.#given = { ...this.#given, ...given };
    this.#run.views = [];
    try { return await this.#sections(until, max_seconds); } finally { this.#run.views = undefined; }
  }

  async #sections(until, max_seconds) {
    const page = this.#page, views = this.#run.views;
    const started = Date.now();
    const log = [];
    const click = async (button, wait_ms) => { await this.#click(button); await page.waitForTimeout(wait_ms); };
    const finish = async (status, extra = {}) => {
      const state = await this.state();
      const image = await this.#sheet(views);
      this.#saveReport({ status, progress: state.progress }, image);
      return { image, info: { status, progress: state.progress, seconds: Math.round((Date.now() - started) / 1000), ...(log.length && { answered: log.join(", ") }), ...extra,
        ...(this.#run.ads && { ads_skipped: this.#run.ads }), phone: this.#phoneNote(this.phone.last), ...(this.#saveNote && { test_save: this.#saveNote }),
        ...(this.#blocked.length && { blocked_requests: [...new Set(this.#blocked)] }) } };
    };
    let idleSince = Date.now(), lastStep, previous;

    while (true) {
      const state = await this.state();
      const step = state.current_step ?? "";
      const section = Number(state.progress?.match(/\d+/)?.[0] ?? 0);
      const has = (pattern) => state.buttons.find((button) => pattern.test(button));
      if (step !== lastStep) { idleSince = Date.now(); lastStep = step; }
      if (Date.now() - started > max_seconds * 1000) return finish("time_limit", { current_step: step, hint: "Вызови manual_test_run ещё раз, тест продолжится." });

      if (/ 8 of 8 /.test(` ${state.progress} `) && !step) return finish("finished");
      if (has(/^Finish certification$/)) { await click("Finish certification", 2500); continue; }
      if (has(/^Next section$/)) {
        if (section >= until) return finish("section_done");
        this.#run = { views };
        await click("Next section", 800);
        continue;
      }
      const start = has(/^Start .+ certification$/);
      if (start) {
        if (section > until) return finish("section_done");
        this.#testSave = undefined;
        this.#savePatch = section === 7 ? this.#plan.save_patch : undefined;
        this.#saveNote = this.#savePatch && "игра ещё не читала сохранение";
        await click(start, 500);
        continue;
      }
      if (has(/^(Retry|Try again)/i) || (has(/^Start over$/) && !has(/^Next section$/)))
        return finish("failed", { current_step: step, questionnaire: state.questionnaire.slice(-900), measured: await this.#measure() });

      const missing = /has not called gameReady in 30 seconds/.test(step);
      if (missing || (!has(/^(Yes|No|Continue|Reload Game|Cold boot|Start)/) && Date.now() - idleSince > 75_000)) {
        views.push({ name: "игра не загрузилась", image: await this.#shoot() });
        return finish("stuck", { current_step: step, measured: await this.#measure(),
          hint: "Если есть still_loading, это сеть: открой тест заново через manual_test_open, раздел начнётся сначала." });
      }

      // Кадр в момент gameReady: до него и сразу после
      if (section === 1 && !this.#run.readyShot) {
        if (/Checking if gameReady was called after|Measuring how much|blocked script|JS heap/.test(step)) {
          this.#run.readyShot = true;
          if (previous) views.push({ name: "до gameReady (не раньше 0,5 с)", image: previous });
          views.push({ name: "сразу после gameReady", image: await this.#shoot() });
        } else if (/gameReady/.test(step)) previous = await this.#shoot().catch(() => previous);
      }

      const cold = has(/^Cold boot/);
      if (cold) { await click(cold, 3000); continue; }
      if (has(/^Start Muting Test$/)) {
        this.#run.before = await this.#waitFor((m) => m.audio?.peak > LOUD);
        await click("Start Muting Test", 3500);
        continue;
      }
      if (/onPause/.test(step) && has(/^Start$/)) { await click("Start", 4000); continue; }
      if (has(/^Reload Game$/)) { await click("Reload Game", 1500); continue; }

      if (has(/^Continue$/)) {
        if (/until audio is playing|actively running/.test(step)) {
          this.#run.before = await this.#waitFor((m) => m.audio?.peak > LOUD && m.fps > 0);
          if (!(this.#run.before.audio?.peak > LOUD) && this.#given.has_audio?.button !== "No") {
            views.push({ name: "игра без звука", image: await this.#shoot() });
            return finish("no_sound", { measured: brief(this.#run.before), hint: "Звука нет ещё до проверки. Верни громкость в настройках игры через manual_test_play и вызови снова." });
          }
        }
        if (/progress should be saved/.test(step)) {
          if (!this.#plan.progress) {
            views.push({ name: "игра с чистым сохранением", image: await this.#shoot() });
            return finish("needs_input", { need_plan: "progress", hint: "Передай plan.progress: действия, после которых прогресс должен сохраниться." });
          }
          await this.play(this.#plan.progress);
          views.push({ name: "прогресс до перезагрузки", image: await this.#shoot() });
        }
        // Раздел может подтвердить и сам пользователь: тогда device во всех ответах говорит, кто и на чём проверял
        const confirmed = GROUPS.at(-1).every((id) => this.#given[id]?.device);
        if (section === 8 && !this.#run.phone && !confirmed) {
          const phone = this.#mobileLink ? await this.phone.start() : { ready: false, problem: "Кабинет ещё не выдал ссылку для телефона." };
          if (!phone.ready) return finish("needs_phone", { mobile_link: this.#mobileLink });
          const tested = await this.phone.test(this.#mobileLink, { portrait: this.#plan.phone_portrait, landscape: this.#plan.phone_landscape })
            .catch(async (error) => { if ((await this.phone.status()).ready) throw error; }); // телефон отключили посреди проверки
          if (!tested) return finish("needs_phone", { mobile_link: this.#mobileLink });
          const { views: shots, ...result } = tested;
          this.#run.phone = result;
          views.push(...shots);
        }
        await click("Continue", /landscape/.test(step) ? 2500 : 600);
        continue;
      }

      if (has(/^Yes$/)) {
        const id = questionId(step);
        let answer = this.#given[id] ?? this.#plan.facts?.[id];
        if (!answer) {
          const measured = await this.#prepare(id);
          answer = this.#given[id] ?? autoAnswer(id, measured);
          if (!answer) {
            const group = GROUPS.find((ids) => ids.includes(id)) ?? [id];
            if (!id) this.store.log("unknown_question", { step });
            return finish("needs_answer", { questions: group.slice(group.indexOf(id)).filter((name) => !this.#plan.facts?.[name]), ...(!id && { current_step: step }), measured: brief(measured) });
          }
        }
        delete this.#given[id];
        await this.answer({ ...answer, ...(section === 8 && !answer.device && this.#run.phone && { device: this.#run.phone.device }), wait_ms: 400, quiet: true });
        log.push(`${id}=${answer.button}`);
        continue;
      }
      await page.waitForTimeout(300);
    }
  }

  async #waitFor(check, timeout = 20_000) {
    let measured;
    for (const end = Date.now() + timeout; Date.now() < end; await this.#page.waitForTimeout(400)) if (check(measured = await this.#measure())) return measured;
    return measured;
  }

  /** Довести игру до состояния, о котором спрашивает опросник, и измерить. */
  async #prepare(id) {
    const page = this.#page, plan = this.#plan, views = this.#run.views;
    const shot = async (name) => views.push({ name, image: await this.#shoot() });
    const settle = 3300; // громкость и кадры считаются за последние 3 секунды
    // После перезагрузки игра первые секунды не слушает нажатия
    if (!["muted", "paused", "paused_audio"].includes(id)) await this.#waitFor((m) => m.fps >= 20 && !m.still, 15_000);
    let extra = {};
    if (/_portrait$/.test(id) && !this.#run.portrait) { this.#run.portrait = true; await shot("портрет"); if (plan.portrait) { await this.play(plan.portrait); await shot("портрет: после действий"); } }
    else if (/_landscape$/.test(id) && !this.#run.landscape) { this.#run.landscape = true; await shot("альбом: сразу после поворота"); if (plan.landscape) { await this.play(plan.landscape); await shot("альбом: после действий"); } }
    else if (id === "renders_after_zero_viewport") {
      await page.waitForTimeout(1500);
      const [image, box] = [await this.#shoot(), await this.#frameBox()];
      extra.detail = image && box ? Math.round(image.length / (box.width * box.height) * 100) / 100 : 0;
      if (!(extra.detail > 0.08)) views.push({ name: "после запуска в 0×0", image });
    }
    else if (["has_audio", "unmuted", "boot_unmuted", "resumed_audio"].includes(id)) return this.#waitFor((m) => m.audio?.peak > LOUD);
    else if (id === "muted") return { ...await this.#waitFor((m) => m.audio?.peak === 0, 8000), before: this.#run.before };
    else if (id === "boot_muted") await page.waitForTimeout(settle + 1500); // музыка могла бы включиться после gameReady
    else if (id === "audio_settings" && plan.settings) { await this.play(plan.settings); await shot("настройки звука"); }
    else if (id === "in_game_mute" || id === "in_game_unmute") {
      extra = await this.#act(id === "in_game_mute" ? plan.mute : plan.unmute);
      await page.waitForTimeout(settle);
      await shot(id === "in_game_mute" ? "звук выключен в игре" : "звук включён в игре");
    } else if (id === "resumed") { extra = await this.#act(plan.move); if (!extra.moved) await shot("после resume"); }
    else if (id === "progress_loaded" || id === "progress_cleared") {
      await page.waitForTimeout(1500);
      if (plan.progress_check) await this.play(plan.progress_check);
      await shot(id === "progress_loaded" ? "прогресс после перезагрузки" : "после очистки сохранения");
    } else if (id === "steady_fps") {
      const parts = [];
      for (const step of plan.gameplay ?? []) { await this.play([step]); parts.push(await this.#metrics()); }
      if (parts.length) extra = { played: { fps: Math.min(...parts.map((part) => part?.fps ?? 0)), longest_frame_ms: Math.max(...parts.map((part) => part?.longest_frame_ms ?? 0)) } };
      if (!parts.length) await shot("игра");
    } else if (/^(exit_button|buttons_work)$/.test(id) && !this.#run.ui) { this.#run.ui = true; await shot("меню"); if (plan.ui) await this.play(plan.ui); }
    else if (/^phone_/.test(id)) return this.#run.phone ?? { phone_test: "не проводилась" };
    if (id === "paused_audio") extra.before = this.#run.before;
    return { ...await this.#measure(), ...extra };
  }

  async #click(button) {
    const target = this.#page.locator(`${PANEL} button:visible:enabled`).filter({ hasText: new RegExp(`^\\s*${button.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i") });
    if (!await target.count()) throw new ZabavaError(`Нет кнопки «${button}». Доступны: ${(await this.state()).buttons.join(", ") || "нет"}.`);
    await target.first().click({ timeout: 10_000 });
  }

  async answer({ button, evidence, device, wait_ms = 1500, quiet = false }) {
    const page = this.#require();
    const before = await this.state();
    checkAnswer({ button, evidence, device }, /(Section|Раздел) 8 /.test(before.progress ?? "") ? "Mobile" : "");
    await this.#click(button);
    if (evidence) {
      this.#answers.push({ at: new Date().toISOString(), section: before.progress, step: before.current_step, button, evidence, ...(device && { device }) });
      this.#saveReport();
    }
    await page.waitForTimeout(wait_ms);
    return quiet ? null : this.look("page");
  }
}
