// Проверка ZIP сборки до загрузки: те же очевидные ошибки, что кабинет находит уже после неё.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";

const RECOMMENDED_FILE = 15 * 1024 * 1024;

/** Список файлов архива из его оглавления, без распаковки. null — архив ZIP64, оглавление не читаем. */
export async function zipEntries(path) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const tail = Buffer.alloc(Math.min(size, 65_557));
    await file.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) throw new Error("Файл не похож на ZIP: нет оглавления архива.");
    const [count, length, offset] = [tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
    if (count === 0xffff || offset === 0xffffffff) return null;
    const directory = Buffer.alloc(length);
    await file.read(directory, 0, length, offset);
    const entries = [];
    for (let at = 0; at + 46 <= length && directory.readUInt32LE(at) === 0x02014b50;) {
      const [nameLength, extraLength, commentLength] = [directory.readUInt16LE(at + 28), directory.readUInt16LE(at + 30), directory.readUInt16LE(at + 32)];
      const name = directory.toString("utf8", at + 46, at + 46 + nameLength);
      if (!name.endsWith("/")) entries.push({ name, compressed: directory.readUInt32LE(at + 20), size: directory.readUInt32LE(at + 24) });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally { await file.close(); }
}

/** problems — с этим кабинет сборку не примет; warnings — на что он обратит внимание. */
export function checkBuild(entries) {
  if (entries === null) return { problems: [], warnings: ["Архив в формате ZIP64: содержимое не проверено."], stats: null };
  const problems = [], warnings = [];
  const names = entries.map((entry) => entry.name);
  const mb = (bytes) => `${Math.round(bytes / 104857.6) / 10} МБ`;
  if (!names.length) problems.push("Архив пустой.");
  else if (!names.includes("index.html")) {
    const nested = names.find((name) => /(^|[\\/])index\.html$/i.test(name));
    problems.push(nested ? `index.html лежит в «${nested}», а нужен в корне архива: упакуй содержимое папки сборки, а не саму папку.` : "В архиве нет index.html.");
  }
  const unsafe = names.filter((name) => name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name) || name.split("/").includes(".."));
  if (unsafe.length) problems.push(`Недопустимые пути (обратная косая черта, абсолютный путь или «..»): ${unsafe.slice(0, 3).join(", ")}. Не упаковывай через Compress-Archive из PowerShell 5.`);
  const big = entries.filter((entry) => entry.size > RECOMMENDED_FILE);
  if (big.length) warnings.push(`Файлы больше 15 МБ (рекомендация кабинета): ${big.map((entry) => `${entry.name} — ${mb(entry.size)}`).join(", ")}.`);
  const packed = names.filter((name) => /\.(br|gz|unityweb)$/i.test(name));
  if (packed.length) warnings.push(`Заранее сжатые файлы (кабинет проверяет bundle_precompressed_assets): ${packed.slice(0, 3).join(", ")}.`);
  return { problems, warnings, stats: {
    files: names.length,
    compressed: mb(entries.reduce((sum, entry) => sum + entry.compressed, 0)),
    uncompressed: mb(entries.reduce((sum, entry) => sum + entry.size, 0)),
  } };
}

export function sha256(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (chunk) => hash.update(chunk)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}
