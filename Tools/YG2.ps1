<#
.SYNOPSIS
  One command-line entry point for YG2 and the studio platforms: versions, updates, SDK packages, settings, checks, builds.
  Made for AI agents: no windows, JSON answers (-Json), documented exit codes.

.DESCRIPTION
  .\YG2.ps1 <command> [arguments] -Project <path>[,<path>] [-Json]

  Without starting Unity (any project with YG2, seconds):
    status                     core, active platform, installed platforms/modules, available updates, open editor, git branch
    update [name...]           update from the local Plugins repository. No names - the active platform and Installer;
                               -All - every installed studio package; YG2 itself only by name: PluginYG2, Storage, Payments...
                               Order is kept: studio packages, then the core, then YG2 modules. -DryRun - only the plan.
                               A platform that needs a newer YG2 core is not installed (-Force - install anyway).

  Editor with a window (batchmode never shows these dialogs):
    open                       open the project in the editor and answer its startup dialogs: "Enter Safe Mode?" -> Ignore,
                               "Recovering Scene Backups" -> No. The answer lists the dialogs that appeared and the clicks.
    dialogs [seconds]          the same for an editor the agent has started itself (default 60). Only windows of the Unity
                               process of this project are touched, without focus, mouse and keyboard.

  Unity is started in batchmode (or the open editor is used through the Unity CLI if the project has com.unity.pipeline).
  Installer 1.017+ is needed in the project:
    install [DEFINE...]        install the SDK packages of the active platform (required ones + listed), works on a fresh clone
    switch <platform>          change the YG2 platform
    apply                      apply the settings preset of the active platform again (WebGL template, compression...)
    check [buildFolder]        platform check before a build / of a finished build
    settings list [filter] | get <path> | set <path> <value>
    packages                   SDK packages of the platform
    platform <command> [args]  platform commands (Prime: sites, setup; AdjustAndApplovin: setup, version, signing, fix...; help lists them)
    help                       commands available in the project
    run "<command>" "<command>" ...   several commands in one Unity start; arguments with spaces in 'single quotes'
    -Platform <name>           switch to the platform before the command

  Build (YG2Build.ps1, results in <OutRoot>\_results.csv):
    build <target>[ <target>...] -OutRoot <folder>    Prime:Xiaomi, YouTubePlayables, AdjustAndApplovin:google,rustore ...

  Exit codes: 0 - done; 1 - the command or the build failed; 3 - bad arguments; 4 - refused to protect changes (see the message).
  Keys and tokens are hidden in settings output.

.EXAMPLE
  .\YG2.ps1 status -Project C:\ProjectsUnity\MyGame -Json
.EXAMPLE
  .\YG2.ps1 update -Project C:\ProjectsUnity\MyGame -DryRun
.EXAMPLE
  .\YG2.ps1 run "settings set Basic.syncInitSDK true" "check" -Project C:\ProjectsUnity\MyGame -Platform YouTubePlayables -Json
.EXAMPLE
  .\YG2.ps1 build Prime:Xiaomi YouTubePlayables -Project C:\ProjectsUnity\MyGame -OutRoot C:\Builds\MyGame
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)][string]$Command = "help-script",
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Arguments = @(),
    [string[]]$Project = @((Get-Location).Path),
    [string]$Platform,
    [string]$OutRoot,
    [switch]$Json,
    [switch]$All,
    [switch]$DryRun,
    [switch]$Force,
    [switch]$Offline,
    [switch]$RestorePlatform,
    [string]$UnityRoot = "C:\Program Files\Unity\Hub\Editor",
    [int]$TimeoutMinutes = 60
)

