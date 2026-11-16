param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('backend', 'frontend', 'companion', 'contract', 'build')]
    [string]$Layer,

    [Parameter(Mandatory = $true)]
    [ValidateSet('invariants', 'automation', 'connector', 'all')]
    [string]$Target
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeProject = 'jobpilot-spec002-impl'
$testComposeFiles = @('-f', 'compose.yaml', '-f', 'compose.spec002.yaml')
$productionComposeFiles = @('-f', 'compose.yaml')
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$localCorepack = Join-Path $localNodeDirectory 'corepack.cmd'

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
    param(
        [string[]]$ArgumentList,
        [string[]]$ComposeFiles = $testComposeFiles
    )
    $arguments = @('compose', '--project-name', $composeProject) + $ComposeFiles + $ArgumentList
    Invoke-Checked -FilePath 'docker' -ArgumentList $arguments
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

function Get-ComposeConfig {
    param([string[]]$ComposeFiles)
    $arguments = @('compose', '--project-name', $composeProject) + $ComposeFiles + @('config', '--format', 'json')
    return (Invoke-Captured -FilePath 'docker' -ArgumentList $arguments | ConvertFrom-Json)
}

function Assert-BackendTestRuntime {
    $productionConfig = Get-ComposeConfig -ComposeFiles $productionComposeFiles
    $testConfig = Get-ComposeConfig -ComposeFiles $testComposeFiles
    $productionImage = [string]$productionConfig.services.backend.image
    if (-not $productionImage) {
        $productionImage = "$composeProject-backend"
    }
    $testImage = [string]$testConfig.services.backend.image
    if (-not $testImage -or $testImage -eq $productionImage) {
        throw "Backend G1/G2 must use an explicit dev image distinct from the runtime image; dev='$testImage', runtime='$productionImage'."
    }
    if ($productionConfig.services.backend.build.target -ne 'runtime' -or $testConfig.services.backend.build.target -ne 'dev') {
        throw 'Backend Compose targets must remain runtime for G3/G4 and dev for G1/G2.'
    }
    $uvNoDev = [string]$testConfig.services.backend.environment.UV_NO_DEV
    if ($uvNoDev.ToLowerInvariant() -in @('1', 'true', 'yes', 'on')) {
        throw "Backend G1/G2 dev dependencies must remain enabled; UV_NO_DEV='$uvNoDev'."
    }
    $entrypoint = (@($testConfig.services.backend.entrypoint) -join "`n").Replace('$$', '$')
    if ($entrypoint -notmatch 'uv sync --frozen --dev' -or $entrypoint -notmatch 'exec /app/entrypoint\.sh "\$@"') {
        throw 'Backend G1/G2 entrypoint must reconcile the mounted venv from the frozen lockfile before executing the requested command.'
    }
    $venvMount = @(
        $testConfig.services.backend.volumes |
            Where-Object { $_.target -eq '/app/.venv' -and $_.type -eq 'volume' }
    )
    if ($venvMount.Count -ne 1) {
        throw 'Backend G1/G2 must have exactly one named volume mounted at /app/.venv.'
    }
    Write-Output "Backend test runtime invariant: dev image '$testImage' != runtime image '$productionImage'; frozen-lockfile dependency bootstrap is configured."
}

function Assert-BackendDevImage {
    $testConfig = Get-ComposeConfig -ComposeFiles $testComposeFiles
    $testImage = [string]$testConfig.services.backend.image
    $inspect = (Invoke-Captured -FilePath 'docker' -ArgumentList @('image', 'inspect', $testImage) | ConvertFrom-Json)[0]
    $imageUvNoDev = @($inspect.Config.Env | Where-Object { $_ -match '^UV_NO_DEV=' })
    $summary = [ordered]@{
        Image = $testImage
        ImageId = [string]$inspect.Id
        BuildTarget = [string]$testConfig.services.backend.build.target
        ComposeUvNoDev = [string]$testConfig.services.backend.environment.UV_NO_DEV
        ImageUvNoDev = $imageUvNoDev
    }
    Write-Output ("Backend dev image summary: " + ($summary | ConvertTo-Json -Compress -Depth 4))
    Invoke-Compose -ArgumentList @(
        'run', '--rm', '--no-deps', '--entrypoint', '/bin/sh', 'backend',
        '-eu', '-c',
        'case "${UV_NO_DEV:-}" in 1|true|TRUE|yes|YES|on|ON) exit 1;; esac; python -c ''import ctypes; ctypes.CDLL("libatomic.so.1")'''
    )
    Write-Output 'Backend dev runtime probe: UV_NO_DEV is disabled; libatomic.so.1 resolved successfully.'
}

