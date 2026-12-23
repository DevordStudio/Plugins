// Доступ к кабинету через отдельный профиль Chrome. Пользователь входит в него сам, пароль сервер не видит.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { open, stat } from "node:fs/promises";
import { chromium } from "playwright-core";

export const SITE = "https://developers.zabava.games";
// Вход лежит вне репозитория: переустановка и git clean его не трогают, в коммит он не попадёт
export const DATA = join(homedir(), ".zabava-mcp");
export const PROFILE = process.env.ZABAVA_PROFILE || join(DATA, "profile");
const LOGIN_HINT = "Нет входа в кабинет. Вызови zabava_login: откроется окно Chrome, пользователь войдёт сам и закроет окно.";

export class ZabavaError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export function chromePath() {
  const candidates = [
    process.env.ZABAVA_CHROME,
    join(process.env.ProgramFiles || "C:/Program Files", "Google/Chrome/Application/chrome.exe"),
    join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Google/Chrome/Application/chrome.exe"),
    join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new ZabavaError("Не найден Google Chrome. Укажи путь в переменной ZABAVA_CHROME.");
  return found;
}

/** Собирает понятный текст из ответа сервера с ошибкой. */
export function describeError(status, body) {
  if (status === 401) return LOGIN_HINT;
  const parts = [];
  if (typeof body?.message === "string") parts.push(body.message);
  if (body?.errors) parts.push(JSON.stringify(body.errors).slice(0, 1500));
  const text = parts.join(" ") || (typeof body === "string" ? body.slice(0, 300) : "без описания");
  if (status === 409) return `Черновик изменился, пока его редактировали. Прочитай его заново и повтори. ${text}`;
  return `Кабинет ответил ${status}: ${text}`;
}

/** Чтение повторять безопасно всегда, запись — только если соединение не успело установиться. */
export function canRetry(method, error) {
  const text = String(error?.message);
  if (/before secure TLS connection|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(text)) return true;
  return method === "GET" && /ECONNRESET|ETIMEDOUT|socket hang up|EPIPE/.test(text);
}

const CHUNK_ATTEMPTS = 4;
/** Повторять часть загрузки стоит при обрыве связи и сбое сервера, но не при отказе кабинета (вход, права, размер). */
export function canRetryChunk(error) {
  return error?.status === undefined || error.status >= 500;
}

/** Playwright дописывает к ошибке журнал с cookie входа, поэтому наружу идёт только код причины. */
export function networkError(error) {
  const code = String(error?.message).match(/\b(E[A-Z_]{4,}|Timeout)\b/)?.[0] ?? "нет подробностей";
  return new ZabavaError(`Нет связи с кабинетом (${code}). Прочитай черновик и повтори действие.`);
}

// Видеокарта и звук нужны игре в «Ручном тесте».
// Без QUIC: через HTTP/3 крупные файлы игры из превью иногда зависают на середине
const BROWSER_ARGS = ["--disable-quic", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
  ...(process.platform === "win32" ? ["--use-angle=d3d11"] : [])];
const IDLE_MS = 20_000;

export class ZabavaClient {
  #context;
  #opening;
  #loginWindow;
  #idle;
  #held = false;

