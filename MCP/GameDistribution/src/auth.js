// Вход в кабинет. Пароль вводит человек на странице GD, сервер получает только токен.
// Токен лежит в домашней папке и зашифрован Windows (DPAPI): прочитать его может только этот пользователь.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

export const DATA = process.env.GAMEDISTRIBUTION_HOME || join(homedir(), ".gamedistribution-mcp");
export const CACHE = join(DATA, "cache.json");
const STORE = join(DATA, "token.bin");
const IDP = "https://idp.azerionconnect.com/auth/realms/azerion/protocol/openid-connect/";
const CLIENT_ID = "503df5a3-6c26-4701-8b4e-584c34a5b57a"; // публичный id сайта кабинета, не секрет
const PORT = 3000; // единственный локальный адрес возврата, разрешённый для этого клиента
const REDIRECT = `http://localhost:${PORT}/`;
const LOGIN_TIMEOUT = 180_000;
const LOGIN_HINT = "Нет входа в GameDistribution или он истёк. Вызови gd_login: пользователь войдёт в браузере";

/** Protect | Unprotect. Данные идут через stdin, а не через командную строку: её видят другие программы. */
function dpapi(action, data) {
  const script = "Add-Type -AssemblyName System.Security;"
    + `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}(`
    + "[Convert]::FromBase64String([Console]::In.ReadToEnd()),$null,'CurrentUser')))";
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stdin.on("error", () => {});
    child.once("error", () => reject(new Error("Не запускается powershell.exe: он нужен, чтобы расшифровать вход")));
    child.once("close", (code) => (code === 0 && output ? resolve(Buffer.from(output, "base64")) : reject(new Error(LOGIN_HINT))));
    child.stdin.end(data.toString("base64"));
  });
}

let session = null; // расшифрованный вход: PowerShell запускается один раз за жизнь сервера
let sealed = null; // байты файла, из которых он получен
let pending = null; // общий запрос входа для одновременных вызовов

/** Вход из файла. Файл мог обновить сервер другой сессии Claude, поэтому сверяем байты. */
async function load() {
  if (!existsSync(STORE)) throw new Error(LOGIN_HINT);
  const bytes = await readFile(STORE);
  if (!session || !sealed?.equals(bytes)) {
    session = JSON.parse(await dpapi("Unprotect", bytes));
    sealed = bytes;
  }
  return session;
}

export async function save(reply) {
  const now = Date.now() / 1000;
  const next = {
    access: reply.access_token, access_until: now + (reply.expires_in ?? 60) - 20,
    refresh: reply.refresh_token, refresh_until: now + (reply.refresh_expires_in || 1e9) - 20,
  };
  const bytes = await dpapi("Protect", Buffer.from(JSON.stringify(next)));
  await mkdir(DATA, { recursive: true });
  const temp = `${STORE}.${process.pid}.tmp`;
  await writeFile(temp, bytes);
  await rename(temp, STORE);
  session = next;
  sealed = bytes;
  return next;
}

async function request(form) {
  const response = await fetch(`${IDP}token`, {
    method: "POST", body: new URLSearchParams({ ...form, client_id: CLIENT_ID }), signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(response.status < 500 ? LOGIN_HINT : `Сервер входа GameDistribution не отвечает (HTTP ${response.status})`);
  return save(await response.json());
}

async function obtain(rejected) {
  const usable = (data) => data.access !== rejected && data.access_until > Date.now() / 1000;
  const data = await load();
  if (usable(data)) return data.access;
  if (!data.refresh || data.refresh_until < Date.now() / 1000) throw new Error(LOGIN_HINT);
  try {
    return (await request({ grant_type: "refresh_token", refresh_token: data.refresh })).access;
  } catch (error) {
    const fresh = await load(); // вход мог только что обновить другой сервер
    if (fresh !== data && usable(fresh)) return fresh.access;
    throw error;
  }
}

/** Действующий токен. rejected — токен, который API только что отклонил. */
export function token(rejected) {
  if (session && session.access !== rejected && session.access_until > Date.now() / 1000) return Promise.resolve(session.access);
  pending ??= obtain(rejected).finally(() => { pending = null; });
  return pending;
}

const openBrowser = (url) => spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { stdio: "ignore" }).on("error", () => {});

export async function login(open = openBrowser) {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const server = createServer();
  try {
    await new Promise((resolve, reject) => {
      server.once("error", () => reject(new Error(`Порт ${PORT} занят другой программой (например dev-сервером): закрой её и повтори вход`)));
      server.listen(PORT, "127.0.0.1", resolve);
    });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Вход не выполнен: нет ответа за 3 минуты")), LOGIN_TIMEOUT);
      server.on("request", (req, res) => {
        const query = new URL(req.url, REDIRECT).searchParams;
        const ours = query.get("state") === state;
        const done = ours && query.has("code");
        res.writeHead(ours ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(`<meta charset=utf-8><p>${done ? "Готово, вкладку можно закрыть." : "Вход не выполнен."}`, () => {
          if (!ours) return;
          clearTimeout(timer);
          done ? resolve(query.get("code")) : reject(new Error(`Вход не выполнен: ${query.get("error")}`));
        });
      });
      open(`${IDP}auth?${new URLSearchParams({
        client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: "code", scope: "openid", state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
      })}`);
    });
    await request({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: verifier });
    await rm(CACHE, { force: true }); // в кэше id прежнего пользователя
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
