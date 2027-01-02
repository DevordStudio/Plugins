---
name: yg2
description: Unity-игры через PluginYourGames 2 (YG2) и платформы студии (AdjustAndApplovin, Prime, YouTubePlayables, Playgama, Jest) - создание проекта, порт на площадку, сборка из CLI, требования площадок. Карта: где лежит какая информация.
version: 2027-01-02 (YG2 2.009 - 2.01, Installer 1.020, AAA 1.30, Prime 1.7.9, YouTubePlayables 1.9.11, Playgama 1.018, Jest 1.0.1; MCP: Zabava 1.6.0, GameDistribution 2.0.0)
---

# YG2: карта знаний

Правило: не вспоминай - открой ссылку из таблицы и иди сразу в указанный раздел (§). Notion-страница = `https://www.notion.so/<id>`.
Версии и ссылки на пакеты - всегда в `https://github.com/DevordStudio/Plugins/blob/main/ServerInfoPlatforms.json` (поля `version`, `download`, `docNotion`).

## 0. Начало каждой сессии в Unity-проекте с YG2
1. Выполнить `powershell -NoProfile -ExecutionPolicy Bypass -File <репозиторий Plugins>\Tools\YG2.ps1 status -Project <путь> -Json` (около 2 с, Unity не запускается). В ответе Unity, ядро, активная платформа, открыт ли редактор, установленные и последние версии.
2. `suggestUpdate` не пуст (устарела используемая платформа или модули студии) -> **предложить пользователю обновление** одним сообщением: что, с какой версии на какую, что это даёт (Notion «История версий платформ» / «История версий модулей», строка новой версии). Предлагать один раз за сессию; `otherUpdates` и `yg2Updates` (ядро и модули YG2) - упомянуть одной строкой, ядро только после платформ.
3. Обновлять только после согласия, не молча и не посреди релиза: `YG2.ps1 update -DryRun`, затем `update`, затем `check` (проект компилируется). Код 4 = в папке платформы есть правки самого проекта: показать пользователю `projectEditsLost` / `uncommitted`, перенести правки в пакет платформы, `-Force` самому не использовать.

## 1. Новый проект за 6 шагов
1. Unity 2022.3 LTS или 6000.x (YG2 поддерживает 2021.3.18+; PrimeSDK - только 2022.3 / 6.0 / 6.3).
2. YG2 из Asset Store: https://assetstore.unity.com/packages/tools/integration/plugin-your-games-2-0-302343 (обновления: https://github.com/JustPlay-Max/unity-PluginYG-2/releases). Старт: YG2 doc §«Начало работы».
3. Модуль Installer студии: `Modules/InstallerYG2.unitypackage` из репозитория Plugins -> окно `Tools/YG2/Platforms` ставит платформы и их пакеты (кнопка Doc ведёт в Notion).
4. `Tools/YG2/Settings` -> Basic Settings -> Platform; модули включаются там же (YG2 doc §«Модульная система»).
5. Код: только API `YG2.*` (реклама, сохранения, покупки, язык, GameReady) - площадку в коде не проверять, кроме дефайнов (doc `/platform/` §«Использование дефайнов»).
6. Площадка: раздел 4 -> её страница -> чек-лист перед отправкой.

## 2. YG2: документация (база `https://max-games.ru/plugin-yg/doc`)
| Тема | Путь | Разделы |
|---|---|---|
| Старт, сборка, тест, номер билда | `/` | Начало работы; Модульная система; Работа с кодом (GameReady, GameplayStart/Stop); Сборка (Archiving Build); Тестирование |
| Платформы, дефайны, текущая платформа | `/platform/` | Какие модули поддерживает платформа; Настройки платформ; Использование дефайнов |
| Список платформ YG2 | `/platform/platforms-descr/` | - |
| Своя платформа | `/platform/create-platform/` | реклама, локализация, облачные сохранения |
| Сохранения | `/storage/` | Интеграция; Redefine Player Prefs; Проверка сохранения |
| Покупки | `/pay/` | Активация покупки; Консумирование (обязательно); Ручная обработка |
| Interstitial | `/inter-ad/` | Вызов рекламы; Настройки модуля |
| Rewarded | `/reward-ad/` | Таймер после вознаграждения |
| Баннер / стики | `/banner/`, `/sticky-adv/` | когда стики НЕ показываются |
| Пауза и фокус | `/pause-game/` | Автоматическая пауза |
| Локализация | `/lang/` | Auto Translate Langs; Шрифты |
| Лидерборды | `/lb/` | Настройка для Яндекс Игр; Полный API |
| Метрика | `/metrica/` | Использование на разных платформах |
| WebGL-шаблон, лого, фон | `/template/` | Фиксирование экрана |
| Прочие модули | `/auth/` `/envir/` `/flags/` `/review/` `/server-time/` `/fullscreen/` `/clipboard/` `/open-url/` `/game-label/` `/other/` `/create-module/` | - |
| Площадки YG2 | `/yandexgames/` `/crazy/` `/game-distribution/` `/gamepix/` `/y8/` `/gamemonetize/` `/welwise/` `/appodeal/` `/yandex-mobile-ads/` `/tv/` | Поддерживаемые функции; Тестирование |
| Миграция с YG 1.x | `/update/` | - |
| Ошибки, FAQ | `/faq/` | вопросы-заголовки «❓…» |

