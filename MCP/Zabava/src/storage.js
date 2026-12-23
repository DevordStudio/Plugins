// Файлы MCP на диске: отчёты тестов по играм с пределом размера на игру и журнал ошибок. Всё лежит вне репозиториев игр.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./client.js";

const DEFAULT_MB = 50;
const LOG_BYTES = 2_000_000;

/** Предел на одну игру: переменная ZABAVA_STORAGE_MB, иначе storage_mb в config.json, иначе 50 МБ. */
export function storageLimit(root = DATA) {
  let fromFile;
  try { fromFile = JSON.parse(readFileSync(join(root, "config.json"), "utf8")).storage_mb; } catch { /* файла нет */ }
  const mb = [process.env.ZABAVA_STORAGE_MB, fromFile].map(Number).find((value) => value > 0) ?? DEFAULT_MB;
  return mb * 1024 * 1024;
}

/** Удаляет самые старые файлы папки, пока она больше предела. keep — файлы, которые ещё пишутся. */
export function prune(folder, limit, keep = []) {
  const files = readdirSync(folder, { withFileTypes: true, recursive: true }).filter((item) => item.isFile()).map((item) => {
    const path = join(item.parentPath, item.name);
    const { size, mtimeMs } = statSync(path);
    return { path, size, time: mtimeMs };
  }).sort((a, b) => a.time - b.time || a.path.localeCompare(b.path));
  let bytes = files.reduce((sum, file) => sum + file.size, 0);
  let removed = 0;
  for (const file of files) {
    if (bytes <= limit) break;
    if (keep.includes(file.path)) continue;
    rmSync(file.path, { force: true });
    bytes -= file.size;
    removed++;
  }
  return { bytes, removed };
}

/** В журнал не попадают cookie и токены: Playwright дописывает их к ошибкам, а в адресах превью токен стоит прямо в пути. */
export function safeText(text) {
  return String(text ?? "").split("\n")
    .filter((line) => !/cookie|authorization|xsrf|token|bearer/i.test(line))
    .map((line) => line.replace(/https?:\/\/[^\s"')]+/g, (url) => { try { const { origin, pathname } = new URL(url); return `${origin}/…/${pathname.split("/").pop()}`; } catch { return "(адрес)"; } }))
    .join("\n").slice(0, 4000);
}

export class Store {
  constructor({ root = DATA, limit } = {}) {
    this.root = root;
    this.limit = limit;
  }

  folder(gameId) { return join(this.root, "games", String(gameId)); }

  /** Записывает файл игры и освобождает место, если папка игры стала больше предела. */
  write(gameId, name, data, keep = []) {
    const folder = this.folder(gameId);
    mkdirSync(folder, { recursive: true });
    const path = join(folder, name);
    writeFileSync(path, data);
    prune(folder, this.limit ?? storageLimit(this.root), [path, ...keep]);
    return path;
  }

  /** Последний отчёт теста этой сборки: следующий тест дописывает его, а не заводит новый. */
  lastReport(gameId, sha256) {
    const folder = this.folder(gameId);
    if (!sha256 || !existsSync(folder)) return null;
    for (const file of readdirSync(folder).filter((name) => name.endsWith(".json")).sort().reverse()) {
      try {
        const data = JSON.parse(readFileSync(join(folder, file), "utf8"));
        if (data.build?.sha256 === sha256 && Array.isArray(data.answers) && Array.isArray(data.sheets)) return { name: file.replace(/\.json$/, ""), file: join(folder, file), data };
      } catch { /* повреждённый отчёт не мешает начать новый */ }
    }
    return null;
  }

  /** Строка журнала. Сбой записи не должен ломать работу инструмента. */
  log(event, data = {}) {
    try {
      mkdirSync(this.root, { recursive: true });
      const file = join(this.root, "log.jsonl");
      if (existsSync(file) && statSync(file).size > LOG_BYTES) renameSync(file, join(this.root, "log.old.jsonl"));
      const clean = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, typeof value === "string" ? safeText(value) : value]));
      appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), event, ...clean })}\n`);
    } catch { /* журнал необязателен */ }
  }
}
