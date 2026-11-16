param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('runtime', 'auth', 'ui', 'lifecycle', 'components', 'contract-build')]
    [string]$Gate,

    [Alias('ComposeProject')]
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ProjectName = 'jobpilot-spec003-impl'
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$localCorepack = Join-Path $localNodeDirectory 'corepack.cmd'
$composeFiles = @('-f', 'compose.yaml', '-f', 'compose.spec003.yaml')
$env:JOBPILOT_PORT = '18083'

if ($ProjectName -ne 'jobpilot-spec003-impl') {
    throw "Spec 003 implementation gates require project 'jobpilot-spec003-impl'."
}
if ($ProjectName -eq 'jobpilot' -or $ProjectName -notmatch 'spec003') {
    throw 'Spec 003 tests refuse the product Compose project.'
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

function Invoke-Captured {
    param([string]$FilePath, [string[]]$ArgumentList, [string]$WorkingDirectory = $repoRoot)
    Push-Location $WorkingDirectory
    try {
        $output = & $FilePath @ArgumentList 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) {
            throw "Command failed ($LASTEXITCODE): $FilePath $($ArgumentList -join ' ')`n$($output.Trim())"
        }
        return $output.Trim()
    } finally {
        Pop-Location
    }
}

function Invoke-Compose {
    param([string[]]$ArgumentList, [string[]]$Files = $composeFiles)
    Invoke-Checked -FilePath 'docker' -ArgumentList (@('compose', '--project-name', $ProjectName) + $Files + $ArgumentList)
}

function Invoke-Pnpm {
    param([string[]]$ArgumentList, [string]$WorkingDirectory)
    if (Test-Path -LiteralPath $localCorepack) {
        Invoke-Checked -FilePath $localCorepack -ArgumentList (@('pnpm') + $ArgumentList) -WorkingDirectory $WorkingDirectory
    } else {
        Invoke-Checked -FilePath 'pnpm' -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory
    }
}

function Invoke-PnpmCaptured {
    param([string[]]$ArgumentList, [string]$WorkingDirectory)
    if (Test-Path -LiteralPath $localCorepack) {
        return Invoke-Captured -FilePath $localCorepack -ArgumentList (@('pnpm') + $ArgumentList) -WorkingDirectory $WorkingDirectory
    }
    return Invoke-Captured -FilePath 'pnpm' -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory
}

function Initialize-Backend {
    Invoke-Compose -ArgumentList @('build', 'backend')
    Invoke-Compose -ArgumentList @('up', '-d', '--wait', 'db')
    Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'alembic', 'upgrade', 'head')
}

function Initialize-Frontend {
    Invoke-Compose -ArgumentList @('build', 'frontend')
}

function Initialize-Companion {
    $companion = Join-Path $repoRoot 'apps/desktop'
    Invoke-Pnpm -ArgumentList @('install', '--frozen-lockfile') -WorkingDirectory $companion
}

function Find-VerifiedElectronZipDirectory {
    $zipName = 'electron-v43.4.1-win32-x64.zip'
    $expectedHash = 'C2EF9A5F65472C34D14BD3E67B7D14E66B0C01F124ABA45263D6A4232160E13A'
    if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        return $null
    }
    $cacheRoot = Join-Path $env:LOCALAPPDATA 'electron/Cache'
    if (-not (Test-Path -LiteralPath $cacheRoot)) {
        return $null
    }
    foreach ($candidate in @(Get-ChildItem -LiteralPath $cacheRoot -Filter $zipName -File -Recurse)) {
        if ((Get-FileHash -LiteralPath $candidate.FullName -Algorithm SHA256).Hash -eq $expectedHash) {
            return $candidate.DirectoryName
        }
    }
    return $null
}

function Invoke-CompanionTests {
    param([string[]]$Files)
    Initialize-Companion
    Invoke-Pnpm -ArgumentList (@('exec', 'vitest', 'run') + $Files) -WorkingDirectory (Join-Path $repoRoot 'apps/desktop')
}

if (Test-Path -LiteralPath (Join-Path $localNodeDirectory 'node.exe')) {
    $env:PATH = "$localNodeDirectory;$env:PATH"
}
Set-Location $repoRoot
Write-Output "Spec 003 $Gate started at $($startedAt.ToString('o'))"

