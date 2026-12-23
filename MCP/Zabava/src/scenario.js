// Сценарий игры: действия для разделов и постоянные ответы. Лежит в файле, чтобы агент не передавал его в каждом вызове.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { z } from "zod";

// Сценарии лежат рядом с MCP (папка в .gitignore), а не в проектах игр: репозиторий игры может уйти на проверку издателю
export const FOLDER = process.env.ZABAVA_SCENARIOS || fileURLToPath(new URL("../scenarios", import.meta.url));
const share = z.number().min(0).max(1);
const point = z.tuple([share, share]);
const steps = z.array(z.object({
  tap: point.optional(),
  drag: z.object({ from: point, to: point }).strict().optional(),
  keys: z.array(z.string()).optional(),
  hold_ms: z.number().int().min(0).max(20_000).optional(),
  wait_ms: z.number().int().min(0).max(30_000).optional(),
  shot: z.string().optional(),
  ad: z.enum(["grant", "refuse"]).optional(),
}).strict()).max(60);
const ACTIONS = ["portrait", "landscape", "settings", "mute", "unmute", "move", "progress", "progress_check", "gameplay", "ui", "phone_portrait", "phone_landscape"];
/** Постоянные свойства игры. Всё, что может сломаться в новой сборке, сюда не входит. */
const FACTS = ["audio_settings", "has_progress", "mouse_only", "definitive_end", "completion_clear", "exit_button"];
const fact = z.object({ button: z.enum(["Yes", "No"]), evidence: z.string().min(15) }).strict();
const optional = (names, schema) => Object.fromEntries(names.map((name) => [name, schema.optional()]));

const Scenario = z.object({
  ...optional(ACTIONS, steps),
  save_patch: z.record(z.string(), z.unknown()).optional(),
  facts: z.object(optional(FACTS, fact)).strict().optional(),
}).strict();

export function checkScenario(value) {
  const { success, data, error } = Scenario.safeParse(value);
  if (success) return data;
  throw new Error(`Ошибка в сценарии: ${error.issues.slice(0, 3).map((issue) => `${issue.path.join(".")} — ${issue.message}`).join("; ")}`);
}

const slugOf = (text) => String(text).toLowerCase().replace(/\.json$/, "").replace(/[^a-zа-я0-9]+/g, "-").replace(/^-|-$/g, "");

/** Сценарий по имени или по названию игры: «Steal ASMR» → steal-asmr.json. */
export function loadScenario(title, name, folder = FOLDER) {
  const slug = slugOf(name ?? title);
  const file = join(folder, `${slug}.json`);
  if (existsSync(file)) return { name: slug, plan: checkScenario(JSON.parse(readFileSync(file, "utf8"))) };
  if (name) throw new Error(`Нет сценария «${name}». Есть: ${existsSync(folder) ? readdirSync(folder).join(", ") : "ничего"}.`);
  return { name: null, plan: {} };
}

/** Записывает сценарий под названием игры: одна строка на раздел, чтобы правки читались в git. */
export function saveScenario(title, plan, name, folder = FOLDER) {
  const slug = slugOf(name ?? title);
  if (!slug) throw new Error("Сценарию нужно имя: название игры или name.");
  const checked = checkScenario(plan);
  const parts = Object.entries(checked).filter(([, value]) => value !== undefined);
  if (!parts.length) throw new Error("Сценарий пустой: сначала передай действия в plan у manual_test_run.");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${slug}.json`);
  const replaced = existsSync(file);
  writeFileSync(file, `{\n${parts.map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n}\n`);
  return { name: slug, file, replaced, sections: parts.map(([key]) => key) };
}
