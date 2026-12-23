import { ZabavaClient } from "./client.js";
const child = await new ZabavaClient().openLogin();
console.log("Войди в кабинет в открывшемся окне Chrome и закрой его.");
child.once("exit", () => console.log("Окно закрыто, вход сохранён в профиле MCP."));