function Initialize-BackendTestRuntime {
    Assert-BackendTestRuntime
    Invoke-Compose -ArgumentList @('build', 'backend')
    Assert-BackendDevImage
}

function Assert-FrontendTestRuntime {
    $productionConfig = Get-ComposeConfig -ComposeFiles $productionComposeFiles
    $testConfig = Get-ComposeConfig -ComposeFiles $testComposeFiles
    $productionImage = [string]$productionConfig.services.frontend.image
    if (-not $productionImage) {
        $productionImage = "$composeProject-frontend"
    }
    $testImage = [string]$testConfig.services.frontend.image
    if (-not $testImage -or $testImage -eq $productionImage) {
        throw "Frontend G1/G2 must use an explicit dev image distinct from the runtime image; dev='$testImage', runtime='$productionImage'."
    }
    if ($productionConfig.services.frontend.build.target -ne 'runtime' -or $testConfig.services.frontend.build.target -ne 'dev') {
        throw 'Frontend Compose targets must remain runtime for G3/G4 and dev for G1/G2.'
    }
    $entrypoint = (@($testConfig.services.frontend.entrypoint) -join "`n").Replace('$$', '$')
    if ($entrypoint -notmatch 'corepack pnpm install --frozen-lockfile --store-dir /tmp/pnpm-store' -or $entrypoint -notmatch 'exec \"\$@\"') {
        throw 'Frontend G1/G2 entrypoint must reconcile the mounted node_modules volume from the frozen lockfile before executing the requested command.'
    }
    $nodeModulesMount = @(
        $testConfig.services.frontend.volumes |
            Where-Object { $_.target -eq '/app/node_modules' -and $_.type -eq 'volume' }
    )
    if ($nodeModulesMount.Count -ne 1) {
        throw 'Frontend G1/G2 must have exactly one named volume mounted at /app/node_modules.'
    }
    Write-Output "Frontend test runtime invariant: dev image '$testImage' != runtime image '$productionImage'; frozen-lockfile dependency bootstrap is configured."
}

function Get-ProductionImageSummary {
    param(
        [ValidateSet('backend', 'frontend')]
        [string]$Service
    )
    $config = Get-ComposeConfig -ComposeFiles $productionComposeFiles
    $configuredImage = [string]$config.services.$Service.image
    $imageReference = if ($configuredImage) { $configuredImage } else { "$composeProject-$Service" }
    $inspect = (Invoke-Captured -FilePath 'docker' -ArgumentList @('image', 'inspect', $imageReference) | ConvertFrom-Json)[0]
    $command = @($inspect.Config.Cmd) -join ' '
    $entrypoint = @($inspect.Config.Entrypoint) -join ' '
    $user = [string]$inspect.Config.User
    $ports = if ($inspect.Config.ExposedPorts) {
        @($inspect.Config.ExposedPorts.PSObject.Properties.Name)
    } else {
        @()
    }
    if ($Service -eq 'backend') {
        if ($command -notmatch 'uvicorn' -or $command -match '(?:^|\s)--reload(?:\s|$)') {
            throw "Backend production command is invalid: $command"
        }
        if (-not $user -or $user -in @('0', 'root')) {
            throw "Backend production user must be non-root; actual='$user'."
        }
        if ($entrypoint -notmatch 'entrypoint\.sh') {
            throw "Backend production entrypoint is invalid: $entrypoint"
        }
    } else {
        if ($command -match '(?:^|\s)(pnpm|npm|yarn)(?:\s|$)' -or $command -match '(?:^|\s)dev(?:\s|$)' -or $command -notmatch 'nginx') {
            throw "Frontend production command is invalid: $command"
        }
        if ($ports -notcontains '80/tcp') {
            throw "Frontend production image does not expose 80/tcp."
        }
    }
    $summary = [ordered]@{
        Service = $Service
        ImageId = [string]$inspect.Id
        Entrypoint = @($inspect.Config.Entrypoint)
        Cmd = @($inspect.Config.Cmd)
        User = $user
        ExposedPorts = $ports
    }
    Write-Output ("Production image summary: " + ($summary | ConvertTo-Json -Compress -Depth 4))
}

