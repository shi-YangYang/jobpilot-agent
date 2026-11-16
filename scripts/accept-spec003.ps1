param(
    [Alias('ComposeProject')]
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ProjectName = 'jobpilot-spec003-acceptance',

    [Parameter(Mandatory = $true)]
    [string]$CandidatePath
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$candidate = (Resolve-Path -LiteralPath $CandidatePath).Path
$expectedCandidateRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot 'apps/desktop/out/JobPilotCompanion-win32-x64'))
$candidateRoot = [System.IO.Path]::GetFullPath((Split-Path -Parent $candidate))
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$localCorepack = Join-Path $localNodeDirectory 'corepack.cmd'
Set-Location $repoRoot

if ($ProjectName -ne 'jobpilot-spec003-acceptance') {
    throw "Spec 003 G4 requires project 'jobpilot-spec003-acceptance'."
}
if ($candidateRoot -ne $expectedCandidateRoot -or [System.IO.Path]::GetFileName($candidate) -ne 'JobPilotCompanion.exe') {
    throw 'CandidatePath must be the packaged Spec 003 executable under apps/desktop/out.'
}
if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) {
    throw 'G4 requires port 8080 to be free; no existing process was modified.'
}

& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'preflight-spec003.ps1') -Role acceptance -ProjectName $ProjectName
if ($LASTEXITCODE -ne 0) { throw 'Spec 003 acceptance preflight failed.' }

$candidateHash = (Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash.ToLowerInvariant()
$userDataRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("jobpilot-spec003-acceptance-" + [guid]::NewGuid().ToString('N'))
$resolvedTemp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$resolvedUserData = [System.IO.Path]::GetFullPath($userDataRoot)
if (-not $resolvedUserData.StartsWith($resolvedTemp, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Acceptance userData escaped the temporary directory.'
}
New-Item -ItemType Directory -Path $resolvedUserData | Out-Null

$backendImage = docker image inspect 'ghcr.io/shi-yangyang/jobpilot-agent-backend:v0.3.0' --format '{{.Id}}'
if ($LASTEXITCODE -ne 0) { throw 'Versioned Backend candidate image is missing.' }
$frontendImage = docker image inspect 'ghcr.io/shi-yangyang/jobpilot-agent-frontend:v0.3.0' --format '{{.Id}}'
if ($LASTEXITCODE -ne 0) { throw 'Versioned Frontend candidate image is missing.' }

$env:JOBPILOT_DESKTOP_CANDIDATE = $candidate
$env:JOBPILOT_DESKTOP_PROJECT = $ProjectName
$env:JOBPILOT_DESKTOP_TEST_USER_DATA = $resolvedUserData
$companion = Join-Path $repoRoot 'apps/desktop'
$g4Passed = $false
try {
    Push-Location $companion
    try {
        if (Test-Path -LiteralPath $localCorepack) {
            & $localCorepack pnpm exec playwright test tests/desktop.e2e.ts -c playwright.config.ts --workers=1
        } else {
            & pnpm exec playwright test tests/desktop.e2e.ts -c playwright.config.ts --workers=1
        }
        if ($LASTEXITCODE -ne 0) { throw 'Packaged desktop E2E failed.' }
    } finally {
        Pop-Location
    }

    $evidencePath = Join-Path $resolvedUserData 'spec003-g4-evidence.json'
    if (-not (Test-Path -LiteralPath $evidencePath)) {
        throw 'Packaged G4 did not produce the required synthetic evidence ledger.'
    }
    $evidence = Get-Content -Raw -LiteralPath $evidencePath | ConvertFrom-Json
    if (
        $evidence.g4CommandExecutions -ne 1 -or
        $evidence.packagedExecutions -lt 7 -or
        @($evidence.scenarios).Count -ne 11 -or
        @($evidence.formalRoutes).Count -ne 8 -or
        @($evidence.formalSettingsButtons).Count -ne 11 -or
        @($evidence.trayLabels).Count -ne 4 -or
        $evidence.fixtureWrites -lt 1 -or
        $evidence.realBossWrites -ne 0 -or
        $evidence.developerFixtureWriteDelta -ne 0 -or
        -not $evidence.productBossPartitionsSeparated -or
        -not $evidence.productRoutePreservedAcrossOpenBoss -or
        -not $evidence.recoveryBlockerPreserved -or
        -not $evidence.correctKeyFingerprintWritten -or
        -not $evidence.wrongKeyFingerprintRemainedNull -or
        $evidence.legacyDataCountBefore -lt 1 -or
        $evidence.legacyDataCountAfter -ne $evidence.legacyDataCountBefore -or
        $evidence.bossSessionFiles -lt 1
    ) {
        throw 'Packaged G4 evidence ledger is incomplete or violates an isolation invariant.'
    }

    $acceptanceEnvironment = Join-Path $resolvedUserData 'runtime/.env'
    if (-not (Test-Path -LiteralPath $acceptanceEnvironment)) {
        $acceptanceEnvironment = Join-Path $resolvedUserData 'jobpilot-spec003-fresh/runtime/.env'
    }
    $running = docker compose --project-name $ProjectName --env-file $acceptanceEnvironment -f compose.desktop.yaml ps --status running --format json | Out-String
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect acceptance project after exit.' }
    if ($running.Trim()) { throw 'Explicit desktop exit left acceptance containers running.' }
    $volumeName = "${ProjectName}_postgres_data"
    docker volume inspect $volumeName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Explicit desktop exit removed the PostgreSQL volume.' }
    $sessionFiles = @(Get-ChildItem -LiteralPath $resolvedUserData -File -Recurse -ErrorAction SilentlyContinue)
    if ($sessionFiles.Count -eq 0) { throw 'Packaged run did not preserve userData or BOSS session state.' }

    Write-Output "Candidate SHA256: $candidateHash"
    Write-Output "Backend image: $backendImage"
    Write-Output "Frontend image: $frontendImage"
    Write-Output "G4 canonical command executions: $($evidence.g4CommandExecutions)"
    Write-Output "G4 packaged Electron process executions: $($evidence.packagedExecutions)"
    Write-Output "G4 synthetic BOSS writes: fixture=$($evidence.fixtureWrites); real=$($evidence.realBossWrites)"
    $g4Passed = $true
} finally {
    if (-not $g4Passed) {
        try {
            $acceptanceContainerIds = @(
                & docker ps --no-trunc --filter "label=com.docker.compose.project=$ProjectName" --format '{{.ID}}' 2>$null |
                    Where-Object { $_ }
            )
            if ($LASTEXITCODE -ne 0) {
                Write-Warning 'G4 failure cleanup could not inspect the isolated acceptance project.'
            } elseif ($acceptanceContainerIds.Count -gt 0) {
                & docker container stop @acceptanceContainerIds 2>$null | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning 'G4 failure cleanup could not stop every isolated acceptance container.'
                }
            }
        } catch {
            Write-Warning 'G4 failure cleanup could not stop the isolated acceptance project.'
        }
    }
    Remove-Item Env:JOBPILOT_DESKTOP_CANDIDATE,Env:JOBPILOT_DESKTOP_PROJECT,Env:JOBPILOT_DESKTOP_TEST_USER_DATA -ErrorAction SilentlyContinue
}

$finishedAt = Get-Date
Write-Output "Spec 003 G4 passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
