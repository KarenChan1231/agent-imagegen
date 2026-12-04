param(
    [switch]$Update, [switch]$Open, [switch]$Float, [switch]$Popup,
    [string]$Session, [switch]$SkillOnly, [string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot 'skills\artclaw-imagegen'
$manifest = Get-Content -Raw -LiteralPath (Join-Path $projectRoot '.codex-plugin\plugin.json') -Encoding UTF8 | ConvertFrom-Json
if ($manifest.name -ne 'artclaw-imagegen' -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid ArtClaw manifest' }
$version = [version]$manifest.version
$codexRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$codexRoot = [IO.Path]::GetFullPath($codexRoot)
$installRoot = Join-Path $codexRoot 'artclaw-updates'
$skillsRoot = Join-Path $codexRoot 'skills'
$destination = Join-Path $skillsRoot 'artclaw-imagegen'
$destinationData = Join-Path $destination 'data'
$dataDirectory = if ($env:ARTCLAW_CODEX_DATA) { [IO.Path]::GetFullPath($env:ARTCLAW_CODEX_DATA) } else { $destinationData }
New-Item -ItemType Directory -Path $installRoot,$skillsRoot -Force | Out-Null
$lock = [IO.File]::Open((Join-Path $installRoot 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$slot = Join-Path $installRoot ('version-' + $version + '-' + [guid]::NewGuid().ToString('N'))
$candidate = Join-Path $slot 'skill'
$marketplaceRoot = Join-Path $slot 'marketplace'
$marketplaceFile = Join-Path $marketplaceRoot '.agents\plugins\marketplace.json'
$oldMarket = $null
$oldVersion = $null
$oldMoved = $false
$newMoved = $false
$dataMoved = $false
$marketTouched = $false
$oldStopped = $false
$backup = $null
$restart = ''
$hadOld = Test-Path -LiteralPath $destination

function Use-Codex([string[]]$Arguments) {
    $output = & codex @Arguments
    if ($LASTEXITCODE -ne 0) { throw ('Codex command failed: ' + ($Arguments -join ' ')) }
    return $output
}
function Use-Bridge([string]$Root, [string[]]$Arguments) {
    $output = & node (Join-Path $Root 'scripts\bridge.mjs') @Arguments
    if ($LASTEXITCODE -ne 0) { throw ('ArtClaw command failed: ' + $Arguments[0]) }
    return $output
}
function Copy-Skill([string]$To) {
    New-Item -ItemType Directory -Path $To -Force | Out-Null
    foreach ($entry in @('SKILL.md','agents','scripts','assets','references')) {
        Copy-Item -LiteralPath (Join-Path $source $entry) -Destination $To -Recurse
    }
}
function Wait-Exit([int]$ProcessId) {
    if ($ProcessId -le 0) { return }
    $running = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($running -and -not $running.WaitForExit(8000)) { throw "Old ArtClaw process still running: $ProcessId" }
}
function Get-Runtime([string]$Name) {
    $file = Join-Path $dataDirectory $Name
    if (Test-Path -LiteralPath $file) {
        return Get-Content -Raw -LiteralPath $file -Encoding UTF8 | ConvertFrom-Json
    }
}
function Stop-ArtClaw([string]$Root) {
    $floating = Get-Runtime 'floating-runtime.json'
    $backend = Get-Runtime 'runtime.json'
    Use-Bridge $Root @('float-stop') | Out-Null
    if ($floating -and $floating.pid -and (Get-Process -Id $floating.pid -ErrorAction SilentlyContinue).ProcessName -eq 'ArtClawFloating') {
        Wait-Exit $floating.pid
    }
    $stopped = Use-Bridge $Root @('stop') | ConvertFrom-Json
    if ($stopped.stopped -and $backend) { Wait-Exit $backend.pid }
}

try {
    if (-not $SkillOnly) {
        $marketplaces = Use-Codex @('plugin','marketplace','list','--json') | ConvertFrom-Json
        $oldMarket = $marketplaces.marketplaces | Where-Object { $_.name -eq 'artclaw-local' } | Select-Object -First 1
    }
    if ($hadOld) {
        if (-not $Update) { throw 'ArtClaw is already installed. Use -Update.' }
        $marker = Join-Path $destination 'installed-version.json'
        if (Test-Path -LiteralPath $marker) {
            $oldVersion = (Get-Content -Raw -LiteralPath $marker -Encoding UTF8 | ConvertFrom-Json).version
        } elseif ($oldMarket) {
            $oldManifest = Join-Path $oldMarket.root 'plugins\artclaw-imagegen\.codex-plugin\plugin.json'
            if (Test-Path -LiteralPath $oldManifest) {
                $oldVersion = (Get-Content -Raw -LiteralPath $oldManifest -Encoding UTF8 | ConvertFrom-Json).version
            }
        }
        if (-not $oldVersion) {
            $oldVersion = (Get-Runtime 'runtime.json').version
        }
        if (-not $oldVersion) {
            $oldServer = Get-Content -Raw -LiteralPath (Join-Path $destination 'scripts\server.mjs') -Encoding UTF8
            $oldVersion = [regex]::Match($oldServer, "version: '(\d+\.\d+\.\d+)'").Groups[1].Value
        }
        if ($oldVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Could not determine installed ArtClaw version' }
        if ($ExpectedVersion -and $oldVersion -ne $ExpectedVersion) { throw 'Installed version changed. Check for updates again.' }
        if ($version -le [version]$oldVersion) {
            if ($version -lt [version]$oldVersion) { throw 'ArtClaw downgrade is not allowed' }
            Write-Output (@{version=$oldVersion; applied=$false} | ConvertTo-Json -Compress)
            return
        }
    } elseif ($ExpectedVersion) { throw 'Could not find the old installation' }

    Copy-Skill $candidate
    foreach ($required in @('assets\app.js','assets\native\ArtClawFloating.exe','scripts\bridge.mjs','scripts\mcp-server.mjs')) {
        if (-not (Test-Path -LiteralPath (Join-Path $candidate $required) -PathType Leaf)) { throw "Missing package file: $required" }
    }
    $installedVersion = @{version=$manifest.version}
    if ($hadOld -and -not $SkillOnly) { $installedVersion.previousVersion = $oldVersion }
    $installedVersion | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $candidate 'installed-version.json') -Encoding ASCII
    if (-not $SkillOnly) {
        $pluginRoot = Join-Path $marketplaceRoot 'plugins\artclaw-imagegen'
        New-Item -ItemType Directory -Path (Split-Path -Parent $marketplaceFile),$pluginRoot -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'local-marketplace.json') -Destination $marketplaceFile
        foreach ($entry in @('.codex-plugin','assets','hooks','.mcp.json','README.md','LICENSE','NOTICE')) {
            Copy-Item -LiteralPath (Join-Path $projectRoot $entry) -Destination $pluginRoot -Recurse
        }
        Copy-Skill (Join-Path $pluginRoot 'skills\artclaw-imagegen')
        $mcpFile = Join-Path $pluginRoot '.mcp.json'
        $mcpConfig = Get-Content -Raw -LiteralPath $mcpFile -Encoding UTF8 | ConvertFrom-Json
        $mcp = $mcpConfig.mcpServers.'artclaw-controls'
        $mcp.args = @((Join-Path $destination 'scripts\mcp-server.mjs'))
        $mcp | Add-Member -MemberType NoteProperty -Name env -Value @{ ARTCLAW_CODEX_DATA = $dataDirectory } -Force
        [IO.File]::WriteAllText($mcpFile, ($mcpConfig | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
    }

    if ($hadOld) {
        $running = Get-Runtime 'floating-runtime.json'
        if ($running -and $running.pid -and (Get-Process -Id $running.pid -ErrorAction SilentlyContinue).ProcessName -eq 'ArtClawFloating') {
            $restart = if ($running.presentation -eq 'popup') { 'popup' } else { 'float' }
        }
        if (-not $Session) { $Session = (Get-Runtime 'floating-control.json').session }
        $backupRoot = Join-Path $installRoot ('.backup\' + $oldVersion)
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        $backup = Join-Path $backupRoot 'skill'
        if (Test-Path -LiteralPath $backup) { $backup = Join-Path $backupRoot ('skill-' + [guid]::NewGuid().ToString('N')) }
        $oldStopped = $true
        Stop-ArtClaw $destination
        [IO.Directory]::Move($destination, $backup)
        $oldMoved = $true
        if ($oldMarket) {
            @{root=$oldMarket.root} | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $backupRoot 'marketplace.json') -Encoding UTF8
        }
        if (Test-Path -LiteralPath (Join-Path $backup 'data')) {
            [IO.Directory]::Move((Join-Path $backup 'data'), (Join-Path $candidate 'data'))
            $dataMoved = $true
        }
    }
    [IO.Directory]::Move($candidate, $destination)
    $newMoved = $true
    $profileArgs = @('profile','--initialize')
    if ($Session) { $profileArgs += @('--seed-from',$Session) }
    Use-Bridge $destination $profileArgs | Out-Null
    if (-not $SkillOnly) {
        $marketTouched = $true
        if ($oldMarket) { Use-Codex @('plugin','marketplace','remove','artclaw-local') | Out-Null }
        Use-Codex @('plugin','marketplace','add',$marketplaceRoot,'--json') | Out-Null
        $registration = Use-Codex @('plugin','add','artclaw-imagegen@artclaw-local','--json') | ConvertFrom-Json
        if ($registration.version -ne $manifest.version) { throw 'Codex registered a different version' }
        $verified = & node (Join-Path $PSScriptRoot 'verify-host.mjs') --marketplace $marketplaceFile
        if ($LASTEXITCODE -ne 0) { throw 'Codex could not discover the installed hooks and control MCP' }
        $verified
    }
    if ($Popup) { Use-Bridge $destination @('popup') | Out-Null }
    if ($Float) {
        $floatArgs = @('float')
        if ($installedVersion.previousVersion) { $floatArgs += '--expand' }
        Use-Bridge $destination $floatArgs | Out-Null
    }
    if ($Open) { Use-Bridge $destination @('open') | Out-Null }
    @{version=$manifest.version; applied=$true; marketplace=$marketplaceFile; backup=$backup} | ConvertTo-Json -Compress
} catch {
    $failure = $_
    try {
        if ($newMoved) {
            Stop-ArtClaw $destination
            [IO.Directory]::Move($destination, $candidate)
        }
        if ($dataMoved) { [IO.Directory]::Move((Join-Path $candidate 'data'), (Join-Path $backup 'data')) }
        if ($oldMoved) { [IO.Directory]::Move($backup, $destination) }
        if ($marketTouched) {
            $currentMarkets = Use-Codex @('plugin','marketplace','list','--json') | ConvertFrom-Json
            $currentMarket = $currentMarkets.marketplaces | Where-Object { $_.name -eq 'artclaw-local' } | Select-Object -First 1
            if ($currentMarket -and $currentMarket.root -eq $marketplaceRoot) {
                Use-Codex @('plugin','marketplace','remove','artclaw-local') | Out-Null
            }
            if ($oldMarket) {
                Use-Codex @('plugin','marketplace','add',$oldMarket.root,'--json') | Out-Null
                Use-Codex @('plugin','add','artclaw-imagegen@artclaw-local','--json') | Out-Null
            }
        }
        if ($oldStopped -and $restart) { Use-Bridge $destination @($restart) | Out-Null }
    } catch {
        throw ('Install failed: ' + $failure.Exception.Message + ' | Restore failed: ' + $_.Exception.Message + ' | Backup: ' + $backup)
    }
    throw $failure
} finally {
    $lock.Dispose()
}
