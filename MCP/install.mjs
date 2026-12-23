// Ставит MCP студии: зависимости, проверка запуска, запись в настройки Claude Code.
// node install.mjs <папка MCP> [--check] — с --check только проверяет, ничего не меняя.
import { execSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const HERE = import.meta.dirname;
const fail = (text) => { console.error(`ОШИБКА: ${text}`); process.exit(1); };

const known = readdirSync(HERE, { withFileTypes: true }).filter((item) => item.isDirectory() && existsSync(join(HERE, item.name, "package.json"))).map((item) => item.name);
const checkOnly = process.argv.includes("--check");
const asked = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const folder = known.find((name) => name.toLowerCase() === asked?.toLowerCase());
if (!folder) fail(`укажи MCP: node install.mjs <${known.join(" | ")}>`);

const root = join(HERE, folder);
const { main, version, engines } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const need = Number(engines?.node?.match(/\d+/)?.[0] ?? 0);
if (Number(process.versions.node.split(".")[0]) < need) fail(`нужен Node.js ${need} или новее, сейчас ${process.versions.node}.`);

const name = folder.toLowerCase();
const entry = { type: "stdio", command: "node", args: [join(root, main)] };

/** Запускает сервер так же, как Claude Code, и считает его инструменты. */
function probe() {
  return new Promise((resolve, reject) => {
    const child = spawn(entry.command, entry.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let output = "", errors = "";
    const timer = setTimeout(() => done(new Error("сервер не ответил за 30 секунд")), 30_000);
    const done = (error, tools) => { clearTimeout(timer); child.kill(); error ? reject(error) : resolve(tools); };
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    child.stdin.on("error", () => {});
    child.once("error", done);
    child.once("exit", () => done(new Error(errors.trim().split("\n").slice(0, 5).join("\n") || "сервер закрылся сразу после запуска")));
    child.stderr.on("data", (data) => { errors += data; });
    child.stdout.on("data", (data) => {
      output += data;
      const lines = output.split("\n");
      output = lines.pop();
      for (const line of lines.filter((text) => text.trim())) {
        const { id, result, error } = JSON.parse(line);
        if (error) done(new Error(error.message));
        else if (id === 1) { send({ method: "notifications/initialized" }); send({ id: 2, method: "tools/list" }); }
        else if (id === 2) done(null, result.tools.length);
      }
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "install", version: "1" } } });
  });
}

const configPath = join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");
function readConfig() {
  if (!existsSync(configPath)) return {};
  try { return JSON.parse(readFileSync(configPath, "utf8")); } catch { return fail(`не читается ${configPath}, файл не изменён.`); }
}

if (!checkOnly) {
  try { execSync("npm ci --no-audit --no-fund", { cwd: root, stdio: "inherit" }); } catch { fail("npm ci не прошёл, причина выше. Если файл занят, закрой сессии Claude с этим MCP и повтори."); }
}
const tools = await probe().catch((error) => fail(`${folder} не запускается: ${error.message}`));
console.log(`${folder} ${version}: запускается, инструментов ${tools}.`);

const current = readConfig().mcpServers?.[name];
if (isDeepStrictEqual(current, entry)) console.log(`Claude Code: ${name} уже подключён.`);
else if (checkOnly) fail(current ? `Claude Code: ${name} подключён из другого места: ${[current.command, ...current.args ?? []].join(" ")}` : `Claude Code: ${name} не подключён.`);
else {
  const config = readConfig(); // файл пишет и сам Claude Code: читаем прямо перед записью
  config.mcpServers = { ...config.mcpServers, [name]: entry };
  if (existsSync(configPath)) copyFileSync(configPath, `${configPath}.before-${name}`);
  writeFileSync(`${configPath}.tmp`, JSON.stringify(config, null, 2));
  renameSync(`${configPath}.tmp`, configPath);
  console.log(`Claude Code: ${name} подключён (${configPath}). Инструменты появятся в новой сессии.`);
}
