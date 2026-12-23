#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ZabavaClient } from "./client.js";
import { ManualTest } from "./manual-test.js";
import { checkScenario, loadScenario, saveScenario } from "./scenario.js";
import { Store } from "./storage.js";
import { checkBuild, sha256, zipEntries } from "./zip.js";
import {
  ACCESSIBILITY, AGE_QUESTIONS, COVERS, DEFAULT_SKIPPED_CHECKS,
  buildAgeAnswers, checkCover, imageInfo, summarizeDraft, summarizeRun, written,
} from "./draft.js";

// Версия одна — в package.json
const { version: VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const client = new ZabavaClient();
const store = new Store();
const manualTest = new ManualTest(client, undefined, store);
const server = new McpServer({ name: "zabava", version: VERSION }, {
  instructions: [
    "Заполняет черновики игр в кабинете developers.zabava.games: «Детали», «Возрастной рейтинг», «Проверка» — и проходит «Ручной тест».",
    "Порядок: get_draft → upload_build (если сборка новая) → upload_covers → update_details → set_age_rating → run_verification → «Ручной тест» → get_draft.",
    "get_draft показывает всё, что осталось до отправки: missing, состояние «Ручного теста» (manual_test) и замечания модерации (moderation). Вернули на доработку — начни с moderation.",
    "Черновик правят и другие участники кабинета: сначала прочитай его, чужое заполненное не затирай (update_details с only_empty: true).",
    "Все сведения бери из самой игры: описание рекламы и ответы анкеты — это заявления разработчика, спорные ответы согласуй с пользователем.",
    "«Ручной тест»: manual_test_open → manual_test_run, пока не finished → manual_test_close. Пошагово (look, play, answer) — только когда run остановился на необычном.",
    "Телефон: если manual_test_open вернул phone.ready = false, сразу напомни пользователю подключить и разблокировать его, но продолжай тест. При needs_phone: если нужны правки и новая сборка, вызови phone_wait на 5 минут и, не дождавшись, начинай правки; если остался только телефон, спроси пользователя: подключить телефон или он сам проверил игру на телефоне. Во втором случае в device укажи, что проверял пользователь. Без проверки на телефоне раздел Mobile не отмечай.",
    "Отвечай только то, что сам увидел или измерил. Если игра не прошла проверку, отвечай честно «No» и сообщи пользователю. Раздел Mobile — только на настоящем телефоне.",
    "Сценарии игр (папка scenarios этого MCP, в git не входит), отчёты тестов и журнал (~/.zabava-mcp) лежат вне проектов игр. В репозиторий игры ничего из этого не пиши и не копируй: он может уйти на проверку издателю.",
    "Инструмент ведёт себя странно или не узнаёт страницу — вызови zabava_selfcheck: кабинет мог измениться.",
    "Отправки на модерацию и публикации здесь нет: их делает пользователь в кабинете.",
  ].join("\n"),
});

const GAMES = "testing/games";
const game = z.union([z.number().int(), z.string().min(1)]).describe("ID игры или её точное название");
const filePath = (text) => z.string().refine(isAbsolute, "Нужен абсолютный путь").describe(text);

const PAGE = 100;
async function listGames() {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const data = await client.get(GAMES, { per_page: PAGE, page });
    const items = Array.isArray(data) ? data : data.items || data.data || [];
    // Кабинет, который не понимает page, вернёт те же игры: на этом и остановимся
    const fresh = items.filter((item) => !all.some((known) => known.id === item.id));
    all.push(...fresh);
    if (items.length < PAGE || !fresh.length) break;
  }
  return all;
}

async function loadGame(ref) {
  let id = /^\d+$/.test(String(ref)) ? Number(ref) : null;
  if (id === null) {
    const matches = (await listGames()).filter((item) => item.title.trim().toLowerCase() === ref.trim().toLowerCase());
    if (matches.length !== 1) throw new Error(matches.length ? `Игр с названием «${ref}» несколько, укажи ID.` : `Игра «${ref}» не найдена.`);
    id = matches[0].id;
  }
  return client.get(`${GAMES}/${id}`);
}

