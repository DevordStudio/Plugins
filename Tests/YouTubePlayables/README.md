# Автотесты YouTubePlayables

Проверяют платформу без открытия Unity, браузера и сборки: SDK YouTube, движок и страница - имитация.
Нужен Node 22 или новее, пакеты npm не нужны. Время - около секунды. В `.unitypackage` и в проекты игр тесты не попадают.

| Файл | Что проверяет |
|---|---|
| `bridge.test.mjs` | Мост `YouTubePlayablesYG.jslib`: связь с C# (имена и число аргументов), запуск и таймауты, очередь сохранений, пауза, звук, gameReady, реклама, внешние ссылки, изоляция localStorage |
| `saves.test.mjs` | Облачные сохранения на C#: чтение, защита нечитаемого облака, повторы, лимит 3 МиБ, ответ `SaveProgress(callback)` |

Пакет из этого репозитория (`Platforms/Ytgames/YtgamesPlatformForYG2.unitypackage`), PowerShell:

    cd C:\Projects\Studio\Plugins\Tests\YouTubePlayables
    node --test

Правки в проекте до упаковки - укажите папку платформы (или другой `.unitypackage`):

    $env:YG2YT_SOURCE = "<проект>\Assets\PluginYourGames\Platforms\YouTubePlayables"
    node --test
    Remove-Item Env:YG2YT_SOURCE

Запускать после каждой правки платформы и перед заменой пакета.

- `saves.test.mjs` берёт компилятор C# из установленного Unity (`C:\Program Files\Unity\Hub\Editor`, сам редактор
  не запускается). Unity в другом месте - укажите папку `Editor\Data` в `UNITY_DATA`. Без Unity эти тесты пропускаются.
- Ошибка `error CS` в `saves.test.mjs`: файлам платформы понадобился новый тип или метод - добавьте его в `saves/Stubs.cs`.
  С пакетами старше 1.9.9 тоже не компилируется: в них нет защиты сейва.
- Не проверяется: настоящий `JsonUtility` (вместо него System.Text.Json), Newtonsoft (`NJSON_STORAGE_YG2`), PlayerStats,
  шаблон `index.html`, настоящий SDK. Сборку по-прежнему проверяйте в ytmock и YouTube Test Suite.

`harness.mjs` - загрузка платформы и имитация страницы, `saves/` - имитация Unity и сценарии сохранений.
