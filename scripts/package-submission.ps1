#requires -Version 5.1
<#
.SYNOPSIS
  Builds a clean submission zip for NexusCRM AI.
.DESCRIPTION
  Copies source, config, tests, docs and lockfiles to staging, excluding
  dependencies, build output, git metadata, uploads, local secrets and logs.
#>
param([string]$OutputDirectory = 'submission')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outputDir = Join-Path $root $OutputDirectory
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "nexuscrm-submission-$timestamp"
$zipPath = Join-Path $outputDir "nexuscrm-ai-submission-$timestamp.zip"

New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
New-Item -ItemType Directory -Path $staging -Force | Out-Null

$excludeDirs = @(
  (Join-Path $root 'node_modules'),
  (Join-Path $root 'server\node_modules'),
  (Join-Path $root 'dist'),
  (Join-Path $root 'server\dist'),
  (Join-Path $root 'server\uploads'),
  (Join-Path $root '.git'),
  (Join-Path $root 'submission'),
  (Join-Path $root 'shipcraft'),
  (Join-Path $root '.vscode')
)
# Exclude any local audit/extraction folder created by the verification steps.
$excludeDirs += @(
  Get-ChildItem -Path $root -Directory -Filter 'acq-*' -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty FullName
)
$excludeFiles = @('*.log', '.env', '.env.local', '*.local', 'service-account*.json', 'acq-*', '*.zip', '*.tsbuildinfo')

& robocopy $root $staging /E /XD @excludeDirs /XF @excludeFiles /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }

if (-not (Test-Path (Join-Path $staging 'package.json'))) {
  throw 'staging folder is missing package.json; refusing to create an empty archive'
}

Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zipPath -CompressionLevel Optimal
Remove-Item -Recurse -Force $staging

$hash = Get-FileHash -Path $zipPath -Algorithm SHA256
Write-Output "Created: $zipPath"
Write-Output "SHA256: $($hash.Hash)"