const STATUS_HINTS = {
  build_updated: " Это значит: правки по замечаниям внесены и игра снова отправлена на проверку. Чтобы менять черновик, пользователь должен отозвать её с модерации в кабинете.",
  review: " Игра на модерации: чтобы менять черновик, пользователь должен отозвать её в кабинете.",
};

/** Черновик, который ещё можно менять: отправленную на проверку версию сервер не трогает. */
async function loadEditable(ref) {
  const item = await loadGame(ref);
  if (!item.draft_version) throw new Error(`У игры «${item.title}» нет черновика.`);
  if (!["pending", "revision"].includes(item.draft_version.status))
    throw new Error(`Игра «${item.title}» в статусе ${item.draft_version.status}: через MCP меняются только черновики.${STATUS_HINTS[item.draft_version.status] ?? ""}`);
  return item;
}

async function draftSummary(id) {
  const [item, covers] = await Promise.all([client.get(`${GAMES}/${id}`), client.get(`${GAMES}/${id}/cover-sets`)]);
  return summarizeDraft(item, Array.isArray(covers) ? covers : covers?.items || []);
}

/** После записи полный черновик не нужен: его отдаёт get_draft. */
const briefDraft = ({ status, archive, missing, ready }) => ({ status, archive: archive?.name ?? null, missing, ready });

const versionPath = (item) => `${GAMES}/${item.id}/versions/${item.draft_version.id}`;
const dictionary = (name) => client.get(`${GAMES}/${name}`, { per_page: 100, is_active: true });

async function findByName(kind, name) {
  const items = await dictionary(kind);
  const found = items.find((item) => item.name.toLowerCase() === name.trim().toLowerCase());
  if (!found) throw new Error(`Нет варианта «${name}». Доступно: ${items.map((item) => item.name).join(", ")}.`);
  return found;
}

function tool(name, title, description, inputSchema, hints, run) {
  server.registerTool(name, { title, description, inputSchema, annotations: { openWorldHint: true, ...hints } }, async (args, extra) => {
    try {
      const result = await run(args, extra);
      if (result?.image) return { content: [
        { type: "image", data: result.image.toString("base64"), mimeType: "image/jpeg" },
        { type: "text", text: JSON.stringify(result.info) },
      ] };
      return { content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result?.info ?? result) }] };
    } catch (error) {
      // Только первая строка: в остальных Playwright может показать заголовки запроса с cookie. Подробности — в журнале, уже без них.
      store.log("tool_error", { tool: name, args: Object.keys(args ?? {}).join(","), error: String(error.message), status: error.status, body: error.body && JSON.stringify(error.body).slice(0, 2000) });
      return { isError: true, content: [{ type: "text", text: String(error.message).split("\n")[0] }] };
    }
  });
}
const read = { readOnlyHint: true };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

tool("zabava_login", "Вход в кабинет", "Открывает отдельное окно Chrome для входа. Пользователь входит сам и закрывает окно; после этого проверь zabava_status.", {}, write, async () => {
  await client.openLogin();
  return "Открыто окно Chrome. Попроси пользователя войти в кабинет и закрыть это окно, затем вызови zabava_status.";
});

tool("zabava_status", "Статус входа", "Проверяет, выполнен ли вход в кабинет.", {}, read, async () => {
  const context = await client.get("testing/context");
  return { signed_in: true, developer: context.company?.developer?.display_name ?? null };
});

tool("list_games", "Список игр", "Игры кабинета с ID и статусами.", { search: z.string().optional().describe("Часть названия") }, read, async ({ search }) =>
  (await listGames())
    .filter((item) => !search || item.title.toLowerCase().includes(search.toLowerCase()))
    .map((item) => ({ id: item.id, title: item.title, status: `${item.version_status}/${item.version_status_state}`, updated_at: item.updated_at })));