## 3. Платформы студии (Notion)
| Платформа | Для | Установка и настройка | Справка агенту |
|---|---|---|---|
| AdjustAndApplovin | Android: Google Play, RuStore (медиация Яндекса - для издателя Prime; CAS) | `42cab690937c81af93bde5ad93c9da53` §2 установка, §4 медиация Яндекса, §4a CAS, §6 покупки, §7 сборка, §8 чек-лист | `42cab690937c81a98237dcc1364a977e` |
| Prime | веб через PrimeSDK (много площадок одним билдом) | `42cab690937c810c90fef7124bf469a3` §2 установка, §3 конфигурация и ключи, §4 профили площадок, §5 покупки, §8 сборка, §9 чек-лист | `42cab690937c810b8640f6f1f50e18e4` |
| YouTubePlayables | YouTube Playables | `42bab690937c808c97ffd9a2a7310bef` §2 настройки, §5 портрет, §6 требования, §7 сборка, §8 чек-лист | - |
| Playgama | Playgama Bridge | `67eab690937c820ab572817da52a87cf` §1 установка, §2 bridge config, §4 флаги UI, §7 сборка, §8 чек-лист | - |
| Jest | jest.com | `430ab690937c81bf8a58f004206a07eb` §3 без рекламы, §4 выдача покупок, §6 сборка, §7 чек-лист | `430ab690937c813f94daf34d22680e98` |
| Installer (модуль) | установка платформ, сборка без редактора | `438ab690937c819ca610fdb7d2a34ada` §1a YG2.ps1, §2 YG2Build.ps1, §3 batchmode, §6 проблемы | - |

Исходники и пакеты: https://github.com/DevordStudio/Plugins (`Assets/PluginYourGames/Platforms/<Платформа>/README.md` в проекте - история версий и детали). Ядро YG2 не правится.

## 4. Площадки: куда идти
| Площадка | Платформа YG2 | Наша страница (Notion) | Официальные требования |
|---|---|---|---|
| Яндекс Игры | YandexGames | `6e5ab690937c83e3a03981fb54944c41` §2 сборка, §3 замечания модерации | https://yandex.ru/dev/games/doc/ru/concepts/requirements |
| CrazyGames | Prime | `3ecab690937c82e0b09281f496f25882` §3a реклама, §4 покупки | https://docs.crazygames.com/requirements/intro/ , `/requirements/ads/` |
| GameDistribution | Prime | `434ab690937c8050a8e2d654abd9a00d` §2, §4 | https://github.com/GameDistribution/gd-html5/wiki/SDK-Implementation |
| Xiaomi (AdSense H5) | Prime | `438ab690937c819fa265e5e5da39f3ed` §1 требования, §2 ключи, §4 модерация | http://global.developer.mi.com |
| MSN Play | Prime | `42cab690937c81788754e758126644ac` §2 реклама, §3 покупки, §4 пакет Store, §6 CLI | - |
| Poki, Y8, Lagged, VK/OK и др. | Prime | `42cab690937c814bbf3ee661c616b2d8` (таблица возможностей) | https://developers.poki.com/guide/working-with-poki |
| YouTube Playables | YouTubePlayables | `42bab690937c808c97ffd9a2a7310bef` | https://developers.google.com/youtube/gaming/playables/certification/requirements |
| Playgama | Playgama | `67eab690937c820ab572817da52a87cf` | https://wiki.playgama.com/playgama/game-requirements |
| Jest | Jest | `430ab690937c81bf8a58f004206a07eb` | https://docs.jest.com/sdk/unity |
| Google Play | AdjustAndApplovin | `cebab690937c8231b52a011cd987699e` §3 сборка, §6 проверка | - |
| RuStore | AdjustAndApplovin | `42bab690937c80359cc4e0085ddabda8` §0 требования издателя, §3 сборка | - |
| Подпись Android | - | `42cab690937c8118b6a3f616e3b9bcea` (до первого билда) | - |
SDK: PrimeSDK https://github.com/Prime-SDK/PrimeSDK (доки https://romanlee17.gitbook.io/primesdk); Playgama Bridge https://wiki.playgama.com/playgama/bridge-sdk/setup.md.

