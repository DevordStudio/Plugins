---
name: yg2
description: Unity games via PluginYourGames 2 (YG2) and the studio platforms (AdjustAndApplovin, Prime, YouTubePlayables, Playgama, Jest) - new project, porting to a store/site, CLI builds, store requirements. A map of where each piece of information lives.
version: 2027-01-02 (YG2 2.009 - 2.01, Installer 1.020, AAA 1.30, Prime 1.7.9, YouTubePlayables 1.9.11, Playgama 1.018, Jest 1.0.1; MCP: Zabava 1.6.0, GameDistribution 2.0.0)
---

# YG2: knowledge map

Rule: do not recall - open the link from the table and jump straight to the given section (§). Notion page = `https://www.notion.so/<id>` (studio pages are in Russian).
Versions and package links: always `https://github.com/DevordStudio/Plugins/blob/main/ServerInfoPlatforms.json` (`version`, `download`, `docNotion`).

## 0. Start of every session in a Unity project with YG2
1. Run `powershell -NoProfile -ExecutionPolicy Bypass -File <Plugins repo>\Tools\YG2.ps1 status -Project <path> -Json` (about 2 s, does not start Unity). It returns Unity, core, active platform, whether the editor is open, installed and latest versions.
2. `suggestUpdate` is not empty (the platform in use or the studio modules are outdated) -> **offer the update to the user** in one message: what, from which version to which, what it gives (Notion «История версий платформ» / «История версий модулей», row of the new version). Offer once per session; `otherUpdates` and `yg2Updates` (the YG2 core and modules) - mention in one line, the core only after the platforms.
3. Update only after the user agrees, never silently, and not in the middle of a release: `YG2.ps1 update -DryRun`, then `update`, then `check` (compiles the project). Exit code 4 = the project has its own edits in the platform folder: show `projectEditsLost` / `uncommitted` to the user, move the edits to the platform package, do not use `-Force` on your own.

## 1. New project in 6 steps
1. Unity 2022.3 LTS or 6000.x (YG2 supports 2021.3.18+; PrimeSDK only 2022.3 / 6.0 / 6.3).
2. YG2 from the Asset Store: https://assetstore.unity.com/packages/tools/integration/plugin-your-games-2-0-302343 (updates: https://github.com/JustPlay-Max/unity-PluginYG-2/releases). Start: YG2 doc §«Начало работы».
3. Studio Installer module: `Modules/InstallerYG2.unitypackage` from the Plugins repo -> window `Tools/YG2/Platforms` installs platforms and their packages (Doc button opens Notion).
4. `Tools/YG2/Settings` -> Basic Settings -> Platform; modules are toggled there too (YG2 doc §«Модульная система»).
5. Code: `YG2.*` API only (ads, saves, purchases, language, GameReady); never branch on the site in code except via defines (doc `/platform/` §«Использование дефайнов»).
6. Site: section 4 -> its page -> pre-submission checklist.

