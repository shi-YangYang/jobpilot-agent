param(
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ComposeProject = 'jobpilot-spec002-ciphertext-g1'
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeFile = Join-Path $repoRoot 'compose.yaml'
$sourceProbePath = Join-Path $repoRoot 'scripts/sql/spec002-ciphertext-probe.sql'
$resolvedTemp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$testRoot = Join-Path $resolvedTemp "$ComposeProject SQL path with spaces"
$spacedProbePath = Join-Path $testRoot 'ciphertext probe.sql'
$composeArguments = @('compose', '--project-name', $ComposeProject, '-f', $composeFile)

function Invoke-DockerChecked {
    param([string[]]$ArgumentList)

    & docker @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "Docker command failed ($LASTEXITCODE): docker $($ArgumentList -join ' ')"
    }
}

function Invoke-Psql {
    param([string]$Sql)

    $output = $Sql | & docker @composeArguments exec -T db psql -X -A -t -v ON_ERROR_STOP=1 -U jobpilot -d jobpilot 2>&1
    $exitCode = $LASTEXITCODE
    return [pscustomobject]@{
        ExitCode = $exitCode
        Output = ($output | ForEach-Object { $_.ToString() }) -join "`n"
    }
}

function New-FixtureSql {
    param([string[]]$Ciphertexts, [string]$ProbeSql)

    $rows = ($Ciphertexts | ForEach-Object { "('$($_.Replace("'", "''"))')" }) -join ",`n    "
    return @"
BEGIN;
CREATE TEMP TABLE conversation_messages (ciphertext text NOT NULL) ON COMMIT DROP;
INSERT INTO conversation_messages (ciphertext) VALUES
    $rows;
$ProbeSql
ROLLBACK;
"@
}

function Assert-ProbeCase {
    param(
        [string]$Name,
        [string[]]$Ciphertexts,
        [bool]$ShouldPass,
        [string]$ExpectedOutput,
        [string]$ProbeSql
    )

    $caseStartedAt = Get-Date
    $result = Invoke-Psql -Sql (New-FixtureSql -Ciphertexts $Ciphertexts -ProbeSql $ProbeSql)
    $elapsed = [math]::Round(((Get-Date) - $caseStartedAt).TotalSeconds, 2)
    if ($ShouldPass -and $result.ExitCode -ne 0) {
        throw "[$Name] expected exit 0, got $($result.ExitCode): $($result.Output)"
    }
    if (-not $ShouldPass -and $result.ExitCode -eq 0) {
        throw "[$Name] expected a non-zero exit code"
    }
    if ($result.Output -notlike "*$ExpectedOutput*") {
        throw "[$Name] missing expected output '$ExpectedOutput': $($result.Output)"
    }
    if ($result.Output -like '*function pg_catalog.position(text, bytea) does not exist*') {
        throw "[$Name] regressed to the PostgreSQL text/bytea type error"
    }
    if (
        $Name -eq 'raw-marker' -and
        $result.Output -like '*not valid canonical base64*'
    ) {
        throw '[raw-marker] base64 validation masked the direct plaintext marker'
    }
    Write-Output "[PASS] $Name exit=$($result.ExitCode) wall-clock=${elapsed}s"
}

$goodCiphertexts = @(
    'Eym7Hg/7HdBTLCml/f2szdLkcBPqT4Q+Zg==',
    'IpF0mU0Bpwi2qRTL3GILqqFnbDhS1ACajg==',
    '/lpMUL90Wb0U4HBWnP2jyvJlcgsuEHMz3Q==',
    'K2kYN2MDBO/Ds0u2vZUiknnIJoFxohFWuA==',
    'iFUfwYfB+7g9izfwzGoYQwGgZTxCAKMpmQ=='
)

$env:POSTGRES_DB = 'jobpilot'
$env:POSTGRES_USER = 'jobpilot'
$env:POSTGRES_PASSWORD = 'jobpilot_ciphertext_g1'
$env:DATABASE_URL = 'postgresql+asyncpg://jobpilot:jobpilot_ciphertext_g1@db:5432/jobpilot'
$env:CHECKPOINT_DATABASE_URL = 'postgresql://jobpilot:jobpilot_ciphertext_g1@db:5432/jobpilot?sslmode=disable'

try {
    if (-not (Test-Path -LiteralPath $sourceProbePath -PathType Leaf)) {
        throw "Missing shared ciphertext probe: $sourceProbePath"
    }
    $resolvedTestRoot = [System.IO.Path]::GetFullPath($testRoot)
    if (
        -not $resolvedTestRoot.StartsWith($resolvedTemp, [System.StringComparison]::OrdinalIgnoreCase) -or
        $resolvedTestRoot -eq $resolvedTemp
    ) {
        throw "Unsafe ciphertext G1 path: $resolvedTestRoot"
    }
    New-Item -ItemType Directory -Force -Path $testRoot | Out-Null
    Copy-Item -LiteralPath $sourceProbePath -Destination $spacedProbePath
    $probeSql = Get-Content -Raw -LiteralPath $spacedProbePath

    Write-Output "Spec 002 ciphertext G1 started at $($startedAt.ToString('o'))"
    Write-Output "Shared SQL source: $sourceProbePath"
    Write-Output "Space-path copy: $spacedProbePath"
    Invoke-DockerChecked -ArgumentList ($composeArguments + @('up', '-d', '--wait', 'db'))
    Invoke-DockerChecked -ArgumentList ($composeArguments + @('run', '--rm', '--no-deps', 'backend', 'true'))

    $schemaResult = Invoke-Psql -Sql @'
SELECT data_type || '|' || udt_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'conversation_messages'
  AND column_name = 'ciphertext';
EXPLAIN (COSTS OFF)
SELECT count(*)
FROM public.conversation_messages
WHERE position(
    convert_to('SYNTHETIC_G4_PRIVATE_RESUME', 'UTF8')
    IN decode(ciphertext, 'base64')
) > 0;
'@
    if ($schemaResult.ExitCode -ne 0 -or $schemaResult.Output -notlike '*text|text*') {
        throw "Production schema/type parse check failed: $($schemaResult.Output)"
    }
    Write-Output '[PASS] production schema ciphertext=text and bytea decode expression parses on PostgreSQL 17'

    Assert-ProbeCase -Name 'valid-five' -Ciphertexts $goodCiphertexts -ShouldPass $true `
        -ExpectedOutput 'G4 ciphertext probe passed for 5 synchronized messages' -ProbeSql $probeSql
    Assert-ProbeCase -Name 'fewer-than-five' -Ciphertexts $goodCiphertexts[0..3] -ShouldPass $false `
        -ExpectedOutput 'expected at least five synchronized messages, got 4' -ProbeSql $probeSql
    Assert-ProbeCase -Name 'raw-marker' -Ciphertexts ($goodCiphertexts[0..3] + 'SYNTHETIC_G4_PRIVATE_RESUME') `
        -ShouldPass $false -ExpectedOutput 'appeared directly in ciphertext text' -ProbeSql $probeSql
    Assert-ProbeCase -Name 'decoded-marker' `
        -Ciphertexts ($goodCiphertexts[0..3] + 'U1lOVEhFVElDX0c0X1BSSVZBVEVfUkVTVU1F') `
        -ShouldPass $false -ExpectedOutput 'appeared in decoded ciphertext bytes' -ProbeSql $probeSql
    Assert-ProbeCase -Name 'invalid-base64' -Ciphertexts ($goodCiphertexts[0..3] + 'not%base64') `
        -ShouldPass $false -ExpectedOutput 'not valid canonical base64' -ProbeSql $probeSql
    Assert-ProbeCase -Name 'short-decoded-value' -Ciphertexts ($goodCiphertexts[0..3] + 'QUJDRA==') `
        -ShouldPass $false -ExpectedOutput 'too short for an AES-GCM authentication tag' -ProbeSql $probeSql

    $cleanupProof = Invoke-Psql -Sql @'
SELECT count(*)
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname LIKE 'pg_temp_%'
  AND c.relname = 'conversation_messages';
SELECT count(*) FROM public.conversation_messages;
'@
    if ($cleanupProof.ExitCode -ne 0 -or $cleanupProof.Output -notmatch '^0\s+0$') {
        throw "Fixture cleanup proof failed: $($cleanupProof.Output)"
    }
    Write-Output '[PASS] fixture TEMP tables and production conversation rows remain zero'
    $finishedAt = Get-Date
    Write-Output "Spec 002 ciphertext G1 passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
} finally {
    try { & docker @composeArguments down -v --remove-orphans --rmi local | Out-Host } catch { }
    $resolvedTestRoot = [System.IO.Path]::GetFullPath($testRoot)
    if (
        (Test-Path -LiteralPath $resolvedTestRoot) -and
        $resolvedTestRoot.StartsWith($resolvedTemp, [System.StringComparison]::OrdinalIgnoreCase) -and
        $resolvedTestRoot -ne $resolvedTemp
    ) {
        Remove-Item -LiteralPath $resolvedTestRoot -Recurse -Force
    }
}
