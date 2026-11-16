param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ComposeProject,

    [switch]$ReadOnlyOnly
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$expectedProject = 'jobpilot-spec002-acceptance'
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$localCorepack = Join-Path $localNodeDirectory 'corepack.cmd'
$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) $ComposeProject
$userDataPath = Join-Path $testRoot 'companion-user-data'
$companionRoot = Join-Path $repoRoot 'apps/desktop'
$candidateHashFile = Join-Path $companionRoot 'out/SHA256SUMS.txt'
$ciphertextProbePath = Join-Path $repoRoot 'scripts/sql/spec002-ciphertext-probe.sql'
$packagedExecutable = Join-Path $companionRoot 'out/JobPilotCompanion-win32-x64/JobPilotCompanion.exe'
$packagedAsar = Join-Path $companionRoot 'out/JobPilotCompanion-win32-x64/resources/app.asar'
$resolvedTemp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$resolvedTest = [System.IO.Path]::GetFullPath($testRoot)

if ($ComposeProject -ne $expectedProject) {
    throw "Spec 002 G4 must use isolated Compose project '$expectedProject'."
}
if (
    -not $resolvedTest.StartsWith($resolvedTemp, [System.StringComparison]::OrdinalIgnoreCase) -or
    $resolvedTest -eq $resolvedTemp
) {
    throw "Unsafe Companion test data path: $resolvedTest"
}
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'Spec 002 G4 requires Windows 11 for Electron acceptance.'
}

function Invoke-Checked {
    param([string]$FilePath, [string[]]$ArgumentList, [string]$WorkingDirectory = $repoRoot)
    Push-Location $WorkingDirectory
    try {
        & $FilePath @ArgumentList
        if ($LASTEXITCODE -ne 0) {
            throw "Command failed ($LASTEXITCODE): $FilePath $($ArgumentList -join ' ')"
        }
    } finally {
        Pop-Location
    }
}

function Invoke-Compose {
    param([string[]]$ArgumentList)
    $arguments = @('compose', '--project-name', $ComposeProject, '-f', 'compose.yaml') + $ArgumentList
    Invoke-Checked -FilePath 'docker' -ArgumentList $arguments
}

function Invoke-Pnpm {
    param([string[]]$ArgumentList, [string]$WorkingDirectory)
    if (Test-Path -LiteralPath $localCorepack) {
        Invoke-Checked -FilePath $localCorepack -ArgumentList (@('pnpm') + $ArgumentList) -WorkingDirectory $WorkingDirectory
    } else {
        Invoke-Checked -FilePath 'pnpm' -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory
    }
}