## 2. YG2 docs (base `https://max-games.ru/plugin-yg/doc`, Russian)
| Topic | Path | Sections |
|---|---|---|
| Start, build, test, build number | `/` | Начало работы; Модульная система; Работа с кодом (GameReady, GameplayStart/Stop); Сборка (Archiving Build); Тестирование |
| Platforms, defines, current platform | `/platform/` | Какие модули поддерживает платформа; Настройки платформ; Использование дефайнов |
| YG2 platform list | `/platform/platforms-descr/` | - |
| Custom platform | `/platform/create-platform/` | ads, localization, cloud saves |
| Saves | `/storage/` | Интеграция; Redefine Player Prefs; Проверка сохранения |
| Purchases | `/pay/` | Активация покупки; Консумирование (mandatory); Ручная обработка |
| Interstitial | `/inter-ad/` | Вызов рекламы; Настройки модуля |
| Rewarded | `/reward-ad/` | Таймер после вознаграждения |
| Banner / sticky | `/banner/`, `/sticky-adv/` | when sticky is NOT shown |
| Pause and focus | `/pause-game/` | Автоматическая пауза |
| Localization | `/lang/` | Auto Translate Langs; Шрифты |
| Leaderboards | `/lb/` | Настройка для Яндекс Игр; Полный API |
| Metrica | `/metrica/` | Использование на разных платформах |
| WebGL template, logo, background | `/template/` | Фиксирование экрана |
| Other modules | `/auth/` `/envir/` `/flags/` `/review/` `/server-time/` `/fullscreen/` `/clipboard/` `/open-url/` `/game-label/` `/other/` `/create-module/` | - |
| YG2 sites | `/yandexgames/` `/crazy/` `/game-distribution/` `/gamepix/` `/y8/` `/gamemonetize/` `/welwise/` `/appodeal/` `/yandex-mobile-ads/` `/tv/` | Поддерживаемые функции; Тестирование |
| Migration from YG 1.x | `/update/` | - |
| Errors, FAQ | `/faq/` | question headings «❓…» |

## 3. Studio platforms (Notion)
| Platform | For | Install and setup | Agent reference |
|---|---|---|---|
| AdjustAndApplovin | Android: Google Play, RuStore (Yandex mediation for the Prime publisher; CAS) | `42cab690937c81af93bde5ad93c9da53` §2 install, §4 Yandex mediation, §4a CAS, §6 purchases, §7 build, §8 checklist | `42cab690937c81a98237dcc1364a977e` |
| Prime | web via PrimeSDK (many sites, one build) | `42cab690937c810c90fef7124bf469a3` §2 install, §3 configuration and keys, §4 site profiles, §5 purchases, §8 build, §9 checklist | `42cab690937c810b8640f6f1f50e18e4` |
| YouTubePlayables | YouTube Playables | `42bab690937c808c97ffd9a2a7310bef` §2 settings, §5 portrait, §6 requirements, §7 build, §8 checklist | - |
| Playgama | Playgama Bridge | `67eab690937c820ab572817da52a87cf` §1 install, §2 bridge config, §4 UI flags, §7 build, §8 checklist | - |
| Jest | jest.com | `430ab690937c81bf8a58f004206a07eb` §3 no ads, §4 purchase grant, §6 build, §7 checklist | `430ab690937c813f94daf34d22680e98` |
| Installer (module) | platform install, builds without the editor | `438ab690937c819ca610fdb7d2a34ada` §1a YG2.ps1, §2 YG2Build.ps1, §3 batchmode, §6 problems | - |

Sources and packages: https://github.com/DevordStudio/Plugins (`Assets/PluginYourGames/Platforms/<Platform>/README.md` in the project - version history and details). Never edit the YG2 core.

