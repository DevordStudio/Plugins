// Проверка файлов до отправки: размер JPEG и содержимое ZIP.
import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

export function jpegSize(content) {
  if (content[0] !== 0xff || content[1] !== 0xd8) throw new Error("нужен JPEG, другие форматы GameDistribution не принимает");
  for (let i = 2; i + 9 < content.length && content[i] === 0xff;) {
    const marker = content[i + 1];
    if (marker === 0xff) { i++; continue; } // байт-заполнитель
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return `${content.readUInt16BE(i + 7)}x${content.readUInt16BE(i + 5)}`;
    i += 2 + content.readUInt16BE(i + 2);
  }
  throw new Error("не удалось прочитать размер JPEG");
}

/** Читает только оглавление ZIP и index.html, а не весь архив. */
export async function inspectZip(path) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const read = async (position, length) => {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, position);
      if (bytesRead < length) throw new Error("Архив повреждён или обрезан");
      return buffer;
    };
    const tail = await read(Math.max(0, size - 65_557), Math.min(size, 65_557));
    const end = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
    if (end < 0 || end + 22 > tail.length) throw new Error("Это не ZIP или архив обрезан");
    const [length, offset] = [tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
    if (offset === 0xffffffff) throw new Error("Формат ZIP64 не поддерживается: пересобери архив обычным ZIP");
    const directory = await read(offset, length);
    const names = [];
    let index = null;
    for (let i = 0; i + 46 <= directory.length;) {
      if (directory.readUInt32LE(i) !== 0x02014b50) throw new Error("Архив повреждён: не читается оглавление");
      const nameLength = directory.readUInt16LE(i + 28);
      const name = directory.toString("utf8", i + 46, i + 46 + nameLength);
      names.push(name);
      if (name === "index.html") index = { method: directory.readUInt16LE(i + 10), packed: directory.readUInt32LE(i + 20), header: directory.readUInt32LE(i + 42) };
      i += 46 + nameLength + directory.readUInt16LE(i + 30) + directory.readUInt16LE(i + 32);
    }
    if (names.some((name) => name.includes("\\"))) throw new Error("В архиве пути с обратной чертой: пересобери его с прямыми");
    if (!index) throw new Error("В корне архива нет index.html");
    const header = await read(index.header, 30);
    const data = await read(index.header + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), index.packed);
    if (index.method !== 0 && index.method !== 8) throw new Error("index.html сжат неизвестным способом: пересобери архив обычным ZIP");
    return { size, html: (index.method === 8 ? inflateRawSync(data) : data).toString("utf8") };
  } finally { await file.close(); }
}