### 4a. MCP кабинетов (агент сам заполняет черновик на площадке)
Исходники и установка: `MCP/` в репозитории Plugins (`MCP/README.md`); одна команда `node <Plugins>\MCP\install.mjs <Имя>`, затем новая сессия. Перед первым использованием прочитай README самого MCP.
| MCP | Кабинет | Делает | Никогда не делает | README |
|---|---|---|---|---|
| Zabava (инструменты `mcp__zabava__*`) | https://developers.zabava.games - Zabava, издатель YouTube Playables; прежнее и до сих пор встречающееся название: MCplay | читает черновик со всем, что осталось до отправки (`get_draft`: `missing`, состояние ручного теста, замечания модерации); загружает zip сборки (сначала проверяет его на диске) и обложки; заполняет «Детали» и «Возрастной рейтинг»; запускает «Проверку»; проходит «Ручной тест», раздел Mobile - на настоящем телефоне через adb; `zabava_selfcheck`, если кабинет изменился | отправку на модерацию, публикацию | `MCP/Zabava/README.md` |
| GameDistribution (инструменты `mcp__gamedistribution__*`) | https://developer.gamedistribution.com | читает карточку с `missing`; заполняет тексты, жанры, теги, языки; загружает обложки (JPEG) и zip сборки (сначала проверяет `index.html`, пути и Game ID) | запрос активации, удаление, отметку «SDK проверен» | `MCP/GameDistribution/README.md` |
- Через эти MCP идут не все игры: на YouTube Playables и GameDistribution студия выходит через разных издателей, а иногда публикует сама. Спроси пользователя, через кого выходит игра; MCP используй, только если игра идёт через этот кабинет.
- Пользователь входит сам в открывшемся окне браузера; пароль и код не спрашивай и не вводи.
- MCP ничего не пишет в репозиторий игры (он может уйти на проверку издателю): Zabava хранит сценарии теста в `MCP/Zabava/scenarios` (локально, в git не входят), отчёты и журнал - в `~/.zabava-mcp` (50 МБ на игру, первыми удаляются самые старые файлы), GameDistribution хранит токен и кэш в `~/.gamedistribution-mcp`.
- Те же черновики правят другие люди: сначала прочитай черновик и заполняй только пустое (Zabava `update_details` с `only_empty`, GameDistribution `gd_update_game` с `dry_run`).
- Zabava меняет только черновики в статусах `pending` / `revision`. `build_updated` = правки по замечаниям внесены и игра снова отправлена на проверку; чтобы править такой черновик (или черновик в `review`), пользователь сначала отзывает игру с модерации в кабинете.
- «Ручной тест» Zabava: раздел попадает в черновик только после «Next section» (`manual_test_run` нажимает сам); `not_saved` в ответе = раздел не записан, сверь с `manual_test` в `get_draft` (`brief: true` - коротко).
- Новая сборка сбрасывает проверки: Zabava - «Проверку» и «Ручной тест»; GameDistribution - проверку SDK и Rewarded в предпросмотре кабинета.
- Версии и правки MCP: Notion «Контроль версий -> MCP».

