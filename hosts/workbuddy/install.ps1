param(
    [string]$Workspace = '',
    [string]$WorkBuddyRoot = '',
    [string]$HomeDir = '',
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'

# One-shot installer for the WorkBuddy host of Agent Imagegen.
# Run from the unpacked hosts/workbuddy directory:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Workspace 'D:\my\workspace'
#
# It performs the three copies from INSTALL-FOR-AGENT.md, rewrites the two
# bridge-service.json files to the same workspace, and merges exactly one
# UserPromptSubmit hook. It never touches ~/.workbuddy/mcp.json, credentials,
# or any hook other than UserPromptSubmit. Existing files are backed up first.

$hostDir = $PSScriptRoot
$manifest = Get-Content -Raw -LiteralPath (Join-Path $hostDir 'package.json') -Encoding UTF8 | ConvertFrom-Json
$version = [string]$manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version in package.json' }
if ($manifest.name -ne '@local/agent-imagegen-workbuddy') { throw 'Unexpected package identity' }
foreach ($required in @(
    'extension\extension.json', 'extension\distribution.json', 'extension\bridge-service.json',
    'extension\server\index.cjs', 'skills\agent-imagegen\SKILL.md',
    'skills\agent-imagegen\scripts\inject-prompt.cmd',
    'skills\agent-imagegen\scripts\observe-tool.cmd',
    'skills\agent-imagegen\scripts\observe-tool.mjs',
    'skills\agent-imagegen\assets\hooks\UserPromptSubmit.settings.json',
    'skills\agent-imagegen\assets\hooks\PostToolUse.settings.json',
    'skills\agent-imagegen\assets\extension\bridge-service.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $hostDir $required) -PathType Leaf)) {
        throw "Missing package file: $required"
    }
}
$extManifest = Get-Content -Raw -LiteralPath (Join-Path $hostDir 'extension\extension.json') -Encoding UTF8 | ConvertFrom-Json
$distManifest = Get-Content -Raw -LiteralPath (Join-Path $hostDir 'extension\distribution.json') -Encoding UTF8 | ConvertFrom-Json
if ($extManifest.id -ne 'agent-imagegen' -or $distManifest.extensionId -ne 'agent-imagegen' -or
    $extManifest.version -ne $version -or $distManifest.version -ne $version) {
    throw 'Manifest identity or version mismatch'
}

if (-not $Workspace) { $Workspace = (Get-Location).Path }
$Workspace = [IO.Path]::GetFullPath($Workspace)
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { throw "Workspace does not exist: $Workspace" }
$wbHome = if ($HomeDir) { [IO.Path]::GetFullPath($HomeDir) } else { $env:USERPROFILE }
$skillRoot = Join-Path $wbHome '.workbuddy\skills\agent-imagegen'
$settingsFile = Join-Path $wbHome '.workbuddy\settings.json'
$mcpFile = Join-Path $wbHome '.workbuddy\mcp.json'
$workbuddyHome = if ($WorkBuddyRoot) { [IO.Path]::GetFullPath($WorkBuddyRoot) } else { Join-Path $env:LOCALAPPDATA 'Programs\WorkBuddy' }

# Two known layouts: versions/<v>/resources/... and resources/... directly.
$extensionRoot = ''
$extensionsDir = ''
if (Test-Path -LiteralPath (Join-Path $workbuddyHome 'versions') -PathType Container) {
    $versions = Get-ChildItem -LiteralPath (Join-Path $workbuddyHome 'versions') -Directory |
        Sort-Object Name -Descending
    foreach ($v in $versions) {
        $candidate = Join-Path $v.FullName 'resources\app.asar.unpacked\resources\extensions'
        if (Test-Path -LiteralPath $candidate -PathType Container) { $extensionsDir = $candidate; break }
    }
}
if (-not $extensionsDir) {
    $candidate = Join-Path $workbuddyHome 'resources\app.asar.unpacked\resources\extensions'
    if (Test-Path -LiteralPath $candidate -PathType Container) { $extensionsDir = $candidate }
}
if (-not $extensionsDir) { throw "Cannot find WorkBuddy extensions directory under: $workbuddyHome" }
$extensionRoot = Join-Path $extensionsDir 'agent-imagegen'

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $Workspace "agent-imagegen\install-backup\$version-$stamp"
$treeBackups = @{}   # destination -> backup path (extension / skill / settings)
$treeOrder = New-Object System.Collections.Generic.List[string]

function Backup-And-Replace([string]$From, [string]$To, [string]$BackupName) {
    $backup = Join-Path $backupRoot $BackupName
    if (Test-Path -LiteralPath $To) {
        if ($DryRun) { Write-Output "DRYRUN backup $To -> $backup" }
        else {
            New-Item -ItemType Directory -Path (Split-Path -Parent $backup) -Force | Out-Null
            Copy-Item -LiteralPath $To -Destination $backup -Recurse -Force
        }
    }
    if ($DryRun) { Write-Output "DRYRUN copy $From -> $To"; return }
    New-Item -ItemType Directory -Path (Split-Path -Parent $To) -Force | Out-Null
    # Copy-Item -Recurse into an EXISTING directory nests a second copy inside
    # it (extension/extension/…). Remove the backed-up target first so the
    # replacement lands at the exact directory name the extension id expects.
    if (Test-Path -LiteralPath $To) {
        Remove-Item -LiteralPath $To -Recurse -Force -Confirm:$false
    }
    Copy-Item -LiteralPath $From -Destination $To -Recurse -Force
    if (Test-Path -LiteralPath $backup) {
        $script:treeBackups[$To] = $backup
        $script:treeOrder.Add($To)
    }
}

function Set-Workspace([string]$ConfigFile) {
    if (-not (Test-Path -LiteralPath $ConfigFile -PathType Leaf)) { throw "Missing bridge-service.json: $ConfigFile" }
    $cfg = Get-Content -Raw -LiteralPath $ConfigFile -Encoding UTF8 | ConvertFrom-Json
    $cfg.workspace = $Workspace
    $cfg.nodeExe = ''
    if ($DryRun) { Write-Output "DRYRUN workspace $ConfigFile -> $Workspace"; return }
    [IO.File]::WriteAllText($ConfigFile, ($cfg | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
}

try {
    if (-not $DryRun) { New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null }

    Backup-And-Replace (Join-Path $hostDir 'extension') $extensionRoot 'extension'
    Backup-And-Replace (Join-Path $hostDir 'skills\agent-imagegen') $skillRoot 'skill'

    Set-Workspace (Join-Path $extensionRoot 'bridge-service.json')
    Set-Workspace (Join-Path $skillRoot 'assets\extension\bridge-service.json')

    # The state directory must exist on a fresh install: the injection logger
    # and panel both write into it.
    if (-not $DryRun) { New-Item -ItemType Directory -Path (Join-Path $Workspace 'agent-imagegen') -Force | Out-Null }

    # Merge only our two hook arrays. Keep every other hook and top-level key.
    $hookPairs = @(
        @{ Name = 'UserPromptSubmit'; Template = 'UserPromptSubmit.settings.json' },
        @{ Name = 'PostToolUse'; Template = 'PostToolUse.settings.json' }
    )
    $entries = @{}
    foreach ($pair in $hookPairs) {
        $tpl = Get-Content -Raw -LiteralPath (Join-Path $hostDir ('skills\agent-imagegen\assets\hooks\' + $pair.Template)) -Encoding UTF8 | ConvertFrom-Json
        $entry = $tpl.hooks.($pair.Name)[0]
        foreach ($h in $entry.hooks) {
            $h.command = $h.command.Replace('%USERPROFILE%', $wbHome)
            if ($h.PSObject.Properties['_note']) { $h.PSObject.Properties.Remove('_note') }
        }
        $entries[$pair.Name] = $entry
    }
    if (Test-Path -LiteralPath $settingsFile -PathType Leaf) {
        $settings = Get-Content -Raw -LiteralPath $settingsFile -Encoding UTF8 | ConvertFrom-Json
        if (-not $DryRun) {
            Copy-Item -LiteralPath $settingsFile -Destination (Join-Path $backupRoot 'settings.json') -Force
            $script:treeBackups[$settingsFile] = Join-Path $backupRoot 'settings.json'
            $script:treeOrder.Add($settingsFile)
        }
        if (-not $settings.hooks) { $settings | Add-Member -MemberType NoteProperty -Name hooks -Value ([pscustomobject]@{}) -Force }
        foreach ($pair in $hookPairs) {
            $kept = @()
            $existing = $settings.hooks.($pair.Name)
            if ($existing) {
                foreach ($g in $existing) {
                    if (-not ((ConvertTo-Json -Depth 20 -Compress $g) -match 'agent-imagegen|artclaw-imagegen')) { $kept += $g }
                }
            }
            $settings.hooks | Add-Member -MemberType NoteProperty -Name ($pair.Name) -Value (@($kept) + @($entries[$pair.Name])) -Force
        }
        if (-not $DryRun) {
            [IO.File]::WriteAllText($settingsFile, ($settings | ConvertTo-Json -Depth 30), [Text.UTF8Encoding]::new($false))
        }
    } else {
        throw "settings.json not found: $settingsFile (create it before installing)"
    }

    if (-not (Test-Path -LiteralPath $mcpFile -PathType Leaf)) {
        Write-Warning "No MCP config at $mcpFile — the artclaw/mori connections must be set up separately."
    }

    $legacyExt = Join-Path $extensionsDir 'artclaw-imagegen'
    if (Test-Path -LiteralPath $legacyExt) {
        Write-Warning "Legacy extension directory still present: $legacyExt — remove it manually after verifying the new one."
    }

    @{
        version = $version
        extension = $extensionRoot
        skill = $skillRoot
        workspace = $Workspace
        backup = $backupRoot
        dryRun = [bool]$DryRun
        restartRequired = $true
    } | ConvertTo-Json -Compress
    Write-Output 'Installed. Restart WorkBuddy once: bundled extensions and UserPromptSubmit/PostToolUse hooks are scanned only at startup.'
} catch {
    $failure = $_
    if (-not $DryRun) {
        # Reverse order so settings.json is restored before the trees it refers to.
        for ($i = $treeOrder.Count - 1; $i -ge 0; $i--) {
            $target = $treeOrder[$i]
            $saved = $treeBackups[$target]
            if (-not (Test-Path -LiteralPath $saved)) { continue }
            try {
                if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force -Confirm:$false }
                Copy-Item -LiteralPath $saved -Destination $target -Recurse -Force
            } catch { Write-Warning "Restore failed for $target : $($_.Exception.Message)" }
        }
    }
    throw $failure
}