switch ($Gate) {
    'runtime' {
        Invoke-CompanionTests -Files @(
            'tests/runtime-manifest.spec.ts',
            'tests/runtime-config.spec.ts',
            'tests/desktop-runtime.spec.ts',
            'tests/electron-application-owner.spec.ts',
            'tests/spec003-scripts.spec.ts'
        )
    }
    'auth' {
        Initialize-Backend
        Invoke-Compose -ArgumentList @(
            'run', '--rm', '--no-deps', 'backend',
            'uv', 'run', 'pytest', 'tests/test_companion_pairing.py'
        )
        Invoke-CompanionTests -Files @('tests/desktop-runtime.spec.ts')
    }
    'ui' {
        Initialize-Frontend
        Invoke-Compose -ArgumentList @(
            'run', '--rm', '--no-deps', 'frontend',
            'pnpm', 'test', '--', 'tests/automation.spec.ts'
        )
        Invoke-CompanionTests -Files @(
            'tests/desktop-navigation.spec.ts',
            'tests/desktop-security.spec.ts',
            'tests/ipc-access.spec.ts',
            'tests/resources.spec.ts'
        )
    }
    'lifecycle' {
        Invoke-CompanionTests -Files @(
            'tests/desktop-lifecycle.spec.ts',
            'tests/connector-runtime.spec.ts'
        )
    }
    'components' {
        Initialize-Backend
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'ruff', 'format', '--check', '.')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'ruff', 'check', '.')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'pyright')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'pytest')

        Initialize-Frontend
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'format')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'lint')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'typecheck')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'test')

        Initialize-Companion
        $companion = Join-Path $repoRoot 'apps/desktop'
        Invoke-Pnpm -ArgumentList @('format') -WorkingDirectory $companion
        Invoke-Pnpm -ArgumentList @('lint') -WorkingDirectory $companion
        Invoke-Pnpm -ArgumentList @('typecheck') -WorkingDirectory $companion
        Invoke-Pnpm -ArgumentList @('test') -WorkingDirectory $companion
    }
    'contract-build' {
        Initialize-Backend
        $openApiPath = Join-Path $repoRoot 'apps/web/openapi.json'
        $schemaPath = Join-Path $repoRoot 'apps/web/src/api/schema.d.ts'
        $beforeOpenApi = (Get-FileHash -LiteralPath $openApiPath -Algorithm SHA256).Hash
        $beforeSchema = (Get-FileHash -LiteralPath $schemaPath -Algorithm SHA256).Hash
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'python', '-m', 'scripts.export_openapi')
        Initialize-Frontend
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'openapi:generate')
        if (
            $beforeOpenApi -ne (Get-FileHash -LiteralPath $openApiPath -Algorithm SHA256).Hash -or
            $beforeSchema -ne (Get-FileHash -LiteralPath $schemaPath -Algorithm SHA256).Hash
        ) {
            throw 'OpenAPI or generated TypeScript drift detected; generated files were refreshed.'
        }

        Invoke-Checked -FilePath 'docker' -ArgumentList @('build', '--target', 'runtime', '-t', 'ghcr.io/shi-yangyang/jobpilot-agent-backend:v0.3.0', 'apps/api')
        Invoke-Checked -FilePath 'docker' -ArgumentList @('build', '--target', 'runtime', '-t', 'ghcr.io/shi-yangyang/jobpilot-agent-frontend:v0.3.0', 'apps/web')
        $env:POSTGRES_PASSWORD = 'synthetic-contract-only'
        $env:DATABASE_URL = 'postgresql+asyncpg://jobpilot:synthetic-contract-only@db:5432/jobpilot'
        $env:CHECKPOINT_DATABASE_URL = 'postgresql://jobpilot:synthetic-contract-only@db:5432/jobpilot?sslmode=disable'
        $env:AUTOMATION_MASTER_KEY = 'c3ludGhldGljLWNvbnRyYWN0LWtleS0wMDAwMDAwMDA='
        try {
            $desktopConfig = Invoke-Captured -FilePath 'docker' -ArgumentList @(
                'compose', '--project-name', 'jobpilot', '--env-file', '.env.desktop.example',
                '-f', 'compose.desktop.yaml', 'config', '--format', 'json'
            )
        } finally {
            Remove-Item Env:POSTGRES_PASSWORD,Env:DATABASE_URL,Env:CHECKPOINT_DATABASE_URL,Env:AUTOMATION_MASTER_KEY -ErrorAction SilentlyContinue
        }
        if ($desktopConfig -match '"build"\s*:') {
            throw 'compose.desktop.yaml must not contain build contexts.'
        }
        Initialize-Companion
        $companion = Join-Path $repoRoot 'apps/desktop'
        Invoke-Pnpm -ArgumentList @('build') -WorkingDirectory $companion
        $hadElectronZipDirectory = Test-Path Env:JOBPILOT_ELECTRON_ZIP_DIR
        $previousElectronZipDirectory = $env:JOBPILOT_ELECTRON_ZIP_DIR
        try {
            if ([string]::IsNullOrWhiteSpace($env:JOBPILOT_ELECTRON_ZIP_DIR)) {
                $verifiedElectronZipDirectory = Find-VerifiedElectronZipDirectory
                if ($verifiedElectronZipDirectory) {
                    $env:JOBPILOT_ELECTRON_ZIP_DIR = $verifiedElectronZipDirectory
                    Write-Output 'Using verified Electron archive from the local cache.'
                }
            }
            Invoke-Pnpm -ArgumentList @('make', '--', '--platform', 'win32', '--arch', 'x64') -WorkingDirectory $companion
        } finally {
            if ($hadElectronZipDirectory) {
                $env:JOBPILOT_ELECTRON_ZIP_DIR = $previousElectronZipDirectory
            } else {
                Remove-Item Env:JOBPILOT_ELECTRON_ZIP_DIR -ErrorAction SilentlyContinue
            }
        }
        $asarPath = Join-Path $companion 'out/JobPilotCompanion-win32-x64/resources/app.asar'
        $entries = Invoke-PnpmCaptured -ArgumentList @('exec', 'asar', 'list', $asarPath) -WorkingDirectory $companion
        foreach ($forbiddenPattern in @(
            '(?i)(?:^|[/\\])Cookies(?:$|[/\\])',
            '(?i)(?:^|[/\\])Local Storage(?:$|[/\\])',
            '(?i)companion-refresh\.bin',
            '(?i)(?:^|[/\\])\.env(?:$|[/\\])',
            '(?i)\.backup-[0-9]+',
            '(?i)(?:user-?data|playwright-report|test-results)',
            '(?i)\.(?:pem|pfx|p12)$'
        )) {
            if ($entries -match $forbiddenPattern) {
                throw "Packaged app.asar contains forbidden runtime or sensitive data matching: $forbiddenPattern"
            }
        }
        foreach ($required in @('dist/src/main.js', 'dist/src/preload.js', 'dist/src/bootstrap.js', 'src/bootstrap.html')) {
            if ($entries.Replace('\', '/') -notmatch [regex]::Escape($required)) {
                throw "Packaged app.asar is missing $required"
            }
        }
        $runtimeResourceRoot = Join-Path $companion 'out/JobPilotCompanion-win32-x64/resources/runtime'
        foreach ($resource in @('compose.desktop.yaml', 'runtime-manifest.json', '.env.desktop.example')) {
            if (-not (Test-Path -LiteralPath (Join-Path $runtimeResourceRoot $resource))) {
                throw "Packaged runtime resource missing: $resource"
            }
        }
        $packagedTemplate = Get-Content -Raw -LiteralPath (Join-Path $runtimeResourceRoot '.env.desktop.example')
        foreach ($secretKey in @('POSTGRES_PASSWORD', 'DATABASE_URL', 'CHECKPOINT_DATABASE_URL', 'LLM_API_KEY', 'AUTOMATION_MASTER_KEY')) {
            if ($packagedTemplate -match "(?m)^$([regex]::Escape($secretKey))=.+$") {
                throw "Packaged runtime template contains a non-empty secret: $secretKey"
            }
        }
        $packagedCompose = Get-Content -Raw -LiteralPath (Join-Path $runtimeResourceRoot 'compose.desktop.yaml')
        foreach ($secretKey in @('POSTGRES_PASSWORD', 'DATABASE_URL', 'CHECKPOINT_DATABASE_URL', 'AUTOMATION_MASTER_KEY')) {
            if ($packagedCompose -notmatch "(?m)^\s*$([regex]::Escape($secretKey)):\s*(?<value>[^\r\n]*)$") {
                throw "Packaged Compose is missing required secret reference: $secretKey"
            }
            if (-not $Matches.value.Trim().StartsWith('${')) {
                throw "Packaged Compose contains a literal secret instead of an environment reference: $secretKey"
            }
        }
        $artifacts = @(
            Get-ChildItem -LiteralPath (Join-Path $companion 'out/make') -File -Recurse
            Get-Item -LiteralPath (Join-Path $companion 'out/JobPilotCompanion-win32-x64/JobPilotCompanion.exe')
            Get-Item -LiteralPath $asarPath
        )
        $hashLines = foreach ($artifact in $artifacts) {
            $hash = Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256
            "$($hash.Hash.ToLowerInvariant())  $($artifact.FullName.Substring($companion.Length + 1).Replace('\', '/'))"
        }
        $hashLines | Set-Content -LiteralPath (Join-Path $companion 'out/SHA256SUMS.txt') -Encoding utf8
        $hashLines
    }
}

$finishedAt = Get-Date
Write-Output "Spec 003 $Gate passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