function Invoke-Pnpm {
    param([string[]]$ArgumentList, [string]$WorkingDirectory)
    if (Test-Path -LiteralPath $localCorepack) {
        $arguments = @('pnpm') + $ArgumentList
        Invoke-Checked -FilePath $localCorepack -ArgumentList $arguments -WorkingDirectory $WorkingDirectory
    } else {
        Invoke-Checked -FilePath 'pnpm' -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory
    }
}

function Assert-PackagedAsarPrivacy {
    param([string[]]$Entries)

    $forbiddenRules = [ordered]@{
        temporary_user_data = '(?i)(^|/)\.tmp-[^/]*-user-data(?:/|$)'
        cookies = '(?i)(^|/)(?:cookies|cookies-journal)(?:/|$)'
        browser_storage = '(?i)(^|/)(?:local storage|session storage)(?:/|$)'
        browser_cache_or_network = '(?i)(^|/)(?:cache|code cache|gpucache|dawncache|grshadercache|network)(?:/|$)'
    }
    $violationCounts = [ordered]@{}
    foreach ($rule in $forbiddenRules.GetEnumerator()) {
        $violationCounts[$rule.Key] = @($Entries | Where-Object { $_ -match $rule.Value }).Count
    }
    $violations = @($violationCounts.GetEnumerator() | Where-Object { $_.Value -gt 0 })
    if ($violations.Count -gt 0) {
        $summary = @($violations | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', '
        throw "Packaged app.asar privacy audit failed: prohibited browser data entries detected ($summary)."
    }

    Write-Output 'Packaged app.asar privacy audit: temporary_user_data=0, cookies=0, browser_storage=0, browser_cache_or_network=0.'
}

if (Test-Path -LiteralPath (Join-Path $localNodeDirectory 'node.exe')) {
    $env:PATH = "$localNodeDirectory;$env:PATH"
}
Set-Location $repoRoot
Write-Output "Spec 002 $Layer/$Target started at $($startedAt.ToString('o'))"

switch ($Layer) {
    'backend' {
        if ($Target -notin @('invariants', 'all')) { throw 'backend target must be invariants or all' }
        Initialize-BackendTestRuntime
        Invoke-Compose -ArgumentList @('up', '-d', '--wait', 'db')
        if ($Target -eq 'invariants') {
            Invoke-Compose -ArgumentList @(
                'run', '--rm', '--no-deps', 'backend',
                'uv', 'run', 'pytest', 'tests/test_automation_invariants.py'
            )
        } else {
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'ruff', 'format', '--check', '.')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'ruff', 'check', '.')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'pyright')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'pytest')
        }
    }
    'frontend' {
        if ($Target -notin @('automation', 'all')) { throw 'frontend target must be automation or all' }
        Assert-FrontendTestRuntime
        Invoke-Compose -ArgumentList @('build', 'frontend')
        if ($Target -eq 'automation') {
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'test', '--', 'tests/automation.spec.ts')
        } else {
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'format')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'lint')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'typecheck')
            Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'test')
        }
    }
    'companion' {
        if ($Target -notin @('connector', 'all')) { throw 'companion target must be connector or all' }
        $companion = Join-Path $repoRoot 'apps/desktop'
        Invoke-Pnpm -ArgumentList @('install', '--frozen-lockfile') -WorkingDirectory $companion
        if ($Target -eq 'connector') {
            Invoke-Pnpm -ArgumentList @(
                'exec', 'vitest', 'run',
                'tests/connector.spec.ts',
                'tests/connector-runtime.spec.ts'
            ) -WorkingDirectory $companion
        } else {
            Invoke-Pnpm -ArgumentList @('format') -WorkingDirectory $companion
            Invoke-Pnpm -ArgumentList @('lint') -WorkingDirectory $companion
            Invoke-Pnpm -ArgumentList @('typecheck') -WorkingDirectory $companion
            Invoke-Pnpm -ArgumentList @('test') -WorkingDirectory $companion
        }
    }
    'contract' {
        if ($Target -ne 'all') { throw 'contract target must be all' }
        Initialize-BackendTestRuntime
        Invoke-Compose -ArgumentList @('up', '-d', '--wait', 'db')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'alembic', 'upgrade', 'head')
        $openApiPath = Join-Path $repoRoot 'apps/web/openapi.json'
        $schemaPath = Join-Path $repoRoot 'apps/web/src/api/schema.d.ts'
        $beforeOpenApi = (Get-FileHash -LiteralPath $openApiPath -Algorithm SHA256).Hash
        $beforeSchema = (Get-FileHash -LiteralPath $schemaPath -Algorithm SHA256).Hash
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'backend', 'uv', 'run', 'python', '-m', 'scripts.export_openapi')
        Invoke-Compose -ArgumentList @('run', '--rm', '--no-deps', 'frontend', 'pnpm', 'openapi:generate')
        $afterOpenApi = (Get-FileHash -LiteralPath $openApiPath -Algorithm SHA256).Hash
        $afterSchema = (Get-FileHash -LiteralPath $schemaPath -Algorithm SHA256).Hash
        if ($beforeOpenApi -ne $afterOpenApi -or $beforeSchema -ne $afterSchema) {
            throw 'OpenAPI or generated TypeScript drift detected; generated files were refreshed.'
        }
        Invoke-Pnpm -ArgumentList @('run', 'contract:check') -WorkingDirectory (Join-Path $repoRoot 'apps/desktop')
    }
    'build' {
        if ($Target -ne 'all') { throw 'build target must be all' }
        $productionConfig = Get-ComposeConfig -ComposeFiles $productionComposeFiles
        $testConfig = Get-ComposeConfig -ComposeFiles $testComposeFiles
        if ($productionConfig.services.backend.build.target -ne 'runtime' -or $productionConfig.services.frontend.build.target -ne 'runtime') {
            throw 'Production Compose must select runtime targets for Backend and Frontend.'
        }
        if ($testConfig.services.backend.build.target -ne 'dev' -or $testConfig.services.frontend.build.target -ne 'dev') {
            throw 'Spec 002 test overlay must retain dev targets for G1/G2.'
        }
        Write-Output 'Compose target separation: G3/G4=runtime via compose.yaml; G1/G2=dev via compose.yaml + compose.spec002.yaml.'
        Invoke-Compose -ComposeFiles $productionComposeFiles -ArgumentList @('build', 'backend', 'frontend')
        Get-ProductionImageSummary -Service backend
        Get-ProductionImageSummary -Service frontend
        $companion = Join-Path $repoRoot 'apps/desktop'
        $electronZipName = 'electron-v43.4.1-win32-x64.zip'
        $electronZipSha256 = 'C2EF9A5F65472C34D14BD3E67B7D14E66B0C01F124ABA45263D6A4232160E13A'
        $cacheRoots = @()
        if ($env:JOBPILOT_ELECTRON_ZIP_DIR) {
            $cacheRoots += $env:JOBPILOT_ELECTRON_ZIP_DIR
        }
        if ($env:LOCALAPPDATA) {
            $cacheRoots += (Join-Path $env:LOCALAPPDATA 'electron/Cache')
        }
        $verifiedElectronZip = foreach ($cacheRoot in ($cacheRoots | Select-Object -Unique)) {
            if (-not (Test-Path -LiteralPath $cacheRoot)) { continue }
            foreach ($candidate in (Get-ChildItem -LiteralPath $cacheRoot -Filter $electronZipName -File -Recurse)) {
                if ((Get-FileHash -LiteralPath $candidate.FullName -Algorithm SHA256).Hash -eq $electronZipSha256) {
                    $candidate
                    break
                }
            }
        }
        $verifiedElectronZip = $verifiedElectronZip | Select-Object -First 1
        if ($verifiedElectronZip) {
            $env:JOBPILOT_ELECTRON_ZIP_DIR = $verifiedElectronZip.DirectoryName
            Write-Output "Using verified cached Electron archive: $($verifiedElectronZip.FullName)"
        } elseif ($env:JOBPILOT_ELECTRON_ZIP_DIR) {
            throw "JOBPILOT_ELECTRON_ZIP_DIR does not contain the expected verified $electronZipName archive."
        }
        Invoke-Pnpm -ArgumentList @('install', '--frozen-lockfile') -WorkingDirectory $companion
        Invoke-Pnpm -ArgumentList @('build') -WorkingDirectory $companion
        Invoke-Pnpm -ArgumentList @('make', '--', '--platform', 'win32', '--arch', 'x64') -WorkingDirectory $companion
        $packagedAsar = Join-Path $companion 'out/JobPilotCompanion-win32-x64/resources/app.asar'
        $asarCommand = @('pnpm', 'exec', 'asar', 'list', $packagedAsar)
        $asarManifest = if (Test-Path -LiteralPath $localCorepack) {
            Invoke-Captured -FilePath $localCorepack -ArgumentList $asarCommand -WorkingDirectory $companion
        } else {
            Invoke-Captured -FilePath 'pnpm' -ArgumentList $asarCommand[1..($asarCommand.Length - 1)] -WorkingDirectory $companion
        }
        $asarEntries = @(
            $asarManifest -split "`r?`n" |
                ForEach-Object { $_.Trim().TrimStart([char[]]@('\', '/')).Replace('\', '/') }
        )
        $privacyProbeFailedClosed = $false
        try {
            Assert-PackagedAsarPrivacy -Entries @('.tmp-g3-probe-user-data/Network/Cookies') | Out-Null
        } catch {
            if ($_.Exception.Message -like 'Packaged app.asar privacy audit failed:*') {
                $privacyProbeFailedClosed = $true
            } else {
                throw
            }
        }
        if (-not $privacyProbeFailedClosed) {
            throw 'Packaged app.asar privacy audit did not fail closed for the adversarial G3 probe.'
        }
        Write-Output 'Packaged app.asar privacy audit fail-closed probe: PASS.'
        Assert-PackagedAsarPrivacy -Entries $asarEntries
        foreach ($requiredEntry in @('dist/src/main.js', 'dist/src/preload.js', 'dist/src/control.js', 'src/control.html')) {
            if ($asarEntries -notcontains $requiredEntry) {
                throw "Packaged app.asar is missing required Companion resource: $requiredEntry"
            }
        }
        if ($asarEntries -contains 'dist/src/control.html') {
            throw 'Packaged control page layout drifted from src/control.html.'
        }
        $rendererProbe = @'
const asar = require('@electron/asar');
const archive = process.argv[1];
const renderer = asar.extractFile(archive, 'dist\\src\\control.js').toString('utf8');
const html = asar.extractFile(archive, 'src\\control.html').toString('utf8');
const forbidden = [/\bexports\b/u, /\bmodule\b/u, /\brequire\s*\(/u];
if (forbidden.some((pattern) => pattern.test(renderer))) {
  throw new Error('packaged_control_renderer_contains_commonjs_global');
}
if (!html.includes('<script src="../dist/src/control.js"></script>')) {
  throw new Error('packaged_control_renderer_reference_invalid');
}
new Function(renderer);
console.log('Packaged control renderer semantics: browser script; CommonJS globals=0.');
'@
        $rendererEvidence = Invoke-Captured -FilePath 'node' -ArgumentList @('-e', $rendererProbe, $packagedAsar) -WorkingDirectory $companion
        Write-Output $rendererEvidence
        Write-Output 'Packaged app.asar resources: dist/src/main.js, dist/src/preload.js, dist/src/control.js, src/control.html.'
        $artifacts = @(
            Get-ChildItem -LiteralPath (Join-Path $companion 'out/make') -File -Recurse
            Get-Item -LiteralPath (Join-Path $companion 'out/JobPilotCompanion-win32-x64/JobPilotCompanion.exe')
            Get-Item -LiteralPath $packagedAsar
        )
        if (-not $artifacts) { throw 'Electron Forge produced no Windows artifacts.' }
        $hashLines = foreach ($artifact in $artifacts) {
            $hash = Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256
            "$($hash.Hash.ToLowerInvariant())  $($artifact.FullName.Substring($companion.Length + 1).Replace('\', '/'))"
        }
        $hashLines | Set-Content -LiteralPath (Join-Path $companion 'out/SHA256SUMS.txt') -Encoding utf8
        Write-Output $hashLines
    }
}

$finishedAt = Get-Date
Write-Output "Spec 002 $Layer/$Target passed at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
