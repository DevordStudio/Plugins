#!/usr/bin/env node
// MCP-сервер кабинета GameDistribution (stdio, без зависимостей).
// Запроса активации, удаления и отметки «SDK проверен» здесь намеренно нет: это делает человек в кабинете.
// Из консоли: node src/server.js --call gd_game "{\"game_id\":123}"
import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { api, dictionary, forgetCache, userId } from "./api.js";
import { login } from "./auth.js";
import { AGES, COMPATIBILITY, COVERS, GENDERS, LISTS, PLAY_MODES, buildChanges, card, covers, difference, missing, pick, requireDraft, status, view } from "./card.js";
import { inspectZip, jpegSize } from "./files.js";

const VERSION = "2.0.0";
const MAX_ZIP = 500 * 1024 * 1024;
const UPLOAD_TIMEOUT = 900_000;

const load = (id) => api("GET", `games/${id}`);

function upload(game, file, name, fields = {}) {
  const form = new FormData();
  form.append("file", file, name);
  for (const [key, value] of Object.entries({ ...fields, gameId: game.id })) form.append(key, String(value));
  return api("POST", `assets/storage/${game.md5}`, form, UPLOAD_TIMEOUT);
}

async function resolve(kind, names) {
  try { return pick(kind, await dictionary(kind), names); } catch (error) {
    if (!error.unknownName) throw error;
    return pick(kind, await dictionary(kind, true), names); // название могло появиться после кэширования
  }
}

async function gdLogin() {
  await login();
  forgetCache();
  return "Вход выполнен";
}

async function gdGames({ search = "", limit = 25 }) {
  const query = new URLSearchParams({ page: 1, limit, search, sort: "game.CreatedAt", sortBy: "desc" });
  const { data = [] } = await api("GET", `users/${await userId()}/games?${query}`);
  return data.map((game) => `${game.id} | ${game.title} | ${status(game)} | ${game.md5}`).join("\n") || "Игр не найдено";
}

const gdGame = async ({ game_id, texts }) => view(await load(game_id), texts);

async function gdDictionary({ kind, search = "" }) {
  const wanted = search.toLowerCase();
  return (await dictionary(kind)).map(({ title }) => title).filter((title) => title.toLowerCase().includes(wanted)).join(", ") || "Ничего не найдено";
}

async function gdUpdateGame(args) {
  const kinds = Object.keys(LISTS).filter((kind) => args[kind]);
  const [game, ...lists] = await Promise.all([load(args.game_id), ...kinds.map((kind) => resolve(kind, args[kind]))]);
  requireDraft(game, args.allow_not_draft || args.dry_run);
  const changes = buildChanges(game, args, Object.fromEntries(kinds.map((kind, i) => [kind, lists[i]])));
  const changed = difference(game, { ...game, ...changes });
  if (args.dry_run) {
    const old = card(game);
    return { dry_run: true, will_replace: Object.fromEntries(changed.map((key) => [key, old[key] ?? null])) };
  }
  if (!changed.length) return "Все переданные значения уже стоят, сохранять нечего";
  const { rewardedAds, ...body } = game; // этот флаг ставит сам GD, форма сайта его тоже не отправляет
  await api("PUT", `games/${args.game_id}`, { ...body, ...changes, gameUpdateChanges: Object.keys(changes) });
  // Ответу PUT не верим на слово: сверяем то, что сохранилось
  const saved = await load(args.game_id);
  const lost = difference({ ...saved, ...changes }, saved);
  return { saved: changed.filter((key) => !lost.includes(key)), ...(lost.length && { not_saved: lost }), missing: missing(saved) };
}