tool("get_options", "Справочники", "Жанры, движки, особенности доступности, вопросы возрастной анкеты и требования к обложкам.", {}, read, async () => {
  const [genres, engines] = await Promise.all([dictionary("genres"), dictionary("engines")]);
  return {
    genres: genres.map((item) => item.name), engines: engines.map((item) => item.name),
    accessibility_features: ACCESSIBILITY, age_questions: AGE_QUESTIONS, covers: COVERS,
  };
});

tool("get_draft", "Прочитать черновик", "Все поля черновика и список незаполненного (missing).", { game }, read, async (args) =>
  draftSummary((await loadGame(args.game)).id));

const GAME_FIELDS = ["description", "primary_genre", "secondary_genre", "primary_engine", "custom_engine_name", "accessibility_features"];
const VERSION_FIELDS = ["version", "changelog", "preroll_ads", "rewarded_ads", "interstitial_ads", "music_credits", "music_confirmed"];
const filled = (value) => Array.isArray(value) ? value.length > 0 : typeof value === "string" ? written(value) : !!value;
const same = (a, b) => JSON.stringify(a).toLowerCase() === JSON.stringify(b).toLowerCase();

tool("update_details", "Заполнить «Детали»", "Меняет только переданные поля раздела «Детали», остальные сохраняются как есть. В ответе replaced — какие заполненные поля заменены.", {
  game,
  only_empty: z.boolean().default(false).describe("Не трогать уже заполненные поля: они вернутся в skipped. Так заполняют черновик, который правят и другие люди"),
  description: z.string().min(1).max(150).optional().describe("Описание для игроков, до 150 символов"),
  primary_genre: z.string().optional().describe("Название жанра из get_options"),
  secondary_genre: z.string().nullable().optional().describe("Название жанра; null — убрать"),
  primary_engine: z.string().optional().describe("Название движка из get_options"),
  custom_engine_name: z.string().optional().describe("Только для движка Other"),
  version: z.string().optional(),
  changelog: z.string().optional(),
  accessibility_features: z.array(z.enum(ACCESSIBILITY)).optional().describe("Только то, что игра действительно поддерживает"),
  preroll_ads: z.string().optional(),
  rewarded_ads: z.string().optional().describe("Когда и на каких условиях показывается rewarded"),
  interstitial_ads: z.string().optional().describe("Когда и на каких условиях показывается interstitial"),
  music_credits: z.string().optional(),
  music_confirmed: z.boolean().optional().describe("Заявление разработчика: авторы указаны в игре, музыка своя или музыки нет"),
}, write, async ({ only_empty, ...args }) => {
  const item = await loadEditable(args.game);
  const { draft_version: draft } = item;
  const current = draft.details || {};
  const before = summarizeDraft(item).details;
  const passed = [...GAME_FIELDS, ...VERSION_FIELDS].filter((key) => args[key] !== undefined);
  const skipped = only_empty ? passed.filter((key) => filled(before[key])) : [];
  for (const key of skipped) delete args[key];
  const changing = passed.filter((key) => !skipped.includes(key));
  const replaced = changing.filter((key) => filled(before[key]) && !same(before[key], args[key]));
  const [gamePart, versionPart] = [GAME_FIELDS, VERSION_FIELDS].map((fields) => changing.filter((key) => fields.includes(key)));
  const report = (summary) => ({ ...briefDraft(summary), ...(replaced.length && { replaced }), ...(skipped.length && { skipped, hint: "skipped уже заполнены: чтобы заменить, передай их без only_empty." }) });
  if (!changing.length) return report(await draftSummary(item.id));
  const [primary, secondary, engine] = await Promise.all([
    args.primary_genre ? findByName("genres", args.primary_genre) : null,
    args.secondary_genre ? findByName("genres", args.secondary_genre) : null,
    args.primary_engine ? findByName("engines", args.primary_engine) : null,
  ]);
  const engineSlug = (engine || current.primary_engine)?.slug;
  const customEngine = engineSlug === "other" ? (args.custom_engine_name ?? current.custom_engine_name)?.trim() : null;
  if (engineSlug === "other" && !customEngine) throw new Error("Для движка Other нужно custom_engine_name.");
  if (gamePart.length) await client.put(`${GAMES}/${item.id}/details`, {
    description: args.description ?? current.description ?? "",
    primary_genre_id: primary?.id ?? current.primary_genre_id ?? null,
    secondary_genre_id: args.secondary_genre === null ? null : secondary?.id ?? current.secondary_genre_id ?? null,
    primary_engine_id: engine?.id ?? current.primary_engine_id ?? null,
    custom_engine_name: customEngine,
    accessibility_features: args.accessibility_features ?? current.accessibility_features ?? [],
    lock_version: item.lock_version,
  });
  if (versionPart.length) await client.put(`${versionPath(item)}/details`, {
    version: args.version ?? draft.version,
    changelog: args.changelog ?? draft.changelog ?? "",
    lock_version: draft.lock_version,
    preroll_ads_description: args.preroll_ads ?? draft.preroll_ads_description ?? "",
    rewarded_ads_description: args.rewarded_ads ?? draft.rewarded_ads_description ?? "",
    interstitial_ads_description: args.interstitial_ads ?? draft.interstitial_ads_description ?? "",
    music_credits: args.music_credits ?? draft.music_credits ?? "",
    music_absent: args.music_confirmed ?? !!draft.music_absent,
  }).catch((error) => {
    // Поля сохраняются двумя запросами: после сбоя второго агент должен знать, что первая половина уже в черновике
    if (gamePart.length) error.message = `${String(error.message).split("\n")[0]} Уже сохранено: ${gamePart.join(", ")}. Не сохранено: ${versionPart.join(", ")}.`;
    throw error;
  });
  return report(await draftSummary(item.id));
});

