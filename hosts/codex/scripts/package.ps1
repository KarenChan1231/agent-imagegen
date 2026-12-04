param([string]$OutputFile)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $projectRoot 'dist'
New-Item -ItemType Directory -Path $dist -Force | Out-Null
if (-not $OutputFile) { $version = (Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version; $OutputFile = Join-Path $dist "artclaw-imagegen-codex-$version.zip" }
if (Test-Path -LiteralPath $OutputFile) { throw "文件已存在，未覆盖：$OutputFile" }
$staging = Join-Path $dist ('package-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $staging 'artclaw-imagegen'
New-Item -ItemType Directory -Path (Join-Path $bundle 'skills\artclaw-imagegen') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bundle 'scripts') -Force | Out-Null
foreach ($entry in @('.codex-plugin','assets','hooks','.mcp.json','README.md','LICENSE','NOTICE')) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $entry) -Destination $bundle -Recurse
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install.ps1') -Destination (Join-Path $bundle 'scripts')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'local-marketplace.json') -Destination (Join-Path $bundle 'scripts')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'verify-host.mjs') -Destination (Join-Path $bundle 'scripts')
foreach ($entry in @('SKILL.md','agents','scripts','assets','references')) {
    Copy-Item -LiteralPath (Join-Path $projectRoot "skills\artclaw-imagegen\$entry") -Destination (Join-Path $bundle 'skills\artclaw-imagegen') -Recurse
}
New-Item -ItemType Directory -Path (Join-Path $bundle 'hosts\codex') -Force | Out-Null
foreach ($file in @('README.md','GUIDE.md')) {
    Copy-Item -LiteralPath (Join-Path $projectRoot "hosts\codex\$file") -Destination (Join-Path $bundle 'hosts\codex')
}
$bundlePrefix = [IO.Path]::GetFullPath($bundle) + [IO.Path]::DirectorySeparatorChar
foreach ($entry in Get-ChildItem -LiteralPath $bundle -Recurse -Force) {
    $relative = $entry.FullName.Substring($bundlePrefix.Length).Replace('\','/')
    if ($relative -match '(^|/)(data|node_modules|\.git|\.env[^/]*)(/|$)|\.(pem|key)$|(^|/)(auth|runtime|floating-runtime)\.json$|(^|/)config\.toml$' -or
        ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Disallowed package entry: $relative"
    }
    if (-not $entry.PSIsContainer -and $entry.Extension -ne '.exe') {
        $content = [IO.File]::ReadAllText($entry.FullName)
        if ($content -match '(?i)[A-Z]:[/\\]+(?:Users|codex workspace|DSH Workspace|Documents and Settings)[/\\]|/(?:Users|home)/[a-zA-Z0-9_.-]+/|github_pat_[a-zA-Z0-9_]{30,}|gh[pousr]_[a-zA-Z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?im)^\s*(?:ARTCLAW_AGENT_TOKEN|MORI_MCP_TOKEN)\s*=\s*["'']?[A-Za-z0-9_-]{20,}') {
            throw "Personal path or credential in package: $relative"
        }
    }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($staging, [IO.Path]::GetFullPath($OutputFile))
Get-Item -LiteralPath $OutputFile | Select-Object FullName,Length
