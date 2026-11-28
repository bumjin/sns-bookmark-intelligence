# Restores a backup created by backup.ps1 into a database (default: a separate verification DB).
# Restoring over the live DB is destructive: pass -Target sbi explicitly and stop api/ai-worker first.
# Usage: pwsh scripts/restore.ps1 -File backups/sbi-YYYYMMDD-HHMMSS.dump [-Target sbi_restore]
param(
  [Parameter(Mandatory = $true)][string]$File,
  [string]$Target = "sbi_restore"
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $File)) { throw "Backup file not found: $File" }
if ($Target -notmatch '^[a-z0-9_]+$') { throw "Unsafe database name: $Target" }
$user = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "sbi" }

$cid = docker compose ps -q postgres
docker cp $File "${cid}:/tmp/restore.dump"
docker compose exec -T postgres psql -U $user -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $Target WITH (FORCE)" -c "CREATE DATABASE $Target"
if ($LASTEXITCODE -ne 0) { throw "Could not recreate $Target" }
docker compose exec -T postgres pg_restore -U $user -d $Target --no-owner --exit-on-error /tmp/restore.dump
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }
docker compose exec -T postgres rm -f /tmp/restore.dump
Write-Output "Restored $File into database '$Target'"