tool("upload_covers", "Загрузить обложки", "Загружает набор обложек. Для нового набора нужны все три файла точных пропорций (PNG или JPEG).", {
  game,
  cover_5_7: filePath("Обложка 5:7, от 270×378 (лучше 540×756)").optional(),
  cover_1_1: filePath("Обложка 1:1, от 512×512").optional(),
  cover_16_9: filePath("Обложка 16:9, от 1280×720").optional(),
  replace_set_id: z.number().int().optional().describe("ID набора из get_draft: заменить в нём переданные файлы. Без него создаётся новый набор"),
}, { ...write, idempotentHint: false }, async (args) => {
  const item = await loadEditable(args.game);
  const multipart = {};
  for (const type of Object.keys(COVERS)) {
    const path = args[type.replace("thumbnail", "cover")];
    if (!path) {
      if (!args.replace_set_id) throw new Error(`Нет обложки ${COVERS[type].label}: набор сохраняется только целиком.`);
      continue;
    }
    const buffer = await readFile(path);
    const info = imageInfo(buffer);
    checkCover(type, info);
    multipart[type] = { name: `${type}.${info.extension}`, mimeType: info.mimeType, buffer };
  }
  if (!Object.keys(multipart).length) throw new Error("Не передано ни одной обложки.");
  await client.request(args.replace_set_id ? "PUT" : "POST",
    `${GAMES}/${item.id}/cover-sets${args.replace_set_id ? `/${args.replace_set_id}` : ""}`, { multipart, timeout: 180_000 });
  return briefDraft(await draftSummary(item.id));
});

