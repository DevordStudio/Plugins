# Автотесты YouTubePlayables

Сами тесты входят в платформу (`Assets/PluginYourGames/Platforms/YouTubePlayables/Editor/Tests`, с версии 1.9.11):
там же их описание и правила. Здесь - запуск для пакета из этого репозитория, без распаковки руками.
Нужен Node 22 или новее. PowerShell:

    cd C:\Projects\Studio\Plugins\Tests\YouTubePlayables
    node --test

Другой пакет или папка платформы в проекте:

    $env:YG2YT_SOURCE = "<проект>\Assets\PluginYourGames\Platforms\YouTubePlayables"
    node --test
    Remove-Item Env:YG2YT_SOURCE

Запускать перед заменой пакета.