## 4. Sites: where to go
| Site | YG2 platform | Studio page (Notion) | Official requirements |
|---|---|---|---|
| Yandex Games | YandexGames | `6e5ab690937c83e3a03981fb54944c41` §2 build, §3 moderation remarks | https://yandex.ru/dev/games/doc/ru/concepts/requirements |
| CrazyGames | Prime | `3ecab690937c82e0b09281f496f25882` §3a ads, §4 purchases | https://docs.crazygames.com/requirements/intro/ , `/requirements/ads/` |
| GameDistribution | Prime | `434ab690937c8050a8e2d654abd9a00d` §2, §4 | https://github.com/GameDistribution/gd-html5/wiki/SDK-Implementation |
| Xiaomi (AdSense H5) | Prime | `438ab690937c819fa265e5e5da39f3ed` §1 requirements, §2 keys, §4 moderation | http://global.developer.mi.com |
| MSN Play | Prime | `42cab690937c81788754e758126644ac` §2 ads, §3 purchases, §4 Store package, §6 CLI | - |
| Poki, Y8, Lagged, VK/OK etc. | Prime | `42cab690937c814bbf3ee661c616b2d8` (capability table) | https://developers.poki.com/guide/working-with-poki |
| YouTube Playables | YouTubePlayables | `42bab690937c808c97ffd9a2a7310bef` | https://developers.google.com/youtube/gaming/playables/certification/requirements |
| Playgama | Playgama | `67eab690937c820ab572817da52a87cf` | https://wiki.playgama.com/playgama/game-requirements |
| Jest | Jest | `430ab690937c81bf8a58f004206a07eb` | https://docs.jest.com/sdk/unity |
| Google Play | AdjustAndApplovin | `cebab690937c8231b52a011cd987699e` §3 build, §6 check | - |
| RuStore | AdjustAndApplovin | `42bab690937c80359cc4e0085ddabda8` §0 publisher requirements, §3 build | - |
| Android signing | - | `42cab690937c8118b6a3f616e3b9bcea` (before the first build) | - |
SDKs: PrimeSDK https://github.com/Prime-SDK/PrimeSDK (docs https://romanlee17.gitbook.io/primesdk); Playgama Bridge https://wiki.playgama.com/playgama/bridge-sdk/setup.md.

### 4a. Cabinet MCPs (the agent fills a site's draft itself)
Sources and install: `MCP/` in the Plugins repo (`MCP/README.md`); one command `node <Plugins>\MCP\install.mjs <Name>`, then a new session. Read the MCP's own README before the first use.
| MCP | Cabinet | Does | Never does | README |
|---|---|---|---|---|
| Zabava (tools `mcp__zabava__*`) | https://developers.zabava.games - Zabava, a YouTube Playables publisher; former and still used name: MCplay | reads a draft with everything left before submission (`get_draft`: `missing`, manual test state, moderation remarks); uploads the build zip (checked on disk first) and covers; fills Details and Age rating; runs Verification; passes the Manual test, the Mobile section on a real phone over adb; `zabava_selfcheck` when the cabinet changed | submit for moderation, publish | `MCP/Zabava/README.md` |
| GameDistribution (tools `mcp__gamedistribution__*`) | https://developer.gamedistribution.com | reads the card with `missing`; fills texts, genres, tags, languages; uploads covers (JPEG) and the build zip (checks `index.html`, paths and the Game ID first) | activation request, deletion, the "SDK verified" mark | `MCP/GameDistribution/README.md` |
- Not every game goes through these MCPs: the studio publishes on YouTube Playables and GameDistribution through different publishers and sometimes by itself. Ask the user who publishes this game; use an MCP only when the game goes through that cabinet.
- The user signs in himself in the opened browser window; never ask for or type a password or a code.
- An MCP writes nothing into the game repository (it may be sent to a publisher for review): Zabava keeps test scenarios in `MCP/Zabava/scenarios` (local, git-ignored) and reports and logs in `~/.zabava-mcp` (50 MB per game, oldest files removed first), GameDistribution keeps its token and cache in `~/.gamedistribution-mcp`.
- Other people edit the same drafts: read the draft first and fill only what is empty (Zabava `update_details` with `only_empty`, GameDistribution `gd_update_game` with `dry_run`).
- Zabava changes only drafts in `pending` / `revision`. `build_updated` = the remarks were fixed and the game was sent for review again; to edit such a draft (or one in `review`) the user first withdraws it from moderation in the cabinet.
- Zabava Manual test: a section reaches the draft only after "Next section" (`manual_test_run` presses it itself); `not_saved` in a reply = the section was not recorded, compare with `manual_test` in `get_draft` (`brief: true` for a short reply).
- A new build resets the checks: Zabava - Verification and the Manual test; GameDistribution - the SDK and Rewarded check in the cabinet preview.
- Versions and fixes of the MCPs: Notion «Контроль версий -> MCP».

