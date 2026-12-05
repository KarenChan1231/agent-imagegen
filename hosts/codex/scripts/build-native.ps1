$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$skillRoot = Join-Path $projectRoot 'skills\agent-imagegen'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework 4.8 compiler is required.' }
$outputDirectory = Join-Path $skillRoot 'assets\native'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$referenceNames = @('WindowsBase.dll','PresentationCore.dll','PresentationFramework.dll')
$references = foreach ($name in $referenceNames) { '/reference:' + (Join-Path (Join-Path $framework 'WPF') $name) }
$references += @('/reference:System.Net.Http.dll','/reference:System.Web.Extensions.dll','/reference:System.Xaml.dll','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll')
& $compiler /nologo /target:winexe /optimize+ /platform:anycpu /utf8output @references ('/out:' + (Join-Path $outputDirectory 'ArtClawFloating.exe')) (Join-Path $skillRoot 'scripts\native\ArtClawFloating.cs') (Join-Path $skillRoot 'scripts\native\FloatingMori.cs') (Join-Path $skillRoot 'scripts\native\FloatingDsh.cs') (Join-Path $skillRoot 'scripts\native\MoriToolWindow.cs') (Join-Path $skillRoot 'scripts\native\MoriToolFields.cs') (Join-Path $skillRoot 'scripts\native\FloatingUpdate.cs')
if ($LASTEXITCODE -ne 0) { throw 'Native floating button compilation failed.' }
Write-Output 'Built native Agent ImageGen floating button'