tool("upload_build", "Загрузить сборку", "Заменяет архив сборки в черновике (ZIP с index.html в корне). Архив сначала проверяется на диске; та же сборка повторно не загружается. Новая сборка сбрасывает «Ручной тест» и требует run_verification.", {
  game, zip: filePath("Путь к ZIP"),
  force: z.boolean().default(false).describe("Загрузить, даже если эта же сборка уже в черновике"),
}, { ...write, destructiveHint: true }, async (args, extra) => {
  if (!/\.zip$/i.test(args.zip)) throw new Error("Нужен файл .zip.");
  if ((await stat(args.zip)).size > 250_000_000) throw new Error("Архив больше 250 МБ.");
  const build = checkBuild(await zipEntries(args.zip));
  if (build.problems.length) throw new Error(`Сборка не загружена. ${build.problems.join(" ")}`);
  const item = await loadEditable(args.game);
  const before = summarizeDraft(item);
  const hash = await sha256(args.zip);
  const about = { ...(build.stats && { build: build.stats }), ...(build.warnings.length && { warnings: build.warnings }) };
  if (!args.force && before.archive?.sha256 === hash)
    return { ...briefDraft(await draftSummary(item.id)), uploaded: false, ...about, note: "Эта сборка уже в черновике (sha256 совпал): загрузка пропущена, пройденный тест не сброшен." };
  const user = await client.get("auth/user");
  const token = extra?._meta?.progressToken;
  const uploadId = await client.uploadChunked(args.zip, "application/x-zip-compressed", (done, total) => {
    if (token !== undefined) extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: done, total, message: `Загружено частей: ${done} из ${total}` } }).catch(() => {});
  });
  await client.post(`${versionPath(item)}/archive`, { upload_id: uploadId, uploaded_by_user_id: user.id ?? null }, { timeout: 300_000 });
  const summary = await draftSummary(item.id);
  if (summary.archive?.name !== basename(args.zip)) throw new Error(`Кабинет показывает другой архив: ${summary.archive?.name}.`);
  return { ...briefDraft(summary), uploaded: true, ...about, next: [
    "Вызови run_verification: проверка SDK относится к прежней сборке.",
    ...(before.manual_test.status === "not_started" ? [] : ["«Ручной тест» прежней сборки не засчитывается: его нужно пройти заново."]),
  ] };
});

tool("set_age_rating", "Заполнить «Возрастной рейтинг»", "Сохраняет анкету. Нужны ответы на все вопросы из get_options.age_questions; пропущенные ответы не подставляются.", {
  game,
  answers: z.record(z.string(), z.union([z.boolean(), z.string()])).describe("Ответы по ключам вопросов"),
}, write, async (args) => {
  const answers = buildAgeAnswers(args.answers);
  const item = await loadEditable(args.game);
  await client.put(`${versionPath(item)}/age-rating`, answers);
  return briefDraft(await draftSummary(item.id));
});

tool("run_verification", "Выполнить «Проверку»", "Запускает проверку совместимости SDK. Рекомендация «файл меньше 15 МБ» по умолчанию только упоминается в skipped.", {
  game,
  skip_checks: z.array(z.string()).default(DEFAULT_SKIPPED_CHECKS).describe("Имена проверок, которые не считать проблемой"),
}, write, async (args) => {
  const item = await loadEditable(args.game);
  let run = await client.post(`${versionPath(item)}/validate`, {}, { timeout: 180_000 });
  for (let attempt = 0; attempt < 60 && run?.status === "running"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    run = await client.get(`${versionPath(item)}/validation-runs/latest`);
  }
  return summarizeRun(run, args.skip_checks);
});

tool("manual_test_open", "Открыть «Ручной тест»", "Открывает раздел «Ручной тест» с настоящей игрой в фоновом браузере, загружает сценарий игры и следит за телефоном: пока идёт тест, экран не гаснет.", {
  game,
  restart: z.boolean().default(false).describe("Сбросить пройденные разделы и начать сначала. Только по просьбе пользователя"),
  scenario: z.string().optional().describe("Имя сценария из папки scenarios, если оно не совпадает с названием игры"),
}, { ...write, destructiveHint: true }, async (args) => {
  const item = await loadEditable(args.game);
  return manualTest.open(item, { restart: args.restart, scenario: loadScenario(item.title, args.scenario) });
});