function Assert-PackagedCandidate {
    $required = @(
        'out/JobPilotCompanion-win32-x64/JobPilotCompanion.exe',
        'out/JobPilotCompanion-win32-x64/resources/app.asar',
        'out/make/squirrel.windows/x64/JobPilotCompanion-0.2.0 Setup.exe',
        'out/make/squirrel.windows/x64/JobPilotCompanion-0.2.0-full.nupkg',
        'out/make/squirrel.windows/x64/RELEASES'
    )
    if (-not (Test-Path -LiteralPath $candidateHashFile)) {
        throw 'G4 requires the G3 candidate hash manifest.'
    }
    $manifest = @{}
    foreach ($line in (Get-Content -LiteralPath $candidateHashFile)) {
        if (-not $line) { continue }
        if ($line -notmatch '^([0-9a-fA-F]{64})\s{2,}(.+)$') {
            throw "Invalid candidate hash line: $line"
        }
        $manifest[$Matches[2].Replace('\', '/')] = $Matches[1].ToLowerInvariant()
    }
    $resolvedOut = [System.IO.Path]::GetFullPath((Join-Path $companionRoot 'out'))
    foreach ($relative in $required) {
        if (-not $manifest.ContainsKey($relative)) {
            throw "Candidate hash manifest is missing $relative. Run the canonical G3 build first."
        }
        $target = [System.IO.Path]::GetFullPath((Join-Path $companionRoot $relative))
        if (
            -not $target.StartsWith($resolvedOut, [System.StringComparison]::OrdinalIgnoreCase) -or
            -not (Test-Path -LiteralPath $target -PathType Leaf)
        ) {
            throw "Unsafe or missing candidate artifact: $target"
        }
        $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -ne $manifest[$relative]) {
            throw "Candidate artifact hash drift: $relative"
        }
        Write-Output "Candidate SHA-256 $actual  $relative"
    }
    Write-Output "Packaged startup path: $packagedExecutable"
}

Set-Location $repoRoot
$env:JOBPILOT_PORT = '18084'
$env:POSTGRES_DB = 'jobpilot'
$env:POSTGRES_USER = 'jobpilot'
$env:POSTGRES_PASSWORD = 'jobpilot_g4_only'
$env:DATABASE_URL = 'postgresql+asyncpg://jobpilot:jobpilot_g4_only@db:5432/jobpilot'
$env:CHECKPOINT_DATABASE_URL = 'postgresql://jobpilot:jobpilot_g4_only@db:5432/jobpilot?sslmode=disable'
$env:LLM_PROVIDER = 'fake'
$env:LLM_API_KEY = ''
$env:AUTOMATION_MASTER_KEY = 'am9icGlsb3Qtc3BlYzAwMi10ZXN0LWtleS0wMDAwMDA='
$env:JOBPILOT_BACKEND_ORIGIN = 'http://127.0.0.1:18084'
$env:JOBPILOT_TEST_USER_DATA = $userDataPath
$env:JOBPILOT_PACKAGED_EXECUTABLE = $packagedExecutable
$env:JOBPILOT_CANDIDATE_HASH_FILE = $candidateHashFile
$env:JOBPILOT_E2E_READONLY_ONLY = if ($ReadOnlyOnly) { '1' } else { '0' }
New-Item -ItemType Directory -Force -Path $userDataPath | Out-Null
Write-Output "Spec 002 G4 started at $($startedAt.ToString('o'))"
Write-Output "Compose project: $ComposeProject"
Write-Output "Temporary Companion userData: $userDataPath"
if (-not (Test-Path -LiteralPath $ciphertextProbePath -PathType Leaf)) {
    throw "G4 shared ciphertext probe is missing: $ciphertextProbePath"
}
$ciphertextProbe = Get-Content -Raw -LiteralPath $ciphertextProbePath
Assert-PackagedCandidate

try {
    Invoke-Compose -ArgumentList @('build', 'db', 'backend', 'frontend', 'e2e')
    Invoke-Compose -ArgumentList @('up', '-d', '--wait', 'db', 'backend', 'frontend')
    Invoke-Compose -ArgumentList @(
        '--profile', 'test', 'run', '--rm', '-e', 'SPEC002_G4_PHASE=setup',
        'e2e', 'pnpm', 'exec', 'playwright', 'test', 'automation.spec.ts'
    )

    Invoke-Pnpm -ArgumentList @('install', '--frozen-lockfile') -WorkingDirectory $companionRoot
    Invoke-Pnpm -ArgumentList @('test:e2e') -WorkingDirectory $companionRoot

    if ($ReadOnlyOnly) {
        $finishedAt = Get-Date
        Write-Output "Spec 002 packaged read-only sync passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
        return
    }

    Invoke-Compose -ArgumentList @(
        'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1',
        '-U', 'jobpilot', '-d', 'jobpilot', '-c', $ciphertextProbe
    )

    Invoke-Compose -ArgumentList @(
        '--profile', 'test', 'run', '--rm', '-e', 'SPEC002_G4_PHASE=verify',
        'e2e', 'pnpm', 'exec', 'playwright', 'test', 'automation.spec.ts'
    )
    $deletionProbe = @'
DO $g4$
BEGIN
    IF (SELECT count(*) FROM conversation_messages) <> 0 THEN
        RAISE EXCEPTION 'G4 three-level deletion left conversation message ciphertext';
    END IF;
END
$g4$;
'@
    Invoke-Compose -ArgumentList @(
        'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1',
        '-U', 'jobpilot', '-d', 'jobpilot', '-c', $deletionProbe
    )

    $finishedAt = Get-Date
    Write-Output "Spec 002 G4 passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
} catch {
    try { Invoke-Compose -ArgumentList @('logs', '--no-color', '--tail', '200') } catch { }
    throw
} finally {
    try { Invoke-Compose -ArgumentList @('down', '-v', '--remove-orphans') } catch { }
    $finalResolvedTest = [System.IO.Path]::GetFullPath($testRoot)
    if (
        (Test-Path -LiteralPath $finalResolvedTest) -and
        $finalResolvedTest.StartsWith($resolvedTemp, [System.StringComparison]::OrdinalIgnoreCase) -and
        $finalResolvedTest -ne $resolvedTemp
    ) {
        Remove-Item -LiteralPath $finalResolvedTest -Recurse -Force
    }
}