$ErrorActionPreference = "Stop"
$utf8 = New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$repo = Split-Path $PSScriptRoot -Parent
$yg2DataUrl = "https://max-games.ru/public/pluginYG2/data.json"
$tempRoot = Join-Path $env:TEMP "YG2Cli"
New-Item -ItemType Directory -Force $tempRoot | Out-Null
$Arguments = @($Arguments | Where-Object { $_ -ne $null })
# powershell -File passes "a,b" as one string
$Project = @($Project | ForEach-Object { $_ -split ',' } | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim().TrimEnd('\', '/') })

function Stop-Cli([int]$code, [string]$message) {
    if ($Json) { [Console]::Out.WriteLine((ConvertTo-Json @{ ok = $false; command = $Command; error = $message } -Compress)) }
    else { Write-Host $message -ForegroundColor Red }
    exit $code
}

# ---------------------------------------------------------------- versions

function Get-CleanVersion([string]$text) {
    if ($text -match '\d+(\.\d+)*') { return $matches[0] }
    return ""
}

# Studio packages: every part is an integer (1.10 > 1.9). YG2 itself: decimal fractions (2.0092 < 2.01, 1.024 < 1.03)
function Test-Newer([string]$latest, [string]$installed, [bool]$decimal) {
    $a = Get-CleanVersion $latest; $b = Get-CleanVersion $installed
    if (-not $a -or -not $b -or $a -eq $b) { return $false }
    if ($decimal -and $a -match '^\d+(\.\d+)?$' -and $b -match '^\d+(\.\d+)?$') {
        $c = [Globalization.CultureInfo]::InvariantCulture
        return [decimal]::Parse($a, $c) -gt [decimal]::Parse($b, $c)
    }
    $x = @($a.Split('.')); $y = @($b.Split('.'))
    for ($i = 0; $i -lt [Math]::Max($x.Count, $y.Count); $i++) {
        $p = 0; $q = 0
        if ($i -lt $x.Count) { $p = [long]$x[$i] }
        if ($i -lt $y.Count) { $q = [long]$y[$i] }
        if ($p -ne $q) { return $p -gt $q }
    }
    return $false
}

function Get-StudioManifest {
    $path = Join-Path $repo "ServerInfoPlatforms.json"
    return (([IO.File]::ReadAllText($path)) | ConvertFrom-Json).packages
}

$script:yg2Data = $null
function Get-Yg2Manifest {
    if ($script:yg2Data) { return $script:yg2Data }
    $cache = Join-Path $tempRoot "yg2data.json"
    $fresh = (Test-Path $cache) -and (Get-Item $cache).LastWriteTime -gt (Get-Date).AddHours(-6)
    if (-not $fresh -and -not $Offline) {
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest $yg2DataUrl -UseBasicParsing -TimeoutSec 20 -OutFile "$cache.new"
            $null = [IO.File]::ReadAllText("$cache.new") | ConvertFrom-Json
            Move-Item "$cache.new" $cache -Force
        }
        catch { Remove-Item "$cache.new" -ErrorAction SilentlyContinue }
    }
    $script:yg2Data = @()
    if (Test-Path $cache) { $script:yg2Data = @(([IO.File]::ReadAllText($cache) | ConvertFrom-Json).modules) }
    return $script:yg2Data
}

# ---------------------------------------------------------------- project

function Resolve-Project([string]$path) {
    if (-not (Test-Path (Join-Path $path "ProjectSettings\ProjectVersion.txt"))) { Stop-Cli 3 "Not a Unity project: $path" }
    return (Resolve-Path $path).Path.TrimEnd('\')
}

function Test-ProjectOpen([string]$path) {
    $lock = Join-Path $path "Temp\UnityLockfile"
    if (-not (Test-Path $lock)) { return $false }
    try { $s = [IO.File]::Open($lock, 'Open', 'ReadWrite', 'None'); $s.Close(); return $false }
    catch { return $true }
}

function Get-UnityVersion([string]$path) {
    return (Select-String -Path (Join-Path $path "ProjectSettings\ProjectVersion.txt") -Pattern '^m_EditorVersion:\s*(\S+)').Matches[0].Groups[1].Value
}

function Read-Version([string]$file) {
    if (Test-Path $file) { return (Get-CleanVersion ([IO.File]::ReadAllText($file))) }
    return $null
}

# The active platform is an asset reference in SettingsYG2.asset - readable without Unity
function Get-ActivePlatform([string]$path) {
    $root = Join-Path $path "Assets\PluginYourGames"
    $settings = Join-Path $root "Resources\SettingsYG2.asset"
    if (-not (Test-Path $settings)) { return $null }
    $m = [regex]::Match([IO.File]::ReadAllText($settings), '(?m)^\s+platform:\s*\{fileID:\s*-?\d+,\s*guid:\s*([0-9a-f]{32})')
    if (-not $m.Success) { return $null }
    foreach ($meta in Get-ChildItem (Join-Path $root "Platforms\*\*.asset.meta") -ErrorAction SilentlyContinue) {
        if ([IO.File]::ReadAllText($meta.FullName) -match ("guid:\s*" + $m.Groups[1].Value)) { return $meta.Directory.Name }
    }
    return $null
}

function Get-PackageFolder([string]$path, $package) {
    if ($package.PSObject.Properties['folder'] -and $package.folder) { return $package.folder }
    switch ($package.type) {
        "platform" { return "Assets/PluginYourGames/Platforms/$($package.name)" }
        "module" { return "Assets/PluginYourGames/Modules/$($package.name)" }
        "tool" { return "Assets/PluginYourGames/Tools/$($package.name)" }
    }
    return $null
}

function Invoke-Git([string]$path, [string[]]$gitArgs) {
    $old = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"
    try { $out = & git -C $path @gitArgs 2>$null; if ($LASTEXITCODE -ne 0) { return $null }; return $out }
    finally { $ErrorActionPreference = $old }
}

# minCore in ServerInfoPlatforms.json: the platform does not compile on an older YG2 core
function Get-CoreProblem($package, [string]$core) {
    if (-not $package.PSObject.Properties['minCore'] -or -not $package.minCore -or -not $core) { return $null }
    if (-not (Test-Newer $package.minCore $core $true)) { return $null }
    return "$($package.name) $($package.version) needs YG2 core $($package.minCore)+, the project has $core"
}

function Get-ProjectStatus([string]$path) {
    $root = Join-Path $path "Assets\PluginYourGames"
    $unity = Get-UnityVersion $path
    $active = Get-ActivePlatform $path
    $packages = @(); $updates = @()

    foreach ($p in Get-StudioManifest) {
        $folder = Get-PackageFolder $path $p
        if (-not $folder -or -not (Test-Path (Join-Path $path $folder))) { continue }
        $versionFile = "$folder/Version.txt"
        if ($p.PSObject.Properties['versionFile'] -and $p.versionFile) { $versionFile = $p.versionFile }
        $installed = Read-Version (Join-Path $path $versionFile)
        $update = [bool](Test-Newer $p.version $installed $false)
        $packages += [pscustomobject][ordered]@{ name = $p.name; type = $p.type; source = "studio"; installed = $installed; latest = $p.version; update = $update; active = ($p.name -eq $active) }
    }
    $known = @($packages | ForEach-Object { $_.name })
    foreach ($m in Get-Yg2Manifest) {
        if ($m.name -eq "PluginYG2") { continue }
        $isPlatform = $m.PSObject.Properties['platform'] -and $m.platform
        $folder = Join-Path $root $(if ($isPlatform) { "Platforms\$($m.name)" } else { "Modules\$($m.name)" })
        if ($known -contains $m.name -or -not (Test-Path $folder)) { continue }
        $installed = Read-Version (Join-Path $folder "Version.txt")
        $packages += [pscustomobject][ordered]@{ name = $m.name; type = $(if ($isPlatform) { "platform" } else { "module" }); source = "yg2"; installed = $installed
            latest = $m.version; update = [bool](Test-Newer $m.version $installed $true); active = ($m.name -eq $active) }
    }

    $core = Read-Version (Join-Path $root "Version.txt")
    $coreInfo = Get-Yg2Manifest | Where-Object { $_.name -eq "PluginYG2" } | Select-Object -First 1
    $coreLatest = $null; if ($coreInfo) { $coreLatest = $coreInfo.version }
    $coreUpdate = [bool](Test-Newer $coreLatest $core $true)

    # What to offer the user: the platform in use and the studio modules first, then YG2 itself
    foreach ($p in $packages) { if ($p.update -and $p.source -eq "studio" -and ($p.active -or $p.type -eq "module")) { $updates += "$($p.name) $($p.installed) -> $($p.latest)" } }
    $coreProblems = @(Get-StudioManifest | Where-Object { $n = $_.name; @($packages | Where-Object { $_.name -eq $n -and $_.update }).Count -gt 0 } | ForEach-Object { Get-CoreProblem $_ $core } | Where-Object { $_ })
    $later = @()
    foreach ($p in $packages) { if ($p.update -and $p.source -eq "studio" -and -not $p.active -and $p.type -ne "module") { $later += "$($p.name) $($p.installed) -> $($p.latest) (not active)" } }
    $yg2Updates = @()
    if ($coreUpdate) { $yg2Updates += "PluginYG2 $core -> $coreLatest" }
    foreach ($p in $packages) { if ($p.update -and $p.source -eq "yg2") { $yg2Updates += "$($p.name) $($p.installed) -> $($p.latest)" } }

    $manifest = Join-Path $path "Packages\manifest.json"
    $installer = $packages | Where-Object { $_.name -eq "Installer" } | Select-Object -First 1
    $cli = $installer -and $installer.installed -and -not (Test-Newer "1.017" $installer.installed $false)
    $branch = Invoke-Git $path @("rev-parse", "--abbrev-ref", "HEAD")
    $dirty = $null; if ($branch) { $dirty = @(Invoke-Git $path @("status", "--porcelain")).Count }

    return [pscustomobject][ordered]@{
        project = $path; unity = $unity; unityInstalled = (Test-Path (Join-Path $UnityRoot "$unity\Editor\Unity.exe"))
        openInEditor = (Test-ProjectOpen $path); unityPipeline = ((Test-Path $manifest) -and [bool](Select-String -Path $manifest -Pattern 'com\.unity\.pipeline' -Quiet))
        gitBranch = $branch; gitChanges = $dirty
        core = $core; coreLatest = $coreLatest; platform = $active; cliCommands = [bool]$cli
        suggestUpdate = $updates; otherUpdates = $later; yg2Updates = $yg2Updates; coreProblems = $coreProblems
        packages = $packages
    }
}

# ---------------------------------------------------------------- update (files, Unity is not needed)

function Expand-UnityPackage([string]$file) {
    $dir = Join-Path $tempRoot ("pkg_" + [Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory $dir | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $file -C $dir
    if ($LASTEXITCODE -ne 0) { throw "Not a .unitypackage: $file" }
    $items = @{}
    foreach ($entry in [IO.Directory]::GetDirectories($dir)) {
        $name = Join-Path $entry "pathname"
        if (-not (Test-Path -LiteralPath $name)) { continue }
        $asset = ([IO.File]::ReadAllText($name) -split "`n")[0].Trim().Replace('\', '/')
        if (-not $asset.StartsWith("Assets/") -or $asset.Contains("../")) { throw "Unexpected path in the package: $asset" }
        $items[$asset] = [pscustomobject]@{ path = $asset; guid = [IO.Path]::GetFileName($entry); asset = (Join-Path $entry "asset"); meta = (Join-Path $entry "asset.meta") }
    }
    if ($items.Count -eq 0) { throw "Empty package: $file" }
    return [pscustomobject]@{ dir = $dir; items = $items }
}

# git autocrlf changes line ends in projects, editors add or drop the BOM - text files are compared without them
function Get-ContentKey([string]$file) {
    $bytes = [IO.File]::ReadAllBytes($file)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        $bytes = [Text.Encoding]::GetEncoding(28591).GetBytes([Text.Encoding]::GetEncoding(28591).GetString($bytes, 3, $bytes.Length - 3))
    }
    if ([Array]::IndexOf($bytes, [byte]0) -lt 0) {
        $bytes = [Text.Encoding]::GetEncoding(28591).GetBytes([Text.Encoding]::GetEncoding(28591).GetString($bytes).Replace("`r`n", "`n"))
    }
    $sha = [Security.Cryptography.SHA1]::Create()
    return [BitConverter]::ToString($sha.ComputeHash($bytes))
}

# The package of the installed version from the history of the Plugins repository: shows what the project changed itself
function Get-OldPackage([string]$name, [string]$relative, [string]$version) {
    if (-not $version) { return $null }
    $seen = $false
    foreach ($commit in @(Invoke-Git $repo @("log", "--format=%H", "-n", "60", "--", "ServerInfoPlatforms.json"))) {
        $text = (Invoke-Git $repo @("show", "${commit}:ServerInfoPlatforms.json")) -join "`n"
        try { $entry = ($text.TrimStart([char]0xFEFF) | ConvertFrom-Json).packages | Where-Object { $_.name -eq $name } | Select-Object -First 1 } catch { continue }
        if (-not $entry -or (Get-CleanVersion $entry.version) -ne $version) { if ($seen) { break }; continue }
        $seen = $true
        # Own file for every run: two updates at once broke each other here and lost sight of the project edits
        $file = Join-Path $tempRoot "old_${name}_${version}_$PID.unitypackage"
        cmd /c "git -C `"$repo`" show ${commit}:$relative > `"$file`" 2>nul"
        if ($LASTEXITCODE -ne 0 -or (Get-Item $file).Length -lt 1000) { return $null }
        $package = Expand-UnityPackage $file
        Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
        $versionItem = $package.items.Values | Where-Object { $_.path -match '^Assets/PluginYourGames/(Platforms|Modules|Tools)/[^/]+/Version\.txt$' } | Select-Object -First 1
        if ($versionItem -and (Read-Version $versionItem.asset) -eq $version) { return $package }
        Remove-Item -LiteralPath $package.dir -Recurse -Force
    }
    return $null
}

# Files the platform fills in the project itself. An edited one stays: the platform adds the missing entries before a build
# (AAA_BuildValidator.CheckVulkanDenyList), so the project keeps its own rules and gets the new ones
$selfUpdated = @("Assets/PluginYourGames/Platforms/AdjustAndApplovin/SDK/AAA_VulkanDeviceFilter.asset")

function Get-UpdatePlan([string]$path, [string]$name) {
    $studio = Get-StudioManifest | Where-Object { $_.name -eq $name } | Select-Object -First 1
    $core = $name -eq "PluginYG2"
    $relative = $null
    if ($studio) {
        if (($studio.PSObject.Properties['noLoad'] -and $studio.noLoad) -or $studio.download -notmatch '/raw/(refs/heads/)?main/([^?]+)') { throw "$name is not a package of this repository (installed by Installer)" }
        $relative = $matches[2]
        $file = Join-Path $repo ($relative.Replace('/', '\'))
        $latest = $studio.version; $folder = Get-PackageFolder $path $studio
        $keep = [bool]($studio.PSObject.Properties['keepOnUpdate'] -and $studio.keepOnUpdate)
    }
    else {
        $module = Get-Yg2Manifest | Where-Object { $_.name -eq $name } | Select-Object -First 1
        if (-not $module) { throw "Unknown package '$name' (status shows the names)" }
        if ($module.PSObject.Properties['noLoad'] -and $module.noLoad) { throw "$name cannot be downloaded automatically: $($module.download)" }
        if ($module.download -notmatch '^https://max-games\.ru/') { throw "Unexpected address of ${name}: $($module.download)" }
        $latest = $module.version
        $file = Join-Path $tempRoot "${name}_$latest.unitypackage"
        if (-not (Test-Path $file)) {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest $module.download -UseBasicParsing -TimeoutSec 300 -OutFile "$file.new"
            Move-Item "$file.new" $file -Force
        }
        $isPlatform = $module.PSObject.Properties['platform'] -and $module.platform
        $folder = if ($core) { "Assets/PluginYourGames" } elseif ($isPlatform) { "Assets/PluginYourGames/Platforms/$name" } else { "Assets/PluginYourGames/Modules/$name" }
        $keep = $core
    }

    $installed = Read-Version (Join-Path $path "$folder/Version.txt")
    $package = Expand-UnityPackage $file
    $packaged = Read-Version $package.items["$folder/Version.txt"].asset
    if ($packaged -ne (Get-CleanVersion $latest)) { throw "${name}: the package contains version $packaged, the list says $latest" }

    $old = $null
    if ($relative -and $installed) { $old = Get-OldPackage $name $relative $installed }

    $added = @(); $changed = @(); $removed = @(); $kept = @(); $local = @(); $original = @()
    foreach ($item in $package.items.Values) {
        if (-not (Test-Path -LiteralPath $item.asset)) { continue }
        $target = Join-Path $path $item.path
        if (-not (Test-Path -LiteralPath $target)) { $added += $item.path }
        elseif ((Get-ContentKey $target) -ne (Get-ContentKey $item.asset)) { $changed += $item.path }
    }
    if (Test-Path (Join-Path $path $folder)) {
        foreach ($f in Get-ChildItem -LiteralPath (Join-Path $path $folder) -Recurse -File) {
            $asset = $f.FullName.Substring($path.Length + 1).Replace('\', '/')
            if ($f.Extension -eq ".meta") {
                $meta = $null; if ($old) { $meta = $old.items[$asset.Substring(0, $asset.Length - 5)] }
                if ($meta -and (Test-Path -LiteralPath $meta.meta) -and (Get-ContentKey $f.FullName) -eq (Get-ContentKey $meta.meta)) { $original += $asset }
                continue
            }
            # Service folders of tools (.omc, .git...): Unity ignores them, they are not part of the package
            if ($asset.Substring($folder.Length) -match '/\.[^/]+/') { continue }
            $oldItem = $null; if ($old) { $oldItem = $old.items[$asset] }
            # Edited in the project: differs from the package of the installed version
            $inOld = $oldItem -and (Test-Path -LiteralPath $oldItem.asset)
            if ($inOld -and (Get-ContentKey $f.FullName) -eq (Get-ContentKey $oldItem.asset)) { $original += $asset }
            elseif ($inOld) {
                if ($selfUpdated -contains $asset -and $package.items[$asset]) {
                    $changed = @($changed | Where-Object { $_ -ne $asset }); $kept += $asset
                    continue
                }
                if (-not $package.items[$asset] -or $changed -contains $asset) { $local += $asset }
            }
            if ($package.items[$asset]) { continue }
            if ($keep -or ($old -and -not $oldItem)) { $kept += $asset } else { $removed += $asset }
        }
    }
    if ($old) { Remove-Item -LiteralPath $old.dir -Recurse -Force }

    # The update does not touch the kept files, and a file equal to the installed package has nothing to lose
    $uncommitted = @(Invoke-Git $path @("status", "--porcelain", "--untracked-files=all", "--", $folder) | Where-Object { $_ -and ($kept + $original) -notcontains $_.Substring(3).Trim('"') })
    if ($core) { $uncommitted = @($uncommitted | Where-Object { $_ -notmatch 'PluginYourGames/(Platforms|Modules|Resources)/' }) }
    return [pscustomobject][ordered]@{
        name = $name; from = $installed; to = $packaged; folder = $folder
        added = @($added | Sort-Object); changed = @($changed | Sort-Object); removed = @($removed | Sort-Object)
        projectFilesKept = @($kept | Where-Object { -not $core } | Sort-Object); projectEditsLost = @($local | Sort-Object); uncommitted = $uncommitted
        comparedWithOldPackage = [bool]$old; package = $package
    }
}

function Install-Plan([string]$path, $plan) {
    $backup = Join-Path $path ("Library\YG2CliBackup\{0}_{1}_{2:yyyyMMdd_HHmmss}" -f $plan.name, $plan.from, (Get-Date))
    foreach ($asset in @($plan.changed) + @($plan.removed)) {
        foreach ($suffix in "", ".meta") {
            $source = Join-Path $path ($asset + $suffix)
            if (-not (Test-Path -LiteralPath $source)) { continue }
            $copy = Join-Path $backup ($asset + $suffix)
            New-Item -ItemType Directory -Force (Split-Path $copy) | Out-Null
            Copy-Item -LiteralPath $source $copy
        }
    }
    foreach ($asset in $plan.removed) {
        Remove-Item -LiteralPath (Join-Path $path $asset) -Force
        $meta = Join-Path $path "$asset.meta"
        if (Test-Path -LiteralPath $meta) { Remove-Item -LiteralPath $meta -Force }
    }

    foreach ($item in ($plan.package.items.Values | Sort-Object path)) {
        $target = Join-Path $path $item.path
        if (Test-Path -LiteralPath $item.asset) {
            New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
            if ($plan.added -contains $item.path -or $plan.changed -contains $item.path) { Copy-Item -LiteralPath $item.asset $target -Force }
        }
        else { New-Item -ItemType Directory -Force $target | Out-Null }
        if (-not (Test-Path -LiteralPath $item.meta)) { continue }
        # Another GUID in the project: scenes and settings refer to it, so the project's .meta stays
        $meta = "$target.meta"
        if ((Test-Path -LiteralPath $meta) -and [IO.File]::ReadAllText($meta) -notmatch $item.guid) { continue }
        if (-not (Test-Path -LiteralPath $meta) -or (Get-ContentKey $meta) -ne (Get-ContentKey $item.meta)) { Copy-Item -LiteralPath $item.meta $meta -Force }
    }

    # Folders left empty by removed files
    $folder = Join-Path $path $plan.folder
    foreach ($dir in (Get-ChildItem -LiteralPath $folder -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending)) {
        $asset = $dir.FullName.Substring($path.Length + 1).Replace('\', '/')
        if (-not $plan.package.items[$asset] -and @($plan.removed | Where-Object { $_.StartsWith("$asset/") }).Count -gt 0 -and
            @(Get-ChildItem -LiteralPath $dir.FullName -Force).Count -eq 0) {
            Remove-Item -LiteralPath $dir.FullName -Force
            if (Test-Path -LiteralPath "$($dir.FullName).meta") { Remove-Item -LiteralPath "$($dir.FullName).meta" -Force }
        }
    }
    if (Test-Path $backup) { return $backup }
    return $null
}

function Invoke-Update([string]$path) {
    $status = Get-ProjectStatus $path
    $names = @($Arguments | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
    if ($names.Count -eq 0) {
        $names = @($status.packages | Where-Object { $_.update -and $_.source -eq "studio" -and ($All -or $_.active -or $_.type -eq "module") -and $_.type -ne "other" } | ForEach-Object { $_.name })
    }
    if ($names.Count -eq 0) { return [pscustomobject][ordered]@{ project = $path; ok = $true; result = "everything is up to date"; packages = @() } }

    $studioNames = @(Get-StudioManifest | ForEach-Object { $_.name })
    $names = @($names | ForEach-Object { $n = $_; @($studioNames + @(Get-Yg2Manifest | ForEach-Object { $_.name }) | Where-Object { $_ -eq $n }) + @($n) | Select-Object -First 1 })
    # The platform must support the new core before the core itself appears, modules need the new core
    $names = @(@($names | Where-Object { $studioNames -contains $_ }) + @($names | Where-Object { $_ -eq "PluginYG2" }) + @($names | Where-Object { $studioNames -notcontains $_ -and $_ -ne "PluginYG2" }) | Select-Object -Unique)

    if ($status.openInEditor -and -not $DryRun) {
        return [pscustomobject][ordered]@{ project = $path; ok = $false; code = 4
            error = "The project is open in an editor: close it, or update there - YG.Insides.YG2CliYG.Run(""update"") through unity command / Tools/YG2/Platforms" }
    }

    # The core itself may be updated in the same call
    if ($names -notcontains "PluginYG2") {
        $old = @(Get-StudioManifest | Where-Object { $names -contains $_.name } | ForEach-Object { Get-CoreProblem $_ $status.core } | Where-Object { $_ })
        if ($old.Count -gt 0 -and -not $Force) {
            return [pscustomobject][ordered]@{ project = $path; ok = $false; code = 4
                error = "$($old -join '; '): the project would not compile. Update the core first with the user's consent (update PluginYG2 ...), or -Force" }
        }
    }

    $plans = @(); $rows = @()
    try {
        foreach ($name in $names) { $plans += Get-UpdatePlan $path $name }

        $blocked = @($plans | Where-Object { $_.uncommitted.Count -gt 0 -or $_.projectEditsLost.Count -gt 0 })
        $apply = -not $DryRun -and ($blocked.Count -eq 0 -or $Force)
        foreach ($plan in $plans) {
            $row = $plan | Select-Object name, from, to, added, changed, removed, projectFilesKept, projectEditsLost, uncommitted, comparedWithOldPackage, backup
            if ($apply) { $row.backup = Install-Plan $path $plan }
            $rows += $row
        }
    }
    finally { foreach ($plan in $plans) { Remove-Item -LiteralPath $plan.package.dir -Recurse -Force -ErrorAction SilentlyContinue } }

    $answer = [ordered]@{ project = $path; ok = ($DryRun -or $apply); result = $(if ($apply) { "updated" } elseif ($DryRun) { "plan, nothing changed" } else { "refused" }); packages = $rows }
    if (-not $answer.ok) {
        $answer.code = 4
        $answer.error = "The update would overwrite project edits (projectEditsLost) or uncommitted files (uncommitted): $(($blocked | ForEach-Object { $_.name }) -join ', '). Commit them, move the edits to the platform package, then repeat with -Force"
    }
    elseif ($apply) { $answer.next = "check that it compiles: YG2.ps1 check -Project ""$path"" (Unity imports the new files); undo: git, or the backup folder" }
    return [pscustomobject]$answer
}

# ---------------------------------------------------------------- startup dialogs of the editor

function Initialize-Windows {
    if ('YG2Cli.Windows' -as [type]) { return }
    Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
namespace YG2Cli {
public static class Windows {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    static string Text(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
    static string Class(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }

    // Visible windows of the process: "handle<TAB>class<TAB>title"
    public static string[] List(uint pid) {
        var found = new List<string>();
        EnumWindows((h, l) => {
            uint p; GetWindowThreadProcessId(h, out p);
            if (p == pid && IsWindowVisible(h)) found.Add(h.ToInt64() + "\t" + Class(h) + "\t" + Text(h));
            return true;
        }, IntPtr.Zero);
        return found.ToArray();
    }

    // WM_COMMAND of the button goes to the dialog: no focus, mouse or keyboard
    public static bool Click(long dialog, string button) {
        bool clicked = false;
        EnumChildWindows(new IntPtr(dialog), (c, l) => {
            if (!string.Equals(Text(c).Replace("&", ""), button, StringComparison.OrdinalIgnoreCase)) return true;
            clicked = PostMessage(new IntPtr(dialog), 0x0111, (IntPtr)GetDlgCtrlID(c), c);
            return false;
        }, IntPtr.Zero);
        return clicked;
    }
}
}
'@
}

# The editor of exactly this project: no asset import workers, no batchmode
function Get-EditorProcess([string]$path) {
    $pattern = '-projectpath\s+"?' + [regex]::Escape($path).Replace('\\', '[\\/]') + '[\\/]?("|\s|$)'
    return Get-CimInstance Win32_Process -Filter "Name='Unity.exe'" | Where-Object { $_.CommandLine -match $pattern -and $_.CommandLine -notmatch 'AssetImportWorker|-batchmode' } | Select-Object -First 1
}

$startupDialogs = [ordered]@{ 'Enter Safe Mode?' = 'Ignore'; 'Recovering Scene Backups' = 'No' }

# Until the main window has been open for 10 seconds without dialogs, or the time is over
function Invoke-StartupDialogs([string]$path, [int]$seconds) {
    Initialize-Windows
    $until = (Get-Date).AddSeconds($seconds)
    $clicked = @(); $handled = @{}; $ready = $null; $editor = $null; $unknown = @()
    while ((Get-Date) -lt $until) {
        if (-not $editor -or -not (Get-Process -Id $editor.ProcessId -ErrorAction SilentlyContinue)) { $editor = Get-EditorProcess $path; $ready = $null }
        $main = $false; $unknown = @()
        if ($editor) {
            foreach ($w in [YG2Cli.Windows]::List($editor.ProcessId)) {
                $h, $class, $title = $w -split "`t", 3
                if ($startupDialogs.Contains($title)) {
                    $button = $startupDialogs[$title]
                    if (-not $handled[$h] -and [YG2Cli.Windows]::Click([long]$h, $button)) { $handled[$h] = $true; $clicked += "$title -> $button" }
                    $unknown += $title
                }
                elseif ($class -eq '#32770' -and $title -and $title -notmatch '^(Unity( [\d.]+\w*)?$|Importing|Hold on|Loading|Opening)') { $unknown += $title }
                elseif ($class -eq 'UnityContainerWndClass' -and $title -match ' - Unity ') { $main = $true }
            }
        }
        if ($main -and $unknown.Count -eq 0) { if (-not $ready) { $ready = Get-Date }; if (((Get-Date) - $ready).TotalSeconds -ge 10) { break } } else { $ready = $null }
        Start-Sleep -Milliseconds 700
    }
    $answer = [ordered]@{ project = $path; ok = [bool]$ready; processId = $(if ($editor) { $editor.ProcessId } else { $null }); clicked = $clicked }
    if ($clicked.Count -gt 0) { $answer.tellUser = "Startup dialogs appeared and were answered without Safe Mode / without scene recovery" }
    if (-not $ready) {
        $answer.error = if (-not $editor) { "No open editor of this project" } elseif ($unknown.Count -gt 0) { "A dialog is waiting in the editor: $(($unknown | Select-Object -Unique) -join '; ')" } else { "The main window did not appear in $seconds s, the editor is still starting: repeat 'dialogs'" }
    }
    return [pscustomobject]$answer
}

function Open-Editor([string]$path) {
    if (Test-ProjectOpen $path) { return [pscustomobject][ordered]@{ project = $path; ok = $false; code = 4; error = "The project is already open. Dialogs of an editor opened by the user are left to the user" } }
    $unity = Join-Path $UnityRoot "$(Get-UnityVersion $path)\Editor\Unity.exe"
    if (-not (Test-Path $unity)) { Stop-Cli 3 "Unity $(Get-UnityVersion $path) is not installed ($unity)" }
    $null = Start-Process -FilePath $unity -ArgumentList @("-projectPath", "`"$path`"") -PassThru -WindowStyle Minimized
    return Invoke-StartupDialogs $path $(if ($PSCmdlet.MyInvocation.BoundParameters.ContainsKey('TimeoutMinutes')) { $TimeoutMinutes * 60 } else { 900 })
}

# ---------------------------------------------------------------- commands inside Unity

function Invoke-Unity([string]$path, [string[]]$extra, [string]$log) {
    $unity = Join-Path $UnityRoot "$(Get-UnityVersion $path)\Editor\Unity.exe"
    if (-not (Test-Path $unity)) { Stop-Cli 3 "Unity $(Get-UnityVersion $path) is not installed ($unity)" }
    $list = @("-batchmode", "-nographics", "-projectPath", "`"$path`"", "-logFile", "`"$log`"") + $extra
    $p = Start-Process -FilePath $unity -ArgumentList $list -PassThru -WindowStyle Hidden
    $null = $p.Handle
    if (-not $p.WaitForExit($TimeoutMinutes * 60 * 1000)) { $p.Kill(); return -1 }
    return $p.ExitCode
}

function Get-LogErrors([string]$log) {
    if (-not (Test-Path $log)) { return @() }
    return @(Select-String -Path $log -Pattern 'error CS\d+|BuildFailedException|\[(Platforms|Installer)\].*(not|fail|error)|Multiple Unity instances|Aborting batchmode' -Encoding UTF8 |
        ForEach-Object { $_.Line.Trim() } |
        # The first compilation after a package was removed still lists its files, the next one is clean
        Where-Object { $_ -notmatch 'CS2001.*PackageCache' } | Select-Object -Unique -First 20)
}

# "settings set A.b 'two words'" -> tab separated arguments
function Split-CommandLine([string]$line) {
    return @([regex]::Matches($line, '''([^'']*)''|"([^"]*)"|(\S+)') | ForEach-Object { if ($_.Groups[1].Success) { $_.Groups[1].Value } elseif ($_.Groups[2].Success) { $_.Groups[2].Value } else { $_.Groups[3].Value } })
}

function Invoke-InProject([string]$path, [object[]]$commands) {
    $installer = Read-Version (Join-Path $path "Assets\PluginYourGames\Modules\Installer\Version.txt")
    if (-not $installer -or (Test-Newer "1.017" $installer $false)) {
        return [pscustomobject][ordered]@{ project = $path; ok = $false; error = "Installer 1.017+ is needed for this command (installed: $installer). Run: YG2.ps1 update Installer -Project ""$path""" }
    }

    if (Test-ProjectOpen $path) { return Invoke-InOpenEditor $path $commands }

    $name = (Split-Path $path -Leaf) -replace '[^A-Za-z0-9_-]+', '_'
    $log = Join-Path $tempRoot "$name.log"
    $result = Join-Path $path "Logs\YG2Cli.json"
    Remove-Item $result -ErrorAction SilentlyContinue
    $active = if ($Platform) { $Platform } else { Get-ActivePlatform $path }
    $extra = @("-buildTarget", $(if ($active -eq "AdjustAndApplovin") { "Android" } else { "WebGL" }))
    if ($Platform) { $extra += @("-ygPlatform", $Platform) }

    if ($commands[0][0] -eq "install") {
        $extra += "-ygInstall"
        if ($commands[0].Count -gt 1) { $extra += (@($commands[0] | Select-Object -Skip 1) -join ',') }
        $code = Invoke-Unity $path $extra $log
    }
    else {
        $file = Join-Path $tempRoot "$name.commands.txt"
        [IO.File]::WriteAllLines($file, [string[]]@($commands | ForEach-Object { ($_ | ForEach-Object { $_ -replace "[`t`r`n]", ' ' }) -join "`t" }), $utf8)
        $extra += @("-quit", "-executeMethod", "YG.Insides.YG2CliYG.RunFromCommandLine", "-ygCommands", "`"$file`"")
        $code = Invoke-Unity $path $extra $log
        # 2 - the platform or define symbols changed, the new code is compiled by the next start
        for ($i = 0; $code -eq 2 -and $i -lt 3; $i++) { $code = Invoke-Unity $path $extra $log }
    }

    $answer = [ordered]@{ project = $path; ok = ($code -eq 0); exitCode = $code; log = $log }
    if (Test-Path $result) { $answer.results = @([IO.File]::ReadAllText($result) | ConvertFrom-Json | ForEach-Object { $_ }) }
    if ($code -ne 0) {
        if ($code -eq 3) { $answer.error = "platform '$Platform' is not in the project" }
        elseif ($code -eq -1) { $answer.error = "timeout $TimeoutMinutes min" }
        elseif (-not $answer.results) { $answer.error = "Unity did not execute the commands (compile errors or a failed start), see logErrors" }
        $answer.logErrors = @(Get-LogErrors $log)
    }
    return [pscustomobject]$answer
}

# The editor answers only after its start, compilation and domain reloads
function Wait-OpenEditor([string]$path, [int]$seconds = 300) {
    $until = (Get-Date).AddSeconds($seconds)
    $old = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"
    try {
        while ((Get-Date) -lt $until) {
            $out = (& unity command --project-path $path --json --no-banner --non-interactive editor status 2>&1 | Out-String)
            if ($out -match '"status"\s*:\s*"ready"' -and $out -match '"compiling"\s*:\s*false') { return $true }
            Start-Sleep -Seconds 3
        }
        return $false
    }
    finally { $ErrorActionPreference = $old }
}

function Invoke-InOpenEditor([string]$path, [object[]]$commands) {
    $manual = "The project is open in an editor. Close it, or run in it: YG.Insides.YG2CliYG.Run(""$($commands[0] -join '", "')"")"
    if (-not (Select-String -Path (Join-Path $path "Packages\manifest.json") -Pattern 'com\.unity\.pipeline' -Quiet) -or -not (Get-Command unity -ErrorAction SilentlyContinue)) {
        return [pscustomobject][ordered]@{ project = $path; ok = $false; error = "$manual (no com.unity.pipeline in the project or no Unity CLI)" }
    }
    if ($Platform) { $commands = @(, @("switch", $Platform)) + $commands }
    $results = @(); $ok = $true
    foreach ($c in $commands) {
        if (-not (Wait-OpenEditor $path)) {
            return [pscustomobject][ordered]@{ project = $path; ok = $false; results = $results; error = "The open editor did not become ready in 5 minutes: compile errors, Safe Mode or a dialog window in it (an editor started by the agent: YG2.ps1 dialogs)" }
        }
        $literals = @($c | ForEach-Object { '"' + $_.Replace('\', '\\').Replace('"', '\"') + '"' }) -join ', '
        $code = "return System.Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(YG.Insides.YG2CliYG.Run($literals)));"
        # A file instead of an argument: Windows PowerShell loses quotes in native arguments
        $file = Join-Path $tempRoot ("eval_" + [Guid]::NewGuid().ToString("N") + ".cs")
        [IO.File]::WriteAllText($file, $code, $utf8)
        # Continue, not SilentlyContinue: Windows PowerShell would drop the text of the CLI errors
        $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
        # com.unity.pipeline 1.x: script eval --file; 0.x: script eval_file --file. A rejected call has not run anything
        foreach ($eval in "eval", "eval_file") {
            $out = (& unity command --project-path $path --json --no-banner --non-interactive script $eval --file $file 2>&1 | ForEach-Object { "$_" }) -join "`n"
            if ($out -notmatch 'INVALID_COMMAND_ARGS|COMMAND_NOT_FOUND|No command named') { break }
        }
        $ErrorActionPreference = $old
        Remove-Item $file -ErrorAction SilentlyContinue
        $found = [regex]::Match($out, '"(eyJ|ewo|ewog)[A-Za-z0-9+/=]{20,}"')
        if (-not $found.Success) { return [pscustomobject][ordered]@{ project = $path; ok = $false; results = $results; error = "$manual. Unity CLI answer: $($out.Trim())" } }
        $answer = $utf8.GetString([Convert]::FromBase64String($found.Value.Trim('"'))) | ConvertFrom-Json
        $results += $answer
        if (-not $answer.ok) { $ok = $false; break }
    }
    return [pscustomobject][ordered]@{ project = $path; ok = $ok; openEditor = $true; results = $results }
}

# ---------------------------------------------------------------- output

function Write-Answers([object[]]$answers) {
    if ($Json) { [Console]::Out.WriteLine((ConvertTo-Json -InputObject @($answers) -Depth 12)); return }
    foreach ($a in $answers) { Write-Host "== $($a.project)" -ForegroundColor Cyan; Write-Host (ConvertTo-Json -InputObject ($a | Select-Object * -ExcludeProperty project) -Depth 12) }
}

function Write-Status([object[]]$list) {
    if ($Json) { Write-Answers $list; return }
    $list | ForEach-Object {
        [pscustomobject][ordered]@{ Project = (Split-Path $_.project -Leaf); Unity = $_.unity; Core = $_.core; Platform = $_.platform
            Open = $_.openInEditor; Update = ($_.suggestUpdate -join '; '); Other = ($_.otherUpdates -join '; '); YG2 = ($_.yg2Updates -join '; ') }
    } | Format-List | Out-String -Width 220 | Write-Host
}

# ---------------------------------------------------------------- commands

if ($Command -eq "help-script") { Get-Help $PSCommandPath -Full | Out-String -Width 160 | Write-Host; exit 0 }
$Project = @($Project | ForEach-Object { Resolve-Project $_ })

if ($Command -eq "build") {
    if (-not $OutRoot) { Stop-Cli 3 "build needs -OutRoot <folder>" }
    $params = @{ Projects = $Project; OutRoot = $OutRoot; UnityRoot = $UnityRoot }
    if ($PSBoundParameters.ContainsKey('TimeoutMinutes')) { $params.TimeoutMinutes = $TimeoutMinutes }
    if ($Arguments.Count -gt 0) { $params.Targets = $Arguments }
    if ($RestorePlatform) { $params.RestorePlatform = $true }
    if ($Json) {
        & (Join-Path $PSScriptRoot "YG2Build.ps1") @params 6>$null | Out-Null
        $code = $LASTEXITCODE
        [Console]::Out.WriteLine([IO.File]::ReadAllText((Join-Path $OutRoot "_results.json")))
        exit $code
    }
    & (Join-Path $PSScriptRoot "YG2Build.ps1") @params
    exit $LASTEXITCODE
}

$answers = @()
foreach ($path in $Project) {
    try {
        switch ($Command) {
            "status" { $answers += Get-ProjectStatus $path }
            "update" { $answers += Invoke-Update $path }
            "run" {
                if ($Arguments.Count -eq 0) { Stop-Cli 3 "run needs commands in quotes" }
                $answers += Invoke-InProject $path @($Arguments | ForEach-Object { , @(Split-CommandLine $_) })
            }
            "open" { $answers += Open-Editor $path }
            "dialogs" { $answers += Invoke-StartupDialogs $path $(if ($Arguments.Count -gt 0) { [int]$Arguments[0] } else { 60 }) }
            "switch" {
                if ($Arguments.Count -ne 1) { Stop-Cli 3 "switch <platform>" }
                $Platform = $Arguments[0]
                $answers += Invoke-InProject $path @(, @("status"))
            }
            { $_ -in "install", "check", "apply", "settings", "packages", "platform", "remove", "help" } { $answers += Invoke-InProject $path @(, (@($Command) + $Arguments)) }
            default { Stop-Cli 3 "Unknown command '$Command'. Run YG2.ps1 without arguments for help" }
        }
    }
    catch { $answers += [pscustomobject][ordered]@{ project = $path; ok = $false; error = $_.Exception.Message } }
}

if ($Command -eq "status") { Write-Status $answers; exit 0 }
Write-Answers $answers
$failed = @($answers | Where-Object { -not $_.ok })
if ($failed.Count -eq 0) { exit 0 }
if ($failed[0].PSObject.Properties['code']) { exit $failed[0].code }
exit 1
