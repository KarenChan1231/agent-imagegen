param(
    [Parameter(Mandatory=$true)][string]$Archive,
    [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $Destination) { throw 'Extraction directory already exists' }
$zip = [IO.Compression.ZipFile]::OpenRead($Archive)
try {
    $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $total = 0L
    if ($zip.Entries.Count -gt 2000) { throw 'Too many ZIP entries' }
    foreach ($entry in $zip.Entries) {
        $name = $entry.FullName.Replace('\','/').TrimEnd('/')
        if ($name -notmatch '^artclaw-imagegen(?:/[a-zA-Z0-9._-]+)*$' -or
            $name -match '(^|/)(\.{1,2}|data|node_modules|\.git|\.env[^/]*)(/|$)' -or
            $name -match '(^|/)(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\.|/|$)' -or
            $name -match '\.(?:/|$)' -or -not $paths.Add($name)) {
            throw 'Invalid or duplicate ZIP path'
        }
        if ((($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000) {
            throw 'ZIP symbolic links are not allowed'
        }
        $total += $entry.Length
        if ($total -gt 128MB) { throw 'Unpacked ZIP exceeds size limit' }
    }
    [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip, $Destination)
} finally { $zip.Dispose() }
