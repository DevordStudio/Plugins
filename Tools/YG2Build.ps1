<#
.SYNOPSIS
  Сборка нескольких проектов и целей подряд без открытого редактора (любые платформы YG2, модуль Installer 1.014+).

.DESCRIPTION
  Цель - "Платформа[:площадки]", как в PlatformBuildYG.Queue:
    Prime:Xiaomi, Prime:MSN, Prime:CrazyGames, Prime:GameDistribution,Y8,Lagged - площадки Build Targets Prime;
    YouTubePlayables, YandexGames, Playgama, Jest - WebGL как настроено в проекте;
    AdjustAndApplovin:google, AdjustAndApplovin:rustore, AdjustAndApplovin:google,rustore,apk - релизные AAB/APK магазинов
    (AAA_StoreBuild: ключ магазина, define RuStore).
  Без -Targets каждый проект собирается на своей текущей платформе с текущими площадками.

  Для каждого проекта и цели: версия Unity из ProjectSettings/ProjectVersion.txt, запуск
  Unity.exe -batchmode -quit -executeMethod YG.Insides.PlatformBuildYG.BuildFromCommandLine.
  Если платформа YG2 другая или Installer поменял define-символы SDK, запуск заканчивается кодом 2 и Unity
  запускается ещё раз (до 3 повторов).
  Цели проекта лучше перечислять подряд по платформам: каждая смена платформы - лишний запуск Unity с перекомпиляцией.
  Проекты собираются по очереди: параллельные редакторы съедают память (и роняют Unity.ILPP.Trigger).
  Открытый в редакторе проект пропускается - его собирайте через unity command ... script eval
  'return YG.Insides.PlatformBuildYG.Build("C:/B/Xiaomi", "Xiaomi");'.

  Итог: <OutRoot>\<Проект>\<Платформа>[_<площадки>]\ - билд (WebGL) или AAB/APK; копии архивов и AAB/APK -
  <OutRoot>\_archives, логи Unity - <OutRoot>\_logs, таблица результатов - <OutRoot>\_results.csv.
  Свежий клон или новая платформа: недостающие пакеты SDK ставятся сами (Installer 1.017+, код 4).
  Итог для агентов с ошибками сборки - <OutRoot>\_results.json; одна точка входа для всего - YG2.ps1.
  После сборок проект остаётся на платформе последней цели (-RestorePlatform возвращает исходную).

.EXAMPLE
  .\YG2Build.ps1 -Projects C:\ProjectsUnity\StealAnEgg, C:\ProjectsUnity\ObbyKeys -Targets Prime:Xiaomi -OutRoot C:\Builds\Xiaomi

.EXAMPLE
  .\YG2Build.ps1 -Projects (Get-Content projects.txt) -Targets "Prime:MSN", "Prime:CrazyGames", "YouTubePlayables" -OutRoot C:\Builds\Web -RestorePlatform

.EXAMPLE
  .\YG2Build.ps1 -Projects C:\ProjectsUnity\ObbyMonkey-mobile -Targets "AdjustAndApplovin:google,rustore" -OutRoot C:\Builds\Android