## 5. Hard rules (breaking one = rejection or a broken build)
- One site (group) = its own git branch; never mix builds (no Xiaomi keys on Poki/GamePix, no Google Play AAB on RuStore).
- Interstitial only at logical pauses; `By timer` / `TimerBeforeAds*` off on web (Prime §4, Yandex §3).
- Show purchases only where the site supports them (Prime profile, Playgama flags; none on YouTube; no ads on Jest). A purchase-grant handler that fails must throw.
- Saves only via `YG2.saves` + `YG2.SaveProgress()`; no PlayerPrefs/localStorage on YouTube/Playgama.
- On-screen controls (joystick, action button): show by `TouchControlsYG.Show` (in the YouTubePlayables folder), not `YG2.envir.isMobile` - YouTube requires them always, on PC too.
- GameReady manually when the player gets control (`autoGRA` off).
- Mobile ads: one mediation per project (`YANDEX_ADS_YG2`, `CAS_YG2` or `APPLOVIN_YG2`), the publisher decides which; switch only with `AAA_MediationWindow.Install(define)`. Google Play and RuStore have different ad unit IDs, never reuse one for the other.
- YG2 2.01: the studio platforms of these versions or newer work on cores 2.009 - 2.01 and with old or new modules; before updating the core in a project, update its platforms (Jest 1.0.0 does not compile with Authorization 1.024). `Payments -> AutoConsume` stays on (the default) unless the game handles `YG2.onPurchaseReceived` + `YG2.ConsumePurchaseByToken`; with it off `onPurchaseSuccess` is not called.
- Language at launch comes from the SDK (`YG2.lang`).
- Third-party trackers (Yandex Metrica) only on Yandex; forbidden on Xiaomi/Playgama.
- YouTube: `ytOptimizeMeshData` off if game code reads `mesh.uv2`, `tangents`, `colors` (the build strips them; `check` lists such places). Mouse lock refused by the browser is handled by the platform (`YTGameYG.onPointerLockRefused`).
- Compression and Decompression Fallback per the site page (Yandex: Fallback off; Xiaomi, GD: on; YouTube: compression Disabled).
- Zip: `index.html` at the root, forward slashes; never PowerShell 5 `Compress-Archive`.

## 6. CLI: managing platforms and building
`Tools/YG2.ps1 <command> -Project <path>[,<path>] [-Json]` - one entry point, no windows, JSON answers; exit codes 0 ok, 1 failed, 3 bad arguments, 4 refused to protect changes. Commands marked * need Installer 1.017+ in the project and start Unity (project closed) or use the open editor when it has `com.unity.pipeline`.
| Need | Command |
|---|---|
| Versions, updates, state | `status` |
| Update studio packages | `update [names] [-All] [-DryRun]`; YG2 itself only by name (`update PluginYG2 Storage`). Refused when the platform needs a newer core (`coreProblems` in `status`) |
| SDK packages on a fresh clone * | `install [DEFINE...] [-Platform P]`; list: `packages` (`otherPlatform` = left over from the previous platform), delete: `remove <DEFINE or name>` |
| Change platform * | `switch <platform>`; `apply` re-applies its settings (WebGL template, compression) when `check` reports the template |
| Settings * | `settings list [filter]`, `settings get <path>`, `settings set <path> <value>`; `platform:` prefix = the platform asset; keys are masked |
| Check before a build / a finished build * | `check [buildFolder]` (errors, warnings, info) |
| Platform commands * | `platform help`; Prime `sites`, `setup` (fresh project: PrimeSDK configuration for the selected sites + WebGL template), AdjustAndApplovin `setup` (Player Settings and Gradle for a store build), `version`, `signing`, `selfcheck`, `fix`, YouTubePlayables `profile`, `template`, Playgama `template` |
| Several commands in one Unity start * | `run "settings set Basic.syncInitSDK true" "check"` - much faster than separate calls |
| Build | `build Prime:Xiaomi YouTubePlayables AdjustAndApplovin:google,rustore -OutRoot <dir>`; result and errors in `<dir>\_results.json`; `BUILT, CHECK FAILED` = the build exists but the site will not accept it, fix the listed errors and build again |