async function gdUploadCovers({ game_id, paths, allow_not_draft }) {
  const [game, ...files] = await Promise.all([load(game_id), ...paths.map(async (path) => {
    const content = await readFile(path);
    let size;
    try { size = jpegSize(content); } catch (error) { throw new Error(`${path}: ${error.message}`); }
    if (!COVERS.includes(size)) throw new Error(`${path}: размер ${size}, нужен один из ${COVERS.join(", ")}`);
    return { size, content };
  })]);
  requireDraft(game, allow_not_draft);
  if (new Set(files.map(({ size }) => size)).size < files.length) throw new Error("Две обложки одного размера: вторая заменит первую");
  const done = [];
  for (const { size, content } of files) {
    const [width, height] = size.split("x");
    const name = `${game.md5}-${size}.jpg`;
    try { await upload(game, new Blob([content], { type: "image/jpeg" }), name, { width, height, name }); } catch (error) {
      throw new Error(`${size} не загружена (загружены: ${done.join(", ") || "нет"}): ${error.message}`);
    }
    done.push(size);
  }
  const saved = await load(game_id);
  const lost = done.filter((size) => !covers(saved).includes(size));
  return { uploaded: done, ...(lost.length && { not_saved: lost }), missing: missing(saved) };
}

async function gdUploadBuild({ game_id, path, allow_other_game_id, allow_not_draft }) {
  const [game, zip, file] = await Promise.all([load(game_id), inspectZip(path), openAsBlob(path, { type: "application/x-zip-compressed" })]);
  requireDraft(game, allow_not_draft);
  if (zip.size > MAX_ZIP) throw new Error("Архив больше 500 МБ");
  if (!zip.html.toLowerCase().includes(game.md5.toLowerCase()) && !allow_other_game_id)
    throw new Error(`В index.html нет Game ID этой игры (${game.md5}): реклама не заработает. Если он задан в другом файле — allow_other_game_id: true`);
  await upload(game, file, "game.zip");
  const saved = await load(game_id);
  return { uploaded_mb: Math.round(zip.size / 1e5) / 10, missing: missing(saved), note: "GD сбросил проверку рекламы: SDK и Rewarded нужно снова проверить в предпросмотре кабинета" };
}

// ── Описание инструментов: его читает модель в каждой сессии, поэтому коротко ──

const text = (description) => ({ type: "string", ...(description && { description }) });
const flag = (description) => ({ type: "boolean", ...(description && { description }) });
const oneOf = (options, description) => ({ ...text(description), enum: Object.keys(options) });
const list = (items, description) => ({ type: "array", items, ...(description && { description }) });
const GAME_ID = { type: "integer", description: "Номер из gd_games" };
const NOT_DRAFT = flag("Только с согласия пользователя");

const TOOLS = {
  gd_login: { run: gdLogin, description: "Вход: открывает страницу GD в браузере и ждёт пользователя до 3 минут. Нужен, если другой инструмент сообщил, что входа нет." },
  gd_games: { run: gdGames, read: true, description: "Игры кабинета: номер, название, статус, Game ID для SDK.", properties: { search: text(), limit: { type: "integer" } } },
  gd_game: {
    run: gdGame, read: true, description: "Карточка игры и чего не хватает до активации (missing).",
    properties: { game_id: GAME_ID, texts: flag("Показать описания целиком, а не их длину") }, required: ["game_id"],
  },
  gd_dictionary: {
    run: gdDictionary, read: true, description: "Допустимые жанры, теги, языки. Для tags задавай search: их 700.",
    properties: { kind: oneOf(LISTS), search: text() }, required: ["kind"],
  },
  gd_update_game: {
    run: gdUpdateGame, description: "Меняет только переданные поля и сверяет сохранённое. Тексты на английском. Неверный жанр, тег или язык вернёт похожие, заранее gd_dictionary не нужен.",
    properties: {
      game_id: GAME_ID, title: text(), description: text("120-500 символов"), instructions: text("Управление, 10-500"), key_features: text("До 300"),
      genres: list(text(), "1-2"), tags: list(text()), languages: list(text(), "English, Russian…"),
      ages: list(oneOf(AGES)), genders: list(oneOf(GENDERS)), width: { type: "integer" }, height: { type: "integer" },
      no_blood: flag(), child_friendly: flag(), https: flag("Нет запросов без HTTPS"),
      compatibility: oneOf(COMPATIBILITY, "both = android+ios; телефоны — только если проверены"), play_mode: oneOf(PLAY_MODES, "Нужен для телефонов"),
      dry_run: flag("Не сохранять, показать заменяемые значения"), allow_not_draft: NOT_DRAFT,
    },
    required: ["game_id"],
  },
  gd_upload_covers: {
    run: gdUploadCovers, description: "Загружает обложки JPEG, прежние того же размера заменяет. Нужны 512x384, 512x512, 200x120; можно 1280x720, 1280x550.",
    properties: { game_id: GAME_ID, paths: list(text(), "Полные пути"), allow_not_draft: NOT_DRAFT }, required: ["game_id", "paths"],
  },
  gd_upload_build: {
    run: gdUploadBuild, description: "Загружает zip игры вместо прежнего; сначала проверяет index.html в корне, пути и Game ID.",
    properties: { game_id: GAME_ID, path: text("Полный путь"), allow_other_game_id: flag(), allow_not_draft: NOT_DRAFT }, required: ["game_id", "path"],
  },
};

