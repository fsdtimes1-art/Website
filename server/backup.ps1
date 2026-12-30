param([switch]$RegisterDaily)
if ($RegisterDaily) {
  $ErrorActionPreference = 'Stop'
  if (!(Get-Command pg_dump -ErrorAction SilentlyContinue) -or !(Get-Command pg_restore -ErrorAction SilentlyContinue)) { throw 'Install the PostgreSQL client tools on the backup worker.' }
  if (!$env:FT_BACKUP_DIR -or !$env:PGSERVICE) { throw 'Configure persistent worker environment settings first.' }
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -File "' + $PSCommandPath + '"')
  $trigger = New-ScheduledTaskTrigger -Daily -At '02:00'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName 'Faisalabad Times daily database backup' -Action $action -Trigger $trigger -Settings $settings
  return
}
# Schedule on a private worker with PostgreSQL tools, PGSERVICE and an encrypted backup volume.
# Configure the source through a private pg_service.conf, never via command-line credentials.
$ErrorActionPreference = 'Stop'
if (!$env:FT_BACKUP_DIR -or !$env:PGSERVICE) { throw 'Set FT_BACKUP_DIR and PGSERVICE in the worker environment.' }
$folder = Get-Item -LiteralPath $env:FT_BACKUP_DIR
if (!$folder.PSIsContainer -or $folder.FullName.StartsWith((Resolve-Path "$PSScriptRoot\..").Path,[StringComparison]::OrdinalIgnoreCase)) { throw 'Use an external protected directory.' }
$archive = Join-Path $folder.FullName ("FT-" + [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss-fff") + ".dump")
if (Test-Path -LiteralPath $archive) { throw 'Archive exists' }
& pg_dump --no-password --format=custom --schema=public --no-owner --exclude-table-data=public.admin_sessions --exclude-table-data=public.ft_portal --file=$archive
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
& pg_restore --list $archive | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Unreadable archive' }
Get-FileHash -LiteralPath $archive -Algorithm SHA256 | Select-Object Path,Hash
