param(
  [Parameter(Mandatory)] [ValidateSet(2,3)] [int] $Replicas,
  [Parameter(Mandatory)] [ValidateSet(5,10,20)] [int] $Usuarios
)
$ErrorActionPreference = 'Stop'
node scripts/cloud-k6-preflight.mjs
if ($LASTEXITCODE -ne 0) { throw 'La prueba se detuvo antes de generar carga.' }
docker compose -f compose.cloud.yaml up -d --no-deps --scale "app=$Replicas" app
if ($LASTEXITCODE -ne 0) { throw 'No se pudo escalar la aplicación.' }
$ready = $false
for ($i = 0; $i -lt 12; $i++) {
  Start-Sleep -Seconds 5
  node scripts/cloud-monitor-check.mjs $Replicas
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
}
if (-not $ready) { throw 'Las réplicas y el monitoreo no se estabilizaron.' }
Start-Sleep -Seconds 60
node scripts/cloud-k6-preflight.mjs
if ($LASTEXITCODE -ne 0) { throw 'La conexión o la configuración cambió; no se generó carga.' }
node scripts/cloud-monitor-check.mjs $Replicas
if ($LASTEXITCODE -ne 0) { throw 'El monitoreo dejó de estar disponible; no se generó carga.' }
$runId = [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
$result = "test-results/k6/r$Replicas-v$Usuarios-$runId.json"
if (Test-Path -LiteralPath $result) { throw 'Ya existe un resultado con ese identificador.' }
$start = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
docker compose -f compose.cloud.yaml --profile loadtest run --rm --no-deps -e "VUS=$Usuarios" -e "REPLICAS=$Replicas" -e "RUN_ID=$runId" -e CLOUD_VERIFIED=1 k6 run --include-system-env-vars --quiet -o experimental-prometheus-rw /scripts/cloud-read.js
$k6Result = $LASTEXITCODE
$end = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
if ($k6Result -ne 0) { throw 'k6 no completó el escenario; no se acepta el resultado como válido.' }
node scripts/cloud-k6-resources.mjs $result $start $end
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron recopilar todos los recursos.' }
