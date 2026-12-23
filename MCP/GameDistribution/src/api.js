// Внутренний API сайта developer.gamedistribution.com: не документирован и может измениться без предупреждения.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { CACHE, DATA, token } from "./auth.js";

const API = "https://developer-api-nest-prod-aws.gamedistribution.com/api/v1.0/";
const DICTIONARIES = { genres: "categories?limit=-1", tags: "tags?page=1&limit=-1", languages: "languages" };
const CACHE_LIFE = 7 * 24 * 3600_000;

/** body: объект уходит как JSON, FormData — как есть. */
export async function api(method, path, body, timeout = 120_000) {
  const form = body instanceof FormData;
  const send = (access) => fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${access}`, Accept: "application/json", "X-Requested-With": "XMLHttpRequest",
      ...(body && !form && { "Content-Type": "application/json" }),
    },
    body: form ? body : body && JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const attempt = async (access) => {
    try { return await send(access); } catch (error) {
      if (method === "GET" && error.name !== "TimeoutError") return send(access); // чтение при обрыве связи безопасно повторить
      throw error;
    }
  };
  let response;
  try {
    const access = await token();
    response = await attempt(access);
    if (response.status === 401) response = await attempt(await token(access));
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error(`GameDistribution не ответил за ${timeout / 1000} с (${method} ${path})`);
    if (error.cause) throw new Error(`Нет связи с GameDistribution: ${error.cause.code ?? error.cause.message}`);
    throw error;
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${path}: ${text.slice(0, 600)}`);
  let data;
  try { data = JSON.parse(text || "{}"); } catch { throw new Error(`GameDistribution ответил не JSON: ${text.slice(0, 200)}`); }
  if (data && typeof data === "object" && "success" in data) {
    if (!data.success) throw new Error(`GameDistribution: ${JSON.stringify(data.error).slice(0, 600)}`);
    return data.result;
  }
  return data;
}

let cache = null;

/** Редко меняющиеся данные (справочники, id пользователя) хранятся на диске неделю. */
async function cached(key, fetchValue, refresh) {
  cache ??= await readFile(CACHE, "utf8").then(JSON.parse).catch(() => ({}));
  const hit = cache[key];
  if (hit && !refresh && Date.now() - hit.at < CACHE_LIFE) return hit.value;
  const value = await fetchValue();
  cache[key] = { at: Date.now(), value };
  await mkdir(DATA, { recursive: true });
  await writeFile(CACHE, JSON.stringify(cache)).catch(() => {}); // без кэша только медленнее
  return value;
}

export const forgetCache = () => { cache = null; };

export const dictionary = (kind, refresh) => cached(kind, async () => {
  const result = await api("GET", DICTIONARIES[kind]);
  return (Array.isArray(result) ? result : result.data ?? []).filter((item) => item.title?.trim()).map(({ id, title }) => ({ id, title }));
}, refresh);

export const userId = () => cached("user", async () => {
  const user = await api("GET", "users/userinfo");
  const id = user.userId ?? user.id ?? user.Id ?? user.UserId;
  if (!id) throw new Error("В ответе users/userinfo нет id пользователя");
  return id;
});