  /** Обычное окно Chrome без автоматизации: человек входит и закрывает его. */
  async openLogin() {
    if (this.#loginWindow) throw new ZabavaError("Окно входа уже открыто. Войди в кабинет и закрой его.");
    await this.close();
    mkdirSync(PROFILE, { recursive: true });
    const child = spawn(
      chromePath(),
      [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--new-window", `${SITE}/login`],
      { stdio: "ignore" },
    );
    this.#loginWindow = child;
    const done = () => { this.#loginWindow = undefined; };
    child.once("exit", done);
    child.once("error", done);
    return child;
  }

  async #open() {
    if (this.#loginWindow) throw new ZabavaError("Открыто окно входа. Пользователь должен войти и закрыть его.");
    if (!existsSync(PROFILE)) throw new ZabavaError(LOGIN_HINT, 401);
    if (this.#context) return this.#context;
    // Другая сессия отдаёт профиль через 20 секунд простоя: подождать проще, чем повторять вызов
    const launch = async () => {
      for (let attempt = 1; ; attempt++) {
        try { return await chromium.launchPersistentContext(PROFILE, { executablePath: chromePath(), headless: true, args: BROWSER_ARGS }); } catch (error) {
          if (attempt === 6) throw error;
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
      }
    };
    this.#opening ??= launch()
      .catch(() => { throw new ZabavaError("Профиль MCP занят: им пользуется другая сессия, похоже, там идёт тест. Повтори позже."); })
      .then((context) => {
        context.once("close", () => { this.#context = undefined; });
        this.#context = context;
        return context;
      })
      .finally(() => { this.#opening = undefined; });
    return this.#opening;
  }

  browser() { return this.#open(); }

  /** Пока идёт ручной тест, браузер не закрывается; иначе простаивающий профиль отдаётся другим сессиям. */
  hold(held) {
    this.#held = held;
    this.#release();
  }

  #release() {
    clearTimeout(this.#idle);
    if (!this.#held) this.#idle = setTimeout(() => this.close(), IDLE_MS).unref();
  }

  async close() {
    clearTimeout(this.#idle);
    const context = this.#context;
    this.#context = undefined;
    await context?.close().catch(() => {});
  }

  async request(method, path, { json, multipart, params, timeout = 60_000 } = {}) {
    const context = await this.#open();
    clearTimeout(this.#idle);
    try { return await this.#send(context, method, path, { json, multipart, params, timeout }); } finally { this.#release(); }
  }

  async #send(context, method, path, { json, multipart, params, timeout }) {
    const headers = { Accept: "application/json", Origin: SITE, Referer: `${SITE}/testing/games` };
    const xsrf = (await context.cookies(SITE)).find((cookie) => cookie.name === "XSRF-TOKEN");
    if (xsrf) headers["X-XSRF-TOKEN"] = decodeURIComponent(xsrf.value);
    const send = () => context.request.fetch(`${SITE}/api/${path}`, {
      method, headers, params, timeout,
      ...(json !== undefined && { data: json }),
      ...(multipart && { multipart }),
      failOnStatusCode: false,
    });
    let response;
    for (let attempt = 1; !response; attempt++) {
      try {
        response = await send();
      } catch (error) {
        if (attempt < 4 && canRetry(method, error)) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
          continue;
        }
        throw networkError(error);
      }
    }
    const text = await response.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* не JSON */ }
    if (!response.ok()) throw new ZabavaError(describeError(response.status(), body), response.status(), body);
    if (typeof body === "string" && body) throw new ZabavaError("Кабинет вернул не JSON: возможно, изменился адрес API.");
    return body?.data ?? body;
  }

  get(path, params) { return this.request("GET", path, { params }); }
  post(path, json = {}, options) { return this.request("POST", path, { json, ...options }); }
  put(path, json = {}) { return this.request("PUT", path, { json }); }

  /** Загрузка большого файла частями — так же, как это делает сам сайт. */
  async uploadChunked(filePath, mimeType, onProgress = () => {}) {
    const { size } = await stat(filePath);
    const session = await this.post("uploads", { filename: basename(filePath), size, mime_type: mimeType });
    const id = session.upload_id;
    if (!id) throw new ZabavaError("Кабинет не создал сеанс загрузки.");
    const chunkSize = session.chunk_size || 1_048_576;
    const total = session.total_chunks || Math.ceil(size / chunkSize);
    const file = await open(filePath, "r");
    try {
      for (let index = 0; index < total; index++) {
        const length = Math.min(chunkSize, size - index * chunkSize);
        const buffer = Buffer.alloc(length);
        await file.read(buffer, 0, length, index * chunkSize);
        // Часть с тем же номером заменяет прежнюю, поэтому при обрыве связи её можно отправить снова
        for (let attempt = 1; ; attempt++) {
          try {
            await this.request("PUT", `uploads/${id}/chunks/${index}`, {
              multipart: { chunk: { name: "blob", mimeType: "application/octet-stream", buffer } },
              timeout: 180_000,
            });
            break;
          } catch (error) {
            if (attempt === CHUNK_ATTEMPTS || !canRetryChunk(error)) throw error;
            await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
          }
        }
        onProgress(index + 1, total);
      }
      return id;
    } catch (error) {
      await this.request("DELETE", `uploads/${id}`).catch(() => {});
      throw error;
    } finally {
      await file.close();
    }
  }
}