tool("manual_test_save_scenario", "Сохранить сценарий", "Записывает сценарий игры в папку scenarios этого MCP (локальная, в git не входит): действия, подобранные в plan у manual_test_run, плюс переданные здесь. Следующий тест этой игры возьмёт его сам. В проект игры сценарий не кладут.", {
  game: game.optional().describe("По умолчанию — игра открытого теста"),
  plan: z.record(z.string(), z.unknown()).optional().describe("Разделы, которые добавить или заменить"),
  name: z.string().optional().describe("Имя файла, если оно не должно совпадать с названием игры"),
}, { ...write, destructiveHint: true }, async (args) => {
  const title = args.game ? (await loadGame(args.game)).title : manualTest.game?.title;
  if (!title) throw new Error("Открой тест через manual_test_open или укажи game.");
  let base = {};
  if (manualTest.game?.title === title) base = manualTest.plan;
  else try { base = loadScenario(title, args.name).plan; } catch { /* сценария ещё нет */ }
  const saved = saveScenario(title, { ...base, ...checkScenario(args.plan ?? {}) }, args.name);
  return { ...saved, hint: "Файл локальный: в git не входит. В репозиторий игры его не копируй." };
});

const DRAFT_KEYS = ["id", "status", "status_state", "lock_version", "version", "details", "archive", "age_rating", "latest_validation_run", "manual_test_checklist"];
tool("zabava_selfcheck", "Самопроверка", "Проверяет, что кабинет не изменился: вход, адреса API, поля черновика, а с game — ещё и страницу «Ручного теста» (ничего не нажимает и не меняет).", {
  game: game.optional().describe("Черновик, на котором проверить поля и страницу теста"),
}, read, async (args) => {
  const checked = [], problems = [], notes = [];
  const step = async (name, run) => {
    try { await run(); checked.push(name); } catch (error) { problems.push(`${name}: ${String(error.message).split("\n")[0]}`); }
  };
  const need = (ok, text) => { if (!ok) throw new Error(text); };
  await step("вход", () => client.get("testing/context"));
  await step("список игр", async () => {
    const [first] = await listGames();
    need(!first || ["id", "title", "version_status", "version_status_state"].every((key) => key in first), "у игр в списке другие поля");
  });
  await step("справочники", async () => {
    const [genres, engines] = await Promise.all([dictionary("genres"), dictionary("engines")]);
    need(genres[0]?.name && engines[0]?.name && engines[0]?.slug, "у жанров или движков другие поля");
  });
  if (args.game !== undefined) {
    let item;
    await step("черновик", async () => {
      item = await loadGame(args.game);
      need(item.draft_version, "у игры нет черновика, поля не проверены");
      const lost = DRAFT_KEYS.filter((key) => !(key in item.draft_version));
      need(!lost.length, `в черновике нет полей: ${lost.join(", ")}`);
      await client.get(`${GAMES}/${item.id}/cover-sets`);
    });
    const editable = ["pending", "revision"].includes(item?.draft_version?.status);
    if (item?.draft_version && !editable && !manualTest.isOpen) notes.push(`Страница теста не проверена: игра в статусе ${item.draft_version.status}.`);
    else if (item?.draft_version) await step("страница теста", async () => {
      const mine = !manualTest.isOpen;
      if (!mine && manualTest.game?.id !== item.id) throw new Error(`открыт тест другой игры (${manualTest.game?.title}), закрой его`);
      if (mine) await manualTest.open(item, { watchPhone: false });
      try {
        const page = await manualTest.check();
        notes.push(`Страница теста: ${page.progress ?? "прогресс не найден"}, кнопки: ${page.buttons.join(", ") || "нет"}.`);
        problems.push(...page.problems);
      } finally { if (mine) await manualTest.close(); }
    });
  }
  if (problems.length) store.log("selfcheck", { problems: problems.join(" | ") });
  return { version: VERSION, ok: !problems.length, checked, problems, ...(notes.length && { notes }),
    ...(problems.length && { hint: "Адреса и поля API — в src/server.js и src/draft.js, страница теста — в src/manual-test.js. Подробности ошибок — ~/.zabava-mcp/log.jsonl." }) };
});

