// Правила черновика без сети: что заполнено, чего не хватает, корректны ли ответы и картинки.

export const ACCESSIBILITY = [
  "basic_input_remapping", "full_input_remapping", "playable_buttons_only", "playable_keyboard_only",
  "playable_mouse_only", "playable_touch_only", "playable_without_button_holds", "playable_without_motion_controls",
  "playable_without_rapid_presses", "playable_without_touch_controls", "stick_inversion", "camera_comfort",
  "clear_text", "color_alternatives", "large_clear_subtitles", "large_text", "chat_speech_text", "mono_sound",
  "multiple_volume_controls", "narrated_menus", "stereo_sound", "surround_sound", "difficulty_levels", "save_anytime",
];

/** parent — вопрос появляется, только если на родительский ответили «да». */
export const AGE_QUESTIONS = [
  { key: "violence", text: "Violence, implied violence, blood, gore, or disturbing injury imagery" },
  { key: "violence_context", parent: "violence", options: ["cartoon_fantasy", "realistic"], text: "Kind of violence" },
  { key: "violence_gore", parent: "violence", text: "Blood or gore" },
  { key: "fear", text: "Pictures, sounds, scenes, or themes likely to be scary, horrifying, or disturbing" },
  { key: "fear_intensity", parent: "fear", options: ["mild", "intense"], text: "How scary" },
  { key: "offensive_language", text: "Potentially offensive language, gestures, insults, or profanity" },
  { key: "offensive_language_severity", parent: "offensive_language", options: ["mild", "strong"], text: "How offensive" },
  { key: "sexual_content", text: "Sexuality, suggestive themes, dating, revealing clothing, nudity, sexual violence" },
  { key: "sexual_content_severity", parent: "sexual_content", options: ["suggestive", "partial_nudity", "graphic"], text: "How explicit" },
  { key: "controlled_substances", text: "References to, depictions of, or use of drugs, alcohol, or tobacco" },
  { key: "controlled_substances_use", parent: "controlled_substances", text: "Use of these substances is shown" },
  { key: "crude_humor", text: "Bodily functions used for humorous purposes" },
  { key: "gambling", text: "Gambling themes, betting, lotteries, or wager-like mechanics" },
  { key: "gambling_real_money", parent: "gambling", text: "Real money gambling" },
  { key: "digital_purchases", text: "Buying or selling digital goods, rewards, or digital assets" },
  { key: "user_generated_interaction", text: "Users exchange content through voice, text, images, or audio" },
  { key: "shares_personal_info", parent: "user_generated_interaction", text: "Users can share personal information" },
  { key: "unrestricted_internet", parent: "user_generated_interaction", text: "Unrestricted internet access" },
  { key: "precise_location_sharing", text: "Shares the user's current precise physical location with other users" },
  { key: "nazi_or_extremist_content", text: "Nazi symbols, similar extremist symbols, or related propaganda" },
  { key: "anti_national_content", text: "Content that could substantially undermine national identity" },
  { key: "terrorism_advocacy", text: "Advocates committing acts of terrorism" },
  { key: "realistic_crime_content", text: "Realistic descriptions of crimes or techniques for criminal offenses" },
];

/** Возвращает полный набор ответов или бросает ошибку со списком проблем: сервер ничего не додумывает. */
export function buildAgeAnswers(answers) {
  const problems = [];
  const known = new Set(AGE_QUESTIONS.map((question) => question.key));
  for (const key of Object.keys(answers)) if (!known.has(key)) problems.push(`неизвестный вопрос ${key}`);
  const result = {};
  for (const { key, parent, options } of AGE_QUESTIONS) {
    const value = answers[key];
    const visible = !parent || answers[parent] === true;
    if (!visible) {
      if (value !== undefined && value !== null) problems.push(`${key} задаётся только при ${parent} = true`);
      result[key] = null;
    } else if (options ? !options.includes(value) : typeof value !== "boolean") {
      problems.push(`${key}: нужен ответ ${options ? options.join(" | ") : "true | false"}`);
    } else {
      result[key] = value;
    }
  }
  if (problems.length) throw new Error(`Возрастной рейтинг не сохранён: ${problems.join("; ")}.`);
  return result;
}

