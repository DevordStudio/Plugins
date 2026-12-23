// Общее для окна игры на компьютере и на телефоне: реклама-заглушка и касания.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Выполняется внутри окна игры. У rewarded-заглушки две кнопки: «Grant Reward» и «Close without Reward».
 * grant — выдать награду, refuse — отказаться. У interstitial кнопка одна, выбирать не из чего.
 * Возвращает надпись нажатой кнопки или null, если рекламы нет.
 */
export function closeAd(choice) {
  const buttons = [...document.querySelectorAll("#__mcplayAdBreakOverlay button")];
  if (!buttons.length) return null;
  const refuses = (button) => /without|no reward|close|skip|dismiss|cancel/i.test(button.textContent);
  const button = (choice === "refuse" ? buttons.find(refuses) : buttons.find((item) => !refuses(item))) ?? buttons.at(-1);
  const label = button.textContent.trim();
  button.click();
  return label || "без надписи";
}

/** Рекламу, открытую прошлым шагом, закрывает следующий: с наградой, если это не отдельный шаг { ad }. */
export const onlyAd = ({ ad, tap, drag, keys, wait_ms }) => !!ad && !tap && !drag && !keys && wait_ms === undefined;

/**
 * Касания одного шага. tap вместе с drag — два пальца: первый держит джойстик hold_ms, второй нажимает посередине.
 * send(type, points) отправляет Input.dispatchTouchEvent, at переводит точку шага в пиксели окна.
 */
export async function touchStep(send, { tap, drag, hold_ms }, at) {
  const finger = (id, [x, y]) => ({ id, x: Math.round(x), y: Math.round(y) });
  if (drag) {
    const [from, to] = [at(drag.from), at(drag.to)];
    let first = finger(0, from);
    await send("touchStart", [first]);
    for (let i = 1; i <= 8; i++) await send("touchMove", [first = finger(0, [from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8])]);
    const hold = hold_ms ?? (tap ? 600 : 100);
    if (tap) {
      await sleep(hold / 2);
      await send("touchStart", [first, finger(1, at(tap))]);
      await sleep(120);
      await send("touchMove", [first]); // точки, которой нет в списке, Chrome считает отпущенной
      await sleep(Math.max(0, hold / 2 - 120));
    } else await sleep(hold);
  } else {
    await send("touchStart", [finger(0, at(tap))]);
    await sleep(hold_ms ?? 120);
  }
  await send("touchEnd", []);
}