tool("manual_test_look", "Посмотреть на тест", "Снимок окна игры (game) или всей страницы (page) и измерения: fps, громкость звука audio.peak (0 — тишина), still = true, если картинка неподвижна.", {
  area: z.enum(["game", "page"]).default("game"),
}, read, async ({ area }) => manualTest.look(area));

const point = z.tuple([z.number(), z.number()]).describe("[x, y] в долях экрана 0..1 или в пикселях последнего снимка game");
tool("manual_test_play", "Играть", "Выполняет действия игрока по порядку и возвращает снимок игры с измерениями. В каждом шаге одно из: tap, drag, keys, wait_ms. hold_ms — сколько удерживать.", {
  steps: z.array(z.object({
    tap: point.optional(), drag: z.object({ from: point, to: point }).optional(), keys: z.array(z.string()).optional(),
    hold_ms: z.number().int().min(0).max(20_000).optional(), wait_ms: z.number().int().min(0).max(30_000).optional(),
  })).min(1).max(40),
}, { ...write, idempotentHint: false }, async ({ steps }) => manualTest.play(steps));

tool("manual_test_run", "Пройти разделы", "Проходит разделы подряд, на измеримые вопросы отвечает сам. При needs_answer посмотри снимки и вызови снова с answers по ключам из questions.", {
  answers: z.record(z.string(), z.object({ button: z.enum(["Yes", "No"]), evidence: z.string(), device: z.string().optional() })).optional().describe("evidence — кратко, что видно или измерено. Ключи portrait, landscape, phone отвечают на всю группу сразу"),
  plan: z.record(z.string(), z.unknown()).optional().describe("Замена частей сценария игры, формат в README"),
  until: z.number().int().min(1).max(8).optional().describe("Остановиться после раздела"),
}, { ...write, idempotentHint: false }, async (args) => manualTest.run({ ...args, plan: args.plan && checkScenario(args.plan) }));

tool("phone_wait", "Дождаться телефона", "Проверяет телефон и ждёт, пока его подключат по USB и разблокируют. minutes: 0 — только проверить.", {
  minutes: z.number().min(0).max(5).default(5),
}, write, async ({ minutes }) => {
  if (minutes === 0) return manualTest.phone.status();
  return manualTest.phone.wait(minutes);
});

tool("manual_test_answer", "Ответить в опроснике", "Нажимает кнопку опросника: начать раздел, продолжить, запустить проверку, Yes/No. Для Yes/No обязательно evidence — что именно видно или измерено в игре.", {
  button: z.string().min(1).describe("Точная надпись из buttons"),
  evidence: z.string().optional(),
  device: z.string().optional().describe("Только раздел Mobile: модель настоящего телефона, на котором проверена игра"),
  wait_ms: z.number().int().min(0).max(60_000).optional().describe("Подождать после нажатия, например загрузку игры"),
}, { ...write, idempotentHint: false }, async (args) => manualTest.answer(args));

tool("manual_test_close", "Закрыть тест", "Закрывает тест, возвращает настройки телефона и краткий итог.", {
  full: z.boolean().optional().describe("Все ответы с обоснованиями"),
}, write, async (args) => manualTest.close(args));

// Сбой в фоновом слежении не должен закрывать сервер вместе с открытым тестом
process.on("unhandledRejection", (error) => {
  store.log("unhandled", { error: String(error?.message ?? error) });
  console.error(String(error?.message ?? error).split("\n")[0]);
});
const shutdown = () => Promise.allSettled([manualTest.phone.stop(), client.close()]).finally(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
await server.connect(new StdioServerTransport());