## 5. Жёсткие правила (нарушение = отказ модерации или поломка)
- Одна площадка (группа) = своя git-ветка; не смешивать сборки (ключи Xiaomi не отправлять на Poki/GamePix, AAB Google Play - не в RuStore).
- Interstitial только в логических паузах; `By timer` / `TimerBeforeAds*` выкл. на вебе (Prime §4, Yandex §3).
- Покупки показывать только если площадка их поддерживает (профиль Prime, флаги Playgama, на YouTube/Jest-рекламе - нет). Обработчик выдачи покупки при ошибке должен бросать исключение.
- Сохранения только `YG2.saves` + `YG2.SaveProgress()`; без PlayerPrefs/localStorage на YouTube/Playgama.
- Экранное управление (джойстик, кнопка действия) показывать по `TouchControlsYG.Show` (из папки YouTubePlayables), а не по `YG2.envir.isMobile` - YouTube требует его всегда, и на ПК.
- Мобильная реклама: в проекте одна медиация (`YANDEX_ADS_YG2`, `CAS_YG2` или `APPLOVIN_YG2`), какая - решает издатель; менять только через `AAA_MediationWindow.Install(define)`. ID блоков у Google Play и RuStore разные, чужие не подставлять.
- GameReady вручную, когда игрок получил управление (`autoGRA` выкл.).
- YG2 2.01: платформы студии этих версий и новее работают на ядре 2.009 - 2.01, с новыми и старыми модулями; перед обновлением ядра в проекте сначала обновить платформы (Jest 1.0.0 не компилируется с Authorization 1.024). `Payments -> AutoConsume` оставлять включённым (так по умолчанию), если игра не обрабатывает `YG2.onPurchaseReceived` + `YG2.ConsumePurchaseByToken`: при выключенном `onPurchaseSuccess` не вызывается.
- Язык при старте - из SDK (`YG2.lang`).
- Сторонние трекеры (Яндекс Метрика) - только на Яндексе; на Xiaomi/Playgama запрещены.
- YouTube: `ytOptimizeMeshData` выключить, если код игры читает `mesh.uv2`, `tangents`, `colors` (билд их вырезает; `check` показывает такие места). Отказ браузера в захвате мыши обрабатывает платформа (`YTGameYG.onPointerLockRefused`).
- Сжатие и Decompression Fallback - по странице площадки (Яндекс: Fallback выкл.; Xiaomi, GD: вкл.; YouTube: сжатие Disabled).
- Zip: `index.html` в корне, прямые слэши; не `Compress-Archive` PowerShell 5.

## 6. CLI: управление платформами и сборка
`Tools/YG2.ps1 <команда> -Project <путь>[,<путь>] [-Json]` - одна точка входа, без окон, ответы в JSON; коды выхода 0 готово, 1 ошибка, 3 неверные аргументы, 4 отказ, чтобы не потерять правки. Командам со * нужен Installer 1.017+ в проекте; они запускают Unity (проект закрыт) или работают через открытый редактор, если в проекте есть `com.unity.pipeline`.
| Что нужно | Команда |
|---|---|
| Версии, обновления, состояние | `status` |
| Обновить пакеты студии | `update [имена] [-All] [-DryRun]`; сам YG2 - только по имени (`update PluginYG2 Storage`). Отказ, если платформе нужно более новое ядро (`coreProblems` в `status`) |
| Пакеты SDK на свежем клоне * | `install [DEFINE...] [-Platform P]`; список - `packages` (`otherPlatform` = остался от прошлой платформы), удалить - `remove <DEFINE или имя>` |
| Сменить платформу * | `switch <платформа>`; `apply` заново применяет её настройки (WebGL-шаблон, сжатие), если `check` ругается на шаблон |
| Настройки * | `settings list [фильтр]`, `settings get <путь>`, `settings set <путь> <значение>`; префикс `platform:` - ассет платформы; ключи скрыты |
| Проверка перед сборкой / готового билда * | `check [папка билда]` (errors, warnings, info) |
| Команды платформы * | `platform help`; Prime `sites`, `setup` (чистый проект: конфигурация PrimeSDK под выбранные площадки + WebGL-шаблон), AdjustAndApplovin `setup` (Player Settings и Gradle под сборку для магазина), `version`, `signing`, `selfcheck`, `fix`, YouTubePlayables `profile`, `template`, Playgama `template` |
| Несколько команд за один запуск Unity * | `run "settings set Basic.syncInitSDK true" "check"` - намного быстрее отдельных вызовов |
| Сборка | `build Prime:Xiaomi YouTubePlayables AdjustAndApplovin:google,rustore -OutRoot <папка>`; итог и ошибки - `<папка>\_results.json`; `BUILT, CHECK FAILED` = билд есть, но площадка его не примет: исправить перечисленное и собрать заново |

