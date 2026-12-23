// Карточка игры: перевод полей GD в короткий вид и проверки до отправки.
export const AGES = { kids: [0, "Kids (0-12)"], teens: [1, "Teens (13-17)"], young_adults: [2, "YoungAdults (18-25)"], adults: [3, "Adults (26-54)"], seniors: [4, "Seniors (55+)"] };
export const GENDERS = { male: [0, "MALE"], female: [1, "FEMALE"] }; // названия — как в ответах API
export const COMPATIBILITY = { desktop: 0, android: 1, ios: 2, both: 3 };
export const PLAY_MODES = { portrait: 0, landscape: 1, both: 2 };
export const REQUIRED_COVERS = ["512x384", "512x512", "200x120"];
export const COVERS = [...REQUIRED_COVERS, "1280x720", "1280x550"];
export const LISTS = { genres: "categories", tags: "tags", languages: "languages" };
const TEXTS = { description: "description", instructions: "instructions", key_features: "keyFeatures" };
const SIMPLE = { title: "title", ...TEXTS, width: "width", height: "height", no_blood: "noBlood", child_friendly: "kidsFriendly", https: "https" };
const LIMITS = { description: [120, 500], instructions: [10, 500], key_features: [0, 300] };
const DRAFT = 0;

const titles = (items) => (items ?? []).map((item) => item.title);
const keyOf = (map, value) => Object.keys(map).find((key) => map[key] === value) ?? value;
const keysOf = (map, items) => (items ?? []).map((item) => Object.keys(map).find((key) => map[key][0] === item.id) ?? item.title);

export function card(game) {
  return {
    title: game.title,
    description: game.description, instructions: game.instructions, key_features: game.keyFeatures,
    genres: titles(game.categories), tags: titles(game.tags), languages: titles(game.languages),
    ages: keysOf(AGES, game.ageGroup), genders: keysOf(GENDERS, game.gender),
    width: game.width, height: game.height,
    compatibility: keyOf(COMPATIBILITY, game.mobile), play_mode: keyOf(PLAY_MODES, game.mobileMode),
    no_blood: game.noBlood, child_friendly: game.kidsFriendly, https: game.https,
  };
}

export const status = (game) => (game.reviewStatus === DRAFT ? "draft" : `review_status ${game.reviewStatus}`);
export const covers = (game) => (game.gameAssets ?? []).map(({ width, height }) => `${width}x${height}`);

/** Чего не хватает до запроса активации. */
export function missing(game) {
  const now = card(game);
  const have = covers(game);
  return [
    ...["title", "description", "instructions"].filter((key) => !now[key]),
    ...["genres", "languages", "ages", "genders"].filter((key) => !now[key].length),
    ...REQUIRED_COVERS.filter((size) => !have.includes(size)).map((size) => `cover ${size}`),
    ...(game.isUploaded ? [] : ["build"]),
    ...(game.hasApi ? [] : ["sdk_test"]),
  ];
}

/** Короткий вид: списки строкой, тексты — длиной, пока их не попросили. */
export function view(game, texts) {
  const now = card(game);
  for (const [key, value] of Object.entries(now)) {
    if (Array.isArray(value)) now[key] = value.join(", ");
    else if (key in TEXTS && !texts && value) now[key] = `${value.length} символов`;
    else if (value === null) delete now[key];
  }
  return {
    status: status(game), missing: missing(game), sdk_game_id: game.md5, ...now, covers: covers(game).join(", "),
    build: !!game.isUploaded, sdk_tested: !!game.hasApi, rewarded_ads: !!game.rewardedAds, updated: game.updatedAt?.slice(0, 16),
  };
}

export function requireDraft(game, allowed) {
  if (game.reviewStatus !== DRAFT && !allowed)
    throw new Error("Игра уже не черновик: изменение уйдёт на проверку или в опубликованную карточку. Если пользователь согласен — allow_not_draft: true");
}

/** Проверяет переданные поля и возвращает изменения в виде полей GD. resolved — записи справочников для genres, tags, languages. */
export function buildChanges(game, args, resolved) {
  const changes = {};
  for (const [name, key] of Object.entries(SIMPLE)) {
    if (args[name] === undefined) continue;
    const [low, high] = LIMITS[name] ?? [];
    if (high && (args[name].length < low || args[name].length > high)) throw new Error(`${name}: ${args[name].length} символов, нужно ${low}-${high}`);
    if ((name === "width" || name === "height") && (args[name] < 300 || args[name] > 2000)) throw new Error(`${name}: нужно 300-2000`);
    changes[key] = args[name];
  }
  if (args.genres && (args.genres.length < 1 || args.genres.length > 2)) throw new Error("genres: нужно 1 или 2 жанра");
  for (const [name, key] of Object.entries(LISTS)) if (args[name]) changes[key] = resolved[name];
  for (const [name, key, options] of [["ages", "ageGroup", AGES], ["genders", "gender", GENDERS]])
    if (args[name]) changes[key] = [...new Set(args[name])].map((value) => ({ id: options[value][0], title: options[value][1] }));
  if (args.compatibility) changes.mobile = COMPATIBILITY[args.compatibility];
  if (args.play_mode) changes.mobileMode = PLAY_MODES[args.play_mode];
  if (!Object.keys(changes).length) throw new Error("Не передано ни одного поля для изменения");
  const next = { ...game, ...changes };
  if (next.mobile && next.mobileMode == null) throw new Error("Для телефонов нужен play_mode");
  return changes;
}

const comparable = (value) => (Array.isArray(value) ? [...value].map((item) => item.toLowerCase()).sort().join("\n") : value ?? null);

/** Поля, значения которых в двух карточках различаются. Порядок в списках не важен: GD его меняет. */
export function difference(before, after) {
  const [old, now] = [card(before), card(after)];
  return Object.keys(now).filter((key) => comparable(old[key]) !== comparable(now[key]));
}

/** Названия → записи справочника. Незнакомое название — ошибка с похожими вариантами. */
export function pick(kind, items, names) {
  const known = new Map(items.map((item) => [item.title.trim().toLowerCase(), item]));
  const found = new Map();
  for (const name of names) {
    const wanted = name.trim().toLowerCase();
    const item = known.get(wanted);
    if (!item) {
      const near = [...known.values()].map(({ title }) => [distance(wanted, title.trim().toLowerCase()), title])
        .filter(([score, title]) => score <= Math.max(2, wanted.length / 3) || title.toLowerCase().includes(wanted))
        .sort((a, b) => a[0] - b[0]).slice(0, 8).map(([, title]) => title);
      throw Object.assign(new Error(`${kind}: нет «${name}». Похожие: ${near.join(", ") || "нет, смотри gd_dictionary"}`), { unknownName: true });
    }
    found.set(item.id, item);
  }
  return [...found.values()];
}

/** Расстояние Левенштейна. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