#>
param(
    [Parameter(Mandatory = $true)][string[]]$Projects,
    [string[]]$Targets = @(),
    [Parameter(Mandatory = $true)][string]$OutRoot,
    [switch]$RestorePlatform,
    [string]$UnityRoot = "C:\Program Files\Unity\Hub\Editor",
    [int]$TimeoutMinutes = 90
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutRoot, "$OutRoot\_logs", "$OutRoot\_archives" | Out-Null
$OutRoot = (Resolve-Path $OutRoot).Path
$results = @()

foreach ($t in $Targets) {
    if ($t -notmatch '^[A-Za-z]+(:[A-Za-z0-9,\-]+)?$') { throw "Target must be Platform[:sites]: '$t'" }
}

function Test-ProjectOpen([string]$project) {
    $lock = Join-Path $project "Temp\UnityLockfile"
    if (-not (Test-Path $lock)) { return $false }
    try { $s = [IO.File]::Open($lock, 'Open', 'ReadWrite', 'None'); $s.Close(); return $false }
    catch { return $true }
}

function Get-YG2Platform([string]$project) {
    # Installer пишет активную платформу при каждой загрузке редактора
    $marker = Join-Path $project "Library\YG2ActivePlatform.txt"
    if (Test-Path $marker) { return (Get-Content $marker -Raw).Trim() }
    return $null
}

function Invoke-Unity([string]$unity, [string]$project, [string[]]$extra, [string]$log, [bool]$quit = $true) {
    $unityArgs = @("-batchmode") + $(if ($quit) { @("-quit") } else { @() }) + @("-nographics", "-projectPath", "`"$project`"", "-logFile", "`"$log`"") + $extra
    $p = Start-Process -FilePath $unity -ArgumentList $unityArgs -PassThru -WindowStyle Hidden
    $null = $p.Handle  # без этого ExitCode после WaitForExit бывает пустым
    if (-not $p.WaitForExit($TimeoutMinutes * 60 * 1000)) {
        $p.Kill()
        return -1
    }
    return $p.ExitCode
}

function Invoke-Build([string]$unity, [string]$project, [string]$target, [string]$output, [string]$log) {
    $extra = @("-executeMethod", "YG.Insides.PlatformBuildYG.BuildFromCommandLine", "-ygOut", "`"$output`"")
    if ($target) {
        $platform, $sites = $target -split ':', 2
        $extra += @("-ygPlatform", $platform, "-buildTarget", $(if ($platform -eq "AdjustAndApplovin") { "Android" } else { "WebGL" }))
        if ($sites) { $extra += @("-ygSites", $sites) }
    }
    $code = Invoke-Unity $unity $project $extra $log
    # Код 2 - сменилась платформа YG2 или define-символы Installer: нужен новый запуск с перекомпиляцией
    for ($i = 1; $code -eq 2 -and $i -le 3; $i++) {
        Write-Host "   platform or define symbols changed, starting Unity again ($i)"
        Copy-Item $log "$log.run$i.log" -Force
        $code = Invoke-Unity $unity $project $extra $log
    }
    # Код 4 - нет пакетов SDK платформы (свежий клон, новая платформа): ставим без окон и собираем
    if ($code -eq 4) {
        Write-Host "   installing SDK packages of the platform"
        $install = @("-ygInstall") + @($extra | Select-Object -Skip 4)
        $installCode = Invoke-Unity $unity $project $install "$log.install.log" $false
        if ($installCode -ne 0) { Write-Host "   install exit code $installCode, see $log.install.log" -ForegroundColor Yellow; return 4 }
        $code = Invoke-Unity $unity $project $extra $log
        for ($i = 1; $code -eq 2 -and $i -le 3; $i++) { $code = Invoke-Unity $unity $project $extra $log }
    }
    return $code
}

$Projects = @($Projects | ForEach-Object { $_ -split ',' } | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() })

foreach ($projectArg in $Projects) {
    $project = (Resolve-Path $projectArg).Path.TrimEnd('\')
    $name = Split-Path $project -Leaf
    $safe = $name -replace '[^A-Za-z0-9_-]+', '_'

    try {
        $versionFile = Join-Path $project "ProjectSettings\ProjectVersion.txt"
        $version = (Select-String -Path $versionFile -Pattern '^m_EditorVersion:\s*(\S+)').Matches[0].Groups[1].Value
        $unity = Join-Path $UnityRoot "$version\Editor\Unity.exe"
        if (-not (Test-Path $unity)) { throw "Unity $version not installed ($unity)" }
        if (Test-ProjectOpen $project) { throw "project is open in an editor - build it there (PlatformBuildYG.Build/Queue) or close it" }
    }
    catch {
        Write-Host "== ${name}: SKIPPED $($_.Exception.Message)" -ForegroundColor Yellow
        $results += [pscustomobject][ordered]@{ Project = $name; Target = ($Targets -join ' '); Result = "SKIPPED: $($_.Exception.Message)"; Archive = ""; Minutes = 0 }
        continue
    }

    $original = Get-YG2Platform $project
    $projectTargets = if ($Targets.Count -gt 0) { $Targets } else { @("") }

    foreach ($target in $projectTargets) {
        $label = if ($target) { $target } else { "current ($original)" }
        $folder = if ($target) { ($target -replace '[^A-Za-z0-9_-]+', '_').Trim('_') } else { "Current" }
        $row = [ordered]@{ Project = $name; Target = $label; Result = ""; Archive = ""; Minutes = 0 }
        $started = Get-Date
        Write-Host "== $name -> $label" -ForegroundColor Cyan

        $output = Join-Path $OutRoot "$safe\$folder"
        New-Item -ItemType Directory -Force -Path (Split-Path $output) | Out-Null
        $log = Join-Path "$OutRoot\_logs" "${safe}_$folder.log"

        $code = Invoke-Build $unity $project $target $output $log

        $archive = $null
        $report = Join-Path $project "Logs\YG2BuildQueue.txt"
        if (Test-Path $report) {
            $line = Get-Content $report -Encoding UTF8 | Where-Object { $_ -match '^\s+archive (.+)$' } | Select-Object -Last 1
            if ($line -match '^\s+archive (.+)$') {
                $path = $matches[1].Trim()
                if ((Test-Path $path) -and (Get-Item $path).LastWriteTime -ge $started.AddMinutes(-1)) { $archive = $path }
            }
        }

        switch ($code) {
            0 { $row.Result = "OK" }
            1 { $row.Result = "FAILED (see $log and $project\Logs)" }
            2 { $row.Result = "FAILED: platform/define symbols still changing after 3 restarts" }
            4 { $row.Result = "FAILED: SDK packages of the platform are not installed (see $log.install.log)" }
            3 { $row.Result = "FAILED: bad arguments or platform not found" }
            -1 { $row.Result = "FAILED: timeout $TimeoutMinutes min" }
            default { $row.Result = "FAILED: exit code $code (Installer 1.014 installed? see $log)" }
        }
        if ($archive) {
            Copy-Item $archive "$OutRoot\_archives\" -Force
            $row.Archive = Split-Path $archive -Leaf
        }

        $row.Errors = @()
        $json = Join-Path $project "Logs\YG2Build.json"
        if ((Test-Path $json) -and (Get-Item $json).LastWriteTime -ge $started) {
            $build = [IO.File]::ReadAllText($json) | ConvertFrom-Json
            $row.Errors = @($build.errors | Where-Object { $_ })
            # Собралось, но проверка платформы нашла то, с чем площадка билд не примет
            $checkErrors = @($build.checkErrors | Where-Object { $_ })
            if ($code -eq 0 -and $checkErrors.Count -gt 0) {
                $row.Result = "BUILT, CHECK FAILED ($($checkErrors.Count))"
                $row.Errors = $checkErrors
            }
        }
        if ($code -ne 0 -and $row.Errors.Count -eq 0 -and (Test-Path $log)) {
            $row.Errors = @(Select-String -Path $log -Pattern 'error CS\d+|BuildFailedException|\[Platforms\]\[Build\]' -Encoding UTF8 | ForEach-Object { $_.Line.Trim() } | Select-Object -Unique -First 20)
        }
        $row.Log = $log

        $row.Minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
        Write-Host "   $($row.Result) $($row.Archive)"
        $results += [pscustomobject]$row
    }

    if ($RestorePlatform -and $original -and (Get-YG2Platform $project) -ne $original) {
        Write-Host "   returning $name to $original"
        $code = Invoke-Unity $unity $project @("-executeMethod", "YG.Insides.PlatformSwitchYG.SwitchFromCommandLine", "-ygPlatform", $original) (Join-Path "$OutRoot\_logs" "${safe}_restore.log")
        if ($code -ne 0) { Write-Host "   restore exit code $code" -ForegroundColor Yellow }
    }
}

$results | Format-Table Project, Target, Result, Archive, Minutes -AutoSize | Out-String -Width 300 | Write-Host
$results | Select-Object Project, Target, Result, Archive, Minutes | Export-Csv -NoTypeInformation -Encoding UTF8 "$OutRoot\_results.csv"
# Для агентов: то же и ошибки сборки
[IO.File]::WriteAllText("$OutRoot\_results.json", (ConvertTo-Json -InputObject @($results) -Depth 5), (New-Object Text.UTF8Encoding($false)))
if ($results | Where-Object { $_.Result -ne "OK" }) { exit 1 }
