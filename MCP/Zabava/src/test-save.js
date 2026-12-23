// Готовое тестовое сохранение: настоящий сейв игры из этого же теста плюс правки. Живёт в памяти браузера, на сервер не уходит.

/** Правки поверх данных. Элементы массива — по номеру: {"Sectors": {"4": {"ItemID": 1}}}. Строка с JSON внутри правится как объект. */
export function applyPatch(value, patch) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch;
  if (typeof value === "string") {
    let inner;
    try { inner = JSON.parse(value); } catch { throw new Error("Правка сохранения попала в строку, где нет JSON."); }
    return JSON.stringify(applyPatch(inner, patch));
  }
  const result = Array.isArray(value) ? [...value] : { ...value };
  for (const [key, part] of Object.entries(patch)) {
    if (Array.isArray(result) && !/^\d+$/.test(key)) throw new Error(`Ключ «${key}»: в массиве нужен номер элемента.`);
    result[key] = applyPatch(result[key], part);
  }
  return result;
}

/** Сейв — JSON целиком или построчный, как у YG2 для YouTube («YG2YT:1», сейв, статистика): тогда правится первая строка с JSON. */
export function patchSave(save, patch) {
  const lines = save.split("\n");
  const index = lines.findIndex((line) => line.trimStart().startsWith("{"));
  if (index < 0) throw new Error("Сохранение игры не похоже на JSON, правки невозможны.");
  let whole;
  try { whole = JSON.parse(lines.slice(index).join("\n")); } catch { /* построчный */ }
  const patched = JSON.stringify(applyPatch(whole ?? JSON.parse(lines[index]), patch));
  return [...lines.slice(0, index), patched, ...(whole ? [] : lines.slice(index + 1))].join("\n");
}
