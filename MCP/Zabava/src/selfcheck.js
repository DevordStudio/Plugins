// Самопроверка: узнаёт ли MCP кабинет. Ничего не меняет.
import { summarizeDraft } from "./draft.js";

const GAMES = "testing/games";
const DRAFT_KEYS = ["id", "status", "status_state", "lock_version", "version", "details", "archive", "age_rating", "latest_validation_run", "manual_test_checklist"];

/** problems — кабинет изменился или недоступен; notes — всё, что проверить не удалось по другим причинам. */
export async function selfcheck({ client, manualTest, listGames, dictionary, loadGame }, ref) {
  const checked = [], problems = [], notes = [];
  const step = async (name, run) => {
    try { if (await run() !== false) checked.push(name); } catch (error) { problems.push(`${name}: ${String(error.message).split("\n")[0]}`); }
  };
  const need = (ok, text) => { if (!ok) throw new Error(text); };
  await step("вход", async () => { await client.get("testing/context"); });
  await step("список игр", async () => {
    const [first] = await listGames();
    need(!first || ["id", "title", "version_status", "version_status_state"].every((key) => key in first), "у игр в списке другие поля");
  });
  await step("справочники", async () => {
    const [genres, engines] = await Promise.all([dictionary("genres"), dictionary("engines")]);
    need(genres[0]?.name && engines[0]?.name && engines[0]?.slug, "у жанров или движков другие поля");
  });
  if (ref === undefined) return { checked, problems, notes };

  let item, unfilled = [];
  await step("черновик", async () => {
    item = await loadGame(ref);
    need(item.draft_version, "у игры нет черновика, поля не проверены");
    const lost = DRAFT_KEYS.filter((key) => !(key in item.draft_version));
    need(!lost.length, `в черновике нет полей: ${lost.join(", ")}`);
    const covers = await client.get(`${GAMES}/${item.id}/cover-sets`);
    // Пока не заполнены разделы до теста, кабинет его не открывает: это состояние черновика, а не поломка
    unfilled = summarizeDraft(item, Array.isArray(covers) ? covers : covers?.items || []).missing.filter((text) => !text.startsWith("manual_test"));
  });
  const draft = item?.draft_version;
  if (!draft) return { checked, problems, notes };
  if (!manualTest.isOpen && !["pending", "revision"].includes(draft.status)) notes.push(`Страница теста не проверена: игра в статусе ${draft.status}.`);
  else if (!manualTest.isOpen && unfilled.length) notes.push(`Страница теста не проверена: кабинет открывает её, когда остальные разделы готовы. Не хватает: ${unfilled.join("; ")}.`);
  else await step("страница теста", async () => {
    const mine = !manualTest.isOpen;
    if (!mine && manualTest.game?.id !== item.id) {
      notes.push(`Страница теста не проверена: открыт тест другой игры (${manualTest.game?.title}).`);
      return false;
    }
    if (mine) await manualTest.open(item, { watchPhone: false });
    try {
      const page = await manualTest.check();
      notes.push(`Страница теста: ${page.progress ?? "прогресс не найден"}, кнопки: ${page.buttons.join(", ") || "нет"}.`);
      problems.push(...page.problems);
    } finally { if (mine) await manualTest.close(); }
  });
  return { checked, problems, notes };
}