От свежего клона до билда: `install` -> Prime: `run "platform sites Xiaomi" "platform setup" "check"` -> `build`. Лог Unity разбирать не нужно: в ответе `ok`, `error`, `logErrors`, `log`.

В открытом редакторе те же команды: `unity command --project-path <p> script eval --code 'return YG.Insides.YG2CliYG.Run("status");'`.
Не запускайте там сборку через `EditorApplication.delayCall`: без фокуса окна Unity его не выполняет. Сборка магазина AAA: `platform storebuild <google|rustore> [aab|apk]` (AAA 1.30+), итог в `Builds/<магазин>/build_result.txt`.
- Много проектов: `Tools/YG2Build.ps1 -Projects <путь>[,<путь>] -Targets "Prime:Xiaomi,GameDistribution" -OutRoot <папка>` (Notion `438ab690937c819ca610fdb7d2a34ada` §2).
- Один билд: `Unity -batchmode -quit -projectPath <p> -executeMethod YG.Insides.PlatformBuildYG.BuildFromCommandLine -ygPlatform <P> -ygSites <S> -ygOut <dir>`; код выхода 2 = сменилась платформа/дефайны, запустить ещё раз; 4 = не установлены пакеты SDK, `YG2.ps1 install` (YG2.ps1 и YG2Build.ps1 делают то и другое сами; там же §3). Итог - `Logs/YG2Build.json`.
- Проект должен быть закрыт в редакторе; версия Unity - из `ProjectSettings/ProjectVersion.txt`; сборки строго по одной.
- Prime перед сборкой: `PrimePreflightYG.Run()` (отчёт `Logs/PrimePreflight.txt`), в CLI `PrimeBuildDialogsYG.NonInteractive = true`.
- Агент сам открывает проект в редакторе (не batchmode) - командой `YG2.ps1 open -Project <путь> -Json`: она запускает редактор, отвечает на окна запуска без фокуса, мыши и клавиатуры и перечисляет их в `clicked`. Редактор запущен иначе (`unity open`) - сразу после этого `YG2.ps1 dialogs [секунды]`. Ответа пользователя на них не ждать:
  - «Enter Safe Mode?» (в проекте ошибки компиляции) - всегда **Ignore**. Аргумент `-ignorecompilererrors` это окно не убирает.
  - «Recovering Scene Backups» (копировать копии сцен в Assets/_Recovery?) после сбоя или убитого Unity - агент сам нажимает **No**, никогда Yes; чтобы окна не было, закрывать редактор через `EditorApplication.Exit(0)`, а не убивать процесс, или удалить `Temp/__Backupscenes` до открытия проекта.
  - Другое окно: в ответе `ok: false` и его заголовок в `error`; что нажимать - Notion `438ab690937c819ca610fdb7d2a34ada` §5.
  - В обоих случаях сообщить пользователю: какое окно было и что агент вошёл без Safe Mode / без восстановления; ошибки, которые агент не может исправить, - перечислить.
  - Batchmode (`-batchmode`, YG2Build.ps1) этих окон не показывает. Если проект открыл пользователь - окна не трогать.
- AdjustAndApplovin: смена медиации в редакторе без окна - два вызова `AAA_MediationWindow.Install`: первый снимает прежнюю, после перекомпиляции второй ставит новую.

## 7. Если что-то не так
1. Ошибка платформы -> `Assets/PluginYourGames/Platforms/<P>/README.md` (история) и Notion «Контроль версий -> Правки платформ».
2. Ошибка YG2 -> YG2 doc `/faq/`.
3. Требование площадки -> её официальная страница (раздел 4), затем наша страница.

## 8. Обновление этого skill
Обновлять при любом из событий: новая версия YG2, платформы или модуля (ServerInfoPlatforms.json); новая площадка; новый или обновлённый MCP студии (раздел 4a); изменились требования площадки; новая/перенесённая страница Notion; правка из «Правки платформ» меняет правило из раздела 5.
Порядок: поправить строку таблицы/правило -> обновить `version` в шапке -> синхронизировать английскую версию в Notion (Инструкции -> «YG2 Skill (EN)») и `SKILL.md` в репозитории Plugins. Ссылки - только на документацию, не на игровые проекты.