Fresh clone to build: `install` -> Prime: `run "platform sites Xiaomi" "platform setup" "check"` -> `build`. Answers never need parsing of the Unity log: `ok`, `error`, `logErrors`, `log`.

In an open editor the same commands: `unity command --project-path <p> script eval --code 'return YG.Insides.YG2CliYG.Run("status");'`.
Do not start builds there with `EditorApplication.delayCall`: an unfocused Unity never runs it. AAA store build: `platform storebuild <google|rustore> [aab|apk]` (AAA 1.30+), result in `Builds/<store>/build_result.txt`.
- Many projects: `Tools/YG2Build.ps1 -Projects <path>[,<path>] -Targets "Prime:Xiaomi,GameDistribution" -OutRoot <dir>` (Notion `438ab690937c819ca610fdb7d2a34ada` §2).
- One build: `Unity -batchmode -quit -projectPath <p> -executeMethod YG.Insides.PlatformBuildYG.BuildFromCommandLine -ygPlatform <P> -ygSites <S> -ygOut <dir>`; exit code 2 = platform/defines changed, run again; 4 = SDK packages are missing, `YG2.ps1 install` (YG2.ps1 and YG2Build.ps1 handle both themselves; same page §3). Result: `Logs/YG2Build.json`.
- The project must be closed in the editor; Unity version from `ProjectSettings/ProjectVersion.txt`; one build at a time.
- Prime before a build: `PrimePreflightYG.Run()` (report `Logs/PrimePreflight.txt`); in CLI set `PrimeBuildDialogsYG.NonInteractive = true`.
- The agent opens the project in the editor itself (not batchmode) - with `YG2.ps1 open -Project <path> -Json`: it starts the editor, answers the startup dialogs without focus, mouse or keyboard and lists them in `clicked`. Editor started another way (`unity open`): run `YG2.ps1 dialogs [seconds]` right after that. Never wait for the user on them:
  - «Enter Safe Mode?» (project has compile errors) - always **Ignore**. The `-ignorecompilererrors` argument does not remove the dialog.
  - "Recovering Scene Backups" (copy backups into Assets/_Recovery?) after a crash or a killed Unity process - the agent clicks **No** itself, never Yes; to avoid it, close the editor with `EditorApplication.Exit(0)` instead of killing Unity, or delete `Temp/__Backupscenes` before opening the project.
  - Another dialog: the answer has `ok: false` and its title in `error`; what to press - Notion `438ab690937c819ca610fdb7d2a34ada` §5.
  - In both cases tell the user which dialog appeared and that the agent entered without Safe Mode / without recovery; list errors the agent cannot fix.
  - Batchmode (`-batchmode`, YG2Build.ps1) shows none of these. If the user opened the project, leave the dialogs to them.
- AdjustAndApplovin: switching mediation in a windowless editor takes two `AAA_MediationWindow.Install` calls: the first removes the old one, the second (after recompilation) installs the new one.

## 7. When something is wrong
1. Platform error -> `Assets/PluginYourGames/Platforms/<P>/README.md` (history) and Notion «Контроль версий -> Правки платформ».
2. YG2 error -> YG2 doc `/faq/`.
3. Site requirement -> its official page (section 4), then the studio page.

## 8. Keeping this skill current
Update on any of: a new YG2, platform or module version (ServerInfoPlatforms.json); a new site; a new or updated studio MCP (section 4a); changed site requirements; a new or moved Notion page; a fix in «Правки платформ» that changes a rule in section 5.
Steps: fix the table row/rule -> bump `version` in the header -> sync the Russian copy (`SKILL.ru.md`) and this file in the Plugins repo (`Skills/yg2/`) and the Notion page «YG2 Skill (EN)». Link only to documentation, never to game projects.