export const COVERS = {
  thumbnail_5_7: { ratio: 5 / 7, minWidth: 270, minHeight: 378, label: "5:7" },
  thumbnail_1_1: { ratio: 1, minWidth: 512, minHeight: 512, label: "1:1" },
  thumbnail_16_9: { ratio: 16 / 9, minWidth: 1280, minHeight: 720, label: "16:9" },
};

export function imageInfo(buffer) {
  if (buffer.length > 24 && buffer.readUInt32BE(0) === 0x89504e47)
    return { mimeType: "image/png", extension: "png", width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    for (let i = 2; i + 9 < buffer.length && buffer[i] === 0xff;) {
      const marker = buffer[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { mimeType: "image/jpeg", extension: "jpg", width: buffer.readUInt16BE(i + 7), height: buffer.readUInt16BE(i + 5) };
      i += 2 + buffer.readUInt16BE(i + 2);
    }
  }
  throw new Error("Нужна картинка PNG или JPEG.");
}

export function checkCover(type, info) {
  const rule = COVERS[type];
  if (info.width < rule.minWidth || info.height < rule.minHeight)
    throw new Error(`Обложка ${rule.label}: ${info.width}×${info.height}, нужно не меньше ${rule.minWidth}×${rule.minHeight}.`);
  if (Math.abs(info.width / info.height / rule.ratio - 1) > 0.01)
    throw new Error(`Обложка ${rule.label}: у файла ${info.width}×${info.height} другие пропорции, обрежь его заранее.`);
}

export const written = (text) => typeof text === "string" && !/^[\s—–-]*$/.test(text);
export const DEFAULT_SKIPPED_CHECKS = ["individual_file_size_recommended"];

export function summarizeRun(run, skipped = DEFAULT_SKIPPED_CHECKS) {
  if (!run) return { status: "not_run" };
  const failed = (run.checks || []).filter((check) => !check.passed)
    .map(({ name, severity, message, details }) => ({ name, severity, message, details }));
  return {
    status: run.status,
    summary: run.summary,
    finished_at: run.finished_at,
    problems: failed.filter((check) => !skipped.includes(check.name)),
    skipped: failed.filter((check) => skipped.includes(check.name)).map((check) => check.name),
    ...(run.status === "running" && { hint: "Проверка ещё идёт: вызови run_verification снова или прочитай итог через get_draft." }),
  };
}

const MANUAL_SECTIONS = 8;

/** «Ручной тест» по данным черновика: открывать страницу теста для этого не нужно. */
export function summarizeManualTest(version) {
  const list = version.manual_test_checklist;
  if (!list) return { status: "not_started", passed: `0/${MANUAL_SECTIONS}` };
  const sections = Object.fromEntries(Object.entries(list.sections ?? {}).map(([name, section]) => [name, section?.status ?? "unknown"]));
  const total = Math.max(MANUAL_SECTIONS, Object.keys(sections).length);
  const passed = Object.values(sections).filter((status) => status === "passed").length;
  const testedArchive = list.archiveId ?? version.manual_test_archive_id ?? null;
  const otherBuild = !!testedArchive && !!version.archive && testedArchive !== version.archive.id;
  const status = otherBuild ? "other_build" : passed === total && list.completedAt ? "passed" : "in_progress";
  return {
    status, passed: `${passed}/${total}`,
    ...(status === "passed" ? { completed_at: new Date(list.completedAt).toISOString() } : { sections }),
  };
}

const MANUAL_MISSING = {
  not_started: "manual_test: не пройден",
  in_progress: "manual_test: пройден не полностью",
  other_build: "manual_test: пройден на другой сборке, для текущей нужен заново",
};

/** Замечания модерации: то, ради чего черновик вернули или придержали. */
export function summarizeModeration(game, version) {
  const cut = (text) => String(text).length > 1500 ? `${String(text).slice(0, 1500)}…` : String(text);
  const note = (log) => log?.comment ? { at: log.created_at, from: log.from_status, to: log.to_status, by: log.actor_type, comment: cut(log.comment) } : null;
  const found = {
    rejection_comment: version.rejection_comment ? cut(version.rejection_comment) : null,
    last_rejection: note(game.latest_rejection_log),
    premoderation_hold: note(game.latest_premoderation_hold_log),
    cover_decision: version.cover_decision ?? null,
    age_rating_review: version.age_rating?.rejected_reason || version.age_rating?.review_reason || null,
  };
  const filled = Object.entries(found).filter(([, value]) => value);
  return filled.length ? Object.fromEntries(filled) : null;
}

/** Только то, что нужно для решения «что осталось сделать»: без текстов полей. */
export function shortDraft({ game_id, title, status, archive, verification, manual_test, moderation, missing, ready }) {
  return { game_id, title, status, archive: archive?.name ?? null, verification: verification.status, manual_test, ...(moderation && { moderation }), missing, ready };
}

/** Короткий вид черновика и список того, чего не хватает до отправки на модерацию. */
export function summarizeDraft(game, coverSets = []) {
  const version = game.draft_version;
  if (!version) throw new Error(`У игры «${game.title}» нет черновика (статус ${game.version_status}).`);
  const details = version.details || {};
  const archive = version.archive;
  const run = summarizeRun(version.latest_validation_run);
  const missing = [];
  const need = (ok, text) => { if (!ok) missing.push(text); };
  need(coverSets.length || version.media_files?.length, "details: обложки 5:7, 1:1 и 16:9");
  need(written(details.description), "details: description");
  need(details.primary_genre_id, "details: primary_genre");
  need(details.primary_engine_id, "details: primary_engine");
  need(written(version.changelog), "details: changelog");
  need(written(version.rewarded_ads_description), "details: rewarded_ads");
  need(written(version.interstitial_ads_description), "details: interstitial_ads");
  need(version.music_absent || written(version.music_credits), "details: подтверждение по музыке");
  need(archive, "details: архив сборки");
  need(!archive || archive.validation_status === "passed", "details: архив не прошёл первичную проверку");
  need(version.age_rating_completed_at && version.age_rating, "age_rating: анкета");
  need(version.verification_completed_at && run.status === "passed", "verification: проверка совместимости SDK");
  for (const problem of run.problems || []) missing.push(`verification: ${problem.name}`);
  const manual = summarizeManualTest(version);
  if (MANUAL_MISSING[manual.status]) missing.push(MANUAL_MISSING[manual.status]);
  const moderation = summarizeModeration(game, version);
  return {
    game_id: game.id,
    title: game.title,
    status: `${game.version_status}/${version.status_state}`,
    url: `https://developers.zabava.games/testing/games/${game.id}`,
    details: {
      description: details.description || "",
      primary_genre: details.primary_genre?.name ?? null,
      secondary_genre: details.secondary_genre?.name ?? null,
      primary_engine: details.primary_engine?.name ?? null,
      custom_engine_name: details.custom_engine_name ?? null,
      version: version.version,
      changelog: version.changelog || "",
      accessibility_features: details.accessibility_features || [],
      preroll_ads: version.preroll_ads_description || "",
      rewarded_ads: version.rewarded_ads_description || "",
      interstitial_ads: version.interstitial_ads_description || "",
      music_credits: version.music_credits || "",
      music_confirmed: !!version.music_absent,
    },
    cover_sets: coverSets.map((set) => ({ id: set.id, created_at: set.created_at })),
    archive: archive && {
      id: archive.id, name: archive.original_name, size: Number(archive.file_size), sha256: archive.checksum,
      validation: archive.validation_status, uploaded_at: archive.created_at,
    },
    age_rating: version.age_rating && {
      rating: version.age_rating.rating_value,
      answered_yes: AGE_QUESTIONS.filter(({ key }) => version.age_rating[key] === true).map(({ key }) => key),
      requires_manual_review: version.age_rating.requires_manual_review,
    },
    verification: run,
    manual_test: manual,
    ...(moderation && { moderation }),
    // Заполняется при создании игры в кабинете, через MCP не меняется
    gameplay_description: version.gameplay_description || "",
    missing,
    ready: missing.length === 0,
  };
}