/** Проверка по той же схеме, которую видит модель: опечатка в имени поля не должна молча пропасть. */
function check(value, schema, name) {
  const type = Array.isArray(value) ? "array" : typeof value;
  if (type !== (schema.type === "integer" ? "number" : schema.type) || (schema.type === "integer" && !Number.isInteger(value))) throw new Error(`${name}: нужен тип ${schema.type}`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${name}: «${value}», допустимо: ${schema.enum.join(", ")}`);
  if (type === "array") {
    if (!value.length) throw new Error(`${name}: пустой список`);
    value.forEach((item) => check(item, schema.items, name));
  }
}

export async function call(name, input) {
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  if (!tool) throw new Error(`Нет инструмента ${name}`);
  const args = Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => value !== null && value !== undefined));
  const properties = tool.properties ?? {};
  for (const key of tool.required ?? []) if (!(key in args)) throw new Error(`Не передан параметр ${key}`);
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) throw new Error(`Нет параметра ${key}, есть: ${Object.keys(properties).join(", ")}`);
    check(value, properties[key], key);
  }
  for (const path of [args.path, ...(args.paths ?? [])]) if (path && !isAbsolute(path)) throw new Error(`Нужен полный путь: ${path}`);
  const result = await tool.run(args);
  return typeof result === "string" ? result : JSON.stringify(result);
}

export async function handle({ method, params }) {
  if (method === "initialize") return {
    protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "gamedistribution", version: VERSION },
    instructions: "Черновики игр developer.gamedistribution.com. Порядок: gd_game → gd_update_game → gd_upload_covers → gd_upload_build. Проверку SDK и запрос активации делает пользователь в кабинете.",
  };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: Object.entries(TOOLS).map(([name, { description, properties = {}, required, read }]) => ({
    name, description, inputSchema: { type: "object", properties, ...(required && { required }) }, ...(read && { annotations: { readOnlyHint: true } }),
  })) };
  if (method === "tools/call") {
    try { return { content: [{ type: "text", text: await call(params?.name, params?.arguments) }] }; } catch (error) {
      return { content: [{ type: "text", text: error.message }], isError: true };
    }
  }
  throw Object.assign(new Error("Method not found"), { code: -32601 });
}

function serve() {
  createInterface({ input: process.stdin }).on("line", async (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message?.id === undefined) return; // уведомление ответа не ждёт
    const reply = { jsonrpc: "2.0", id: message.id };
    try { reply.result = await handle(message); } catch (error) { reply.error = { code: error.code ?? -32603, message: error.message }; }
    process.stdout.write(`${JSON.stringify(reply)}\n`);
  });
}

if (import.meta.main) {
  const [mode, name, args] = process.argv.slice(2);
  if (mode === "--call") {
    try { console.log(await call(name, JSON.parse(args || "{}"))); } catch (error) { console.error(`Ошибка: ${error.message}`); process.exitCode = 1; }
  } else serve();
}
