# Creates a compressed logical backup of the main database using pg_dump inside the postgres container.
# Usage: pwsh scripts/backup.ps1 [-OutDir backups]
param([string]$OutDir = "backups")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $OutDir "sbi-$stamp.dump"
$user = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "sbi" }
$db = if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "sbi" }

docker compose exec -T postgres pg_dump -U $user -d $db -Fc -f /tmp/backup.dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
$cid = docker compose ps -q postgres
docker cp "${cid}:/tmp/backup.dump" $file
docker compose exec -T postgres rm -f /tmp/backup.dump
Write-Output "Backup written: $file"
