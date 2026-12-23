// Подставной кабинет: настоящий HTTP, но на своём компьютере. Наружу тесты не ходят.
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.GAMEDISTRIBUTION_HOME = mkdtempSync(join(tmpdir(), "gd-mcp-"));
export const HOME = process.env.GAMEDISTRIBUTION_HOME;
export const MD5 = "0123456789abcdef0123456789abcdef";
export const state = { access: "A1", refreshes: 0, requests: [], ignore: [], game: null };

export function reset() {
  Object.assign(state, { requests: [], ignore: [], game: {
    id: 7, md5: MD5, title: "Old", description: "d".repeat(130), instructions: "i".repeat(20), reviewStatus: 0, rewardedAds: true, secretField: "keep",
    categories: [{ id: 1, title: "Casual" }], tags: [], languages: [{ id: 30, title: "English" }], ageGroup: [], gender: [], gameAssets: [], mobile: 0, mobileMode: null,
  } });
}

const tables = {
  categories: { data: [{ id: 1, title: "Casual" }, { id: 2, title: "Shooter" }] }, tags: { data: [{ id: 5, title: "sniper" }, { id: 6, title: "" }] },
  languages: [{ id: 30, title: "English" }, { id: 31, title: "Russian" }],
};
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const path = req.url.slice(1).split("?")[0];
  const send = (data, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  state.requests.push({ method: req.method, path, body, headers: req.headers });
  if (path === "token") {
    const form = new URLSearchParams(body.toString());
    if (form.get("refresh_token") === "dead") return send({}, 400);
    state.refreshes++;
    state.access = `A${state.refreshes + 1}`;
    return send({ access_token: state.access, expires_in: 3600, refresh_token: "R", refresh_expires_in: 7200 });
  }
  if (req.headers.authorization !== `Bearer ${state.access}`) return send({}, 401);
  if (path in tables) return send({ success: true, result: tables[path] });
  if (path === "users/userinfo") return send({ success: true, result: { id: 9 } });
  if (path === "users/9/games") return send({ success: true, result: { data: [state.game] } });
  if (path === "games/7" && req.method === "PUT") {
    const next = JSON.parse(body);
    for (const key of state.ignore) delete next[key];
    Object.assign(state.game, next);
    return send({ success: true, result: {} });
  }
  if (path === "games/7") return send({ success: true, result: state.game });
  if (path === `assets/storage/${MD5}`) {
    const text = body.toString("latin1");
    const width = text.match(/name="width"\r\n\r\n(\d+)/)?.[1];
    if (width) state.game.gameAssets.push({ width: +width, height: +text.match(/name="height"\r\n\r\n(\d+)/)[1] });
    else state.game.isUploaded = true;
    return send({ success: true, result: {} });
  }
  send({}, 404);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
const base = `http://127.0.0.1:${server.address().port}/`;
const real = globalThis.fetch;
globalThis.fetch = (url, init) => real(String(url).startsWith("http://localhost:3000") ? url
  : base + String(url).replace(/^https:\/\/[^/]+\/(api\/v1\.0|auth\/realms\/azerion\/protocol\/openid-connect)\//, ""), init);
