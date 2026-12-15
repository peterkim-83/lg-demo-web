<#
.SYNOPSIS
Sync UC7 backend modules and Skulytics sync utility to OCI, optionally run 0-hit local DB migration,
restart fastapi-app, and verify live /uc7/a2ui/health with generous retry timing.
#>
param(
    [string]$SshHost = "n8n-server",
    [string]$RemoteRoot = "/home/ubuntu/n8n-docker",
    [switch]$RunLocalMigrate
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$TeamRunUc7 = "$RemoteRoot/.team-runs/ps-runtime-optimization-20261102/fastapi/app/uc7"
$PrimaryUc7 = "$RemoteRoot/fastapi/app/uc7"
$PrimaryScripts = "$RemoteRoot/fastapi/scripts"

$FilesToCopy = @(
    @{ Local = (Join-Path $RepoRoot "server\uc7_a2ui.py"); Rel = "uc7_a2ui.py"; Target = "uc7" },
    @{ Local = (Join-Path $RepoRoot "scripts\sync_skulytics_sqlite.py"); Rel = "sync_skulytics_sqlite.py"; Target = "scripts" }
)

$PartnerDir = Join-Path $RepoRoot "server\uc7_partner"
Get-ChildItem -Path $PartnerDir -Filter "*.py" | ForEach-Object {
    $FilesToCopy += @{ Local = $_.FullName; Rel = "uc7_partner/$($_.Name)"; Target = "uc7" }
}

Write-Host "[deploy-uc7-oci] Ensuring remote directories on $SshHost..."
$prepCmd = "mkdir -p '$PrimaryUc7/uc7_partner' '$PrimaryScripts'; if [ -d '$RemoteRoot/.team-runs/ps-runtime-optimization-20261102/fastapi/app/uc7' ]; then mkdir -p '$TeamRunUc7/uc7_partner'; fi"
$prepB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($prepCmd))
$prepB64 | ssh -o BatchMode=yes -o ConnectTimeout=15 $SshHost "tr -d '\r\n' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw "Failed preparing remote OCI directories" }

$SshOpts = @("-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=10")
$Uc7MainPy = Join-Path $RepoRoot "server\uc7_a2ui.py"
$SyncPy = Join-Path $RepoRoot "scripts\sync_skulytics_sqlite.py"
$PartnerPyFiles = @(Get-ChildItem -Path $PartnerDir -Filter "*.py" | ForEach-Object { $_.FullName })

foreach ($reqPath in (@($Uc7MainPy, $SyncPy) + $PartnerPyFiles)) {
    if (-not (Test-Path $reqPath)) { throw "Missing local file: $reqPath" }
}

Write-Host "[deploy-uc7-oci] Syncing uc7_a2ui.py via compressed scp..."
& scp -C @SshOpts $Uc7MainPy "${SshHost}:$PrimaryUc7/uc7_a2ui.py"
if ($LASTEXITCODE -ne 0) { throw "Failed syncing uc7_a2ui.py" }

Write-Host "[deploy-uc7-oci] Syncing sync_skulytics_sqlite.py via compressed scp..."
& scp -C @SshOpts $SyncPy "${SshHost}:$PrimaryScripts/sync_skulytics_sqlite.py"
if ($LASTEXITCODE -ne 0) { throw "Failed syncing sync_skulytics_sqlite.py" }

if ($PartnerPyFiles.Count -gt 0) {
    Write-Host "[deploy-uc7-oci] Syncing $($PartnerPyFiles.Count) uc7_partner/*.py files in 1 batch..."
    & scp -C @SshOpts @PartnerPyFiles "${SshHost}:$PrimaryUc7/uc7_partner/"
    if ($LASTEXITCODE -ne 0) { throw "Failed syncing uc7_partner modules" }
}

$mirrorCmd = "if [ -d '$TeamRunUc7' ]; then cp '$PrimaryUc7/uc7_a2ui.py' '$TeamRunUc7/uc7_a2ui.py' && cp -r '$PrimaryUc7/uc7_partner/'*.py '$TeamRunUc7/uc7_partner/'; fi"
$mirrorB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($mirrorCmd))
$mirrorB64 | ssh @SshOpts $SshHost "tr -d '\r\n' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw "Failed mirroring files to $TeamRunUc7" }

if ($RunLocalMigrate) {
    Write-Host "[deploy-uc7-oci] Running 0-hit --migrate-local-only inside fastapi-app..."
    $migCmd = "docker cp '$PrimaryScripts/sync_skulytics_sqlite.py' fastapi-app:/tmp/sync_skulytics_sqlite.py && docker exec fastapi-app python3 /tmp/sync_skulytics_sqlite.py --db /data/uc7-a2ui/skulytics.db --migrate-local-only && docker exec fastapi-app rm -f /tmp/sync_skulytics_sqlite.py"
    $migB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($migCmd))
    $migB64 | ssh -o BatchMode=yes -o ConnectTimeout=15 $SshHost "tr -d '\r\n' | base64 -d | bash"
    if ($LASTEXITCODE -ne 0) { throw "Failed running 0-hit local catalog migration" }
}

Write-Host "[deploy-uc7-oci] Restarting fastapi-app and running generous health check..."
$restartCmd = "cd '$RemoteRoot' && docker compose restart fastapi-app && sleep 10 && curl --retry 10 --retry-delay 2 --retry-all-errors -fsS https://api.peter-n8n.duckdns.org/uc7/a2ui/health && echo ' HEALTH_OK' || { docker logs --tail 40 fastapi-app; exit 1; }"
$restartB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($restartCmd))
$restartB64 | ssh -o BatchMode=yes -o ConnectTimeout=15 $SshHost "tr -d '\r\n' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw "OCI fastapi-app health check failed after restart" }

Write-Host "[deploy-uc7-oci] Done."
