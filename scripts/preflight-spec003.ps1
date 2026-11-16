param(
    [Alias('ProjectName')]
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ComposeProject = 'jobpilot-spec003-impl',

    [ValidateSet('implementation', 'acceptance')]
    [string]$Role = 'implementation'
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$expectedProject = if ($Role -eq 'acceptance') { 'jobpilot-spec003-acceptance' } else { 'jobpilot-spec003-impl' }
$minimumFreeDiskGbByRole = @{
    implementation = 10
    acceptance = 5
}
$requiredFreeDiskGb = $minimumFreeDiskGbByRole[$Role]
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$failures = [System.Collections.Generic.List[string]]::new()
$implementationPort = if ($Role -eq 'acceptance') { 8080 } else { 18083 }

function Write-Check {
    param([string]$Name, [bool]$Passed, [string]$Detail)
    $status = if ($Passed) { 'PASS' } else { 'FAIL' }
    Write-Output ("[{0}] {1}: {2}" -f $status, $Name, $Detail)
    if (-not $Passed) { $failures.Add("${Name}: ${Detail}") }
}

function Invoke-Captured {
    param([string]$FilePath, [string[]]$ArgumentList)
    $output = & $FilePath @ArgumentList 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        throw "${FilePath} $($ArgumentList -join ' ') failed: $($output.Trim())"
    }
    return $output.Trim()
}

if ($ComposeProject -ne $expectedProject) {
    throw "Spec 003 $Role must use Compose project '$expectedProject'."
}
if ($ComposeProject -eq 'jobpilot' -or $ComposeProject -notmatch 'spec003') {
    throw 'Spec 003 checks refuse the product Compose project and require an isolated spec003 project.'
}

Set-Location $repoRoot
$env:JOBPILOT_PORT = [string]$implementationPort
Write-Output "Spec 003 G0/$Role started at $($startedAt.ToString('o'))"
Write-Output "Repository: $repoRoot"

$gitStatus = Invoke-Captured -FilePath 'git' -ArgumentList @('status', '--short')
$workspaceDetail = if ($gitStatus) { "existing changes detected and preserved:`n$gitStatus" } else { 'clean workspace' }
Write-Check -Name 'workspace ownership' -Passed $true -Detail $workspaceDetail

try {
    $dockerVersion = Invoke-Captured -FilePath 'docker' -ArgumentList @('version', '--format', '{{.Server.Version}}')
    $composeVersion = Invoke-Captured -FilePath 'docker' -ArgumentList @('compose', 'version', '--short')
    Write-Check -Name 'Docker daemon and Compose' -Passed $true -Detail "Docker $dockerVersion; Compose $composeVersion"
} catch {
    Write-Check -Name 'Docker daemon and Compose' -Passed $false -Detail $_.Exception.Message
}

$os = Get-CimInstance Win32_OperatingSystem
$isWindows11 = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT -and [Environment]::OSVersion.Version.Build -ge 22000
Write-Check -Name 'Windows 11' -Passed $isWindows11 -Detail "$($os.Caption) build $([Environment]::OSVersion.Version.Build)"

try {
    if (Test-Path -LiteralPath (Join-Path $localNodeDirectory 'node.exe')) {
        $env:PATH = "$localNodeDirectory;$env:PATH"
    }
    $nodeVersion = Invoke-Captured -FilePath 'node' -ArgumentList @('--version')
    $pnpmVersion = Invoke-Captured -FilePath 'pnpm' -ArgumentList @('--version')
    Write-Check -Name 'Node runtime' -Passed ($nodeVersion -eq 'v24.13.0') -Detail "expected v24.13.0; actual $nodeVersion"
    Write-Check -Name 'pnpm runtime' -Passed ($pnpmVersion -eq '11.20.0') -Detail "expected 11.20.0; actual $pnpmVersion"
} catch {
    Write-Check -Name 'Node and pnpm' -Passed $false -Detail $_.Exception.Message
}

try {
    $uvVersion = Invoke-Captured -FilePath 'uv' -ArgumentList @('--version')
    Write-Check -Name 'Python uv runtime' -Passed ($uvVersion.Length -gt 0) -Detail $uvVersion
} catch {
    Write-Check -Name 'Python uv runtime' -Passed $false -Detail $_.Exception.Message
}

$driveName = [System.IO.Path]::GetPathRoot($repoRoot).TrimEnd(':', '\')
$drive = Get-PSDrive -Name $driveName
$freeGb = [math]::Round($drive.Free / 1GB, 2)
$cpuCount = [Environment]::ProcessorCount
$memoryGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
Write-Check -Name 'host resources' -Passed ($freeGb -ge $requiredFreeDiskGb -and $cpuCount -ge 2 -and $memoryGb -ge 4) -Detail "role=$Role; CPU=$cpuCount; RAM=${memoryGb}GB; free disk=${freeGb}GB; required free disk>=${requiredFreeDiskGb}GB"

$listeners = @(Get-NetTCPConnection -LocalPort $implementationPort -State Listen -ErrorAction SilentlyContinue)
$portDetail = if ($listeners.Count -eq 0) {
    "isolated port $implementationPort available; Backend and PostgreSQL remain internal-only"
} else {
    "$implementationPort occupied by pid=$((($listeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ',')); no process was modified"
}
Write-Check -Name 'host port ownership' -Passed ($listeners.Count -eq 0) -Detail $portDetail

foreach ($composeCase in @(
    @{ Name = 'source test Compose'; Files = @('-f', 'compose.yaml', '-f', 'compose.spec003.yaml') },
    @{ Name = 'source development Compose'; Files = @('-f', 'compose.yaml', '-f', 'compose.dev.yaml') }
)) {
    try {
        $arguments = @('compose', '--project-name', $ComposeProject) + $composeCase.Files + @('config', '--quiet')
        Invoke-Captured -FilePath 'docker' -ArgumentList $arguments | Out-Null
        Write-Check -Name $composeCase.Name -Passed $true -Detail 'configuration valid'
    } catch {
        Write-Check -Name $composeCase.Name -Passed $false -Detail $_.Exception.Message
    }
}

$desktopProbeEnvironment = @{
    POSTGRES_PASSWORD = 'synthetic-preflight-only'
    DATABASE_URL = 'postgresql+asyncpg://jobpilot:synthetic-preflight-only@db:5432/jobpilot'
    CHECKPOINT_DATABASE_URL = 'postgresql://jobpilot:synthetic-preflight-only@db:5432/jobpilot?sslmode=disable'
    AUTOMATION_MASTER_KEY = 'c3ludGhldGljLXByZWZsaWdodC1rZXktMDAwMDAwMDA='
}
try {
    foreach ($entry in $desktopProbeEnvironment.GetEnumerator()) { Set-Item -Path "Env:$($entry.Key)" -Value $entry.Value }
    Invoke-Captured -FilePath 'docker' -ArgumentList @('compose', '--project-name', 'jobpilot', '-f', 'compose.desktop.yaml', 'config', '--quiet') | Out-Null
    Write-Check -Name 'packaged desktop Compose' -Passed $true -Detail 'image-only configuration valid'
} catch {
    Write-Check -Name 'packaged desktop Compose' -Passed $false -Detail $_.Exception.Message
} finally {
    foreach ($entry in $desktopProbeEnvironment.GetEnumerator()) { Remove-Item -Path "Env:$($entry.Key)" -ErrorAction SilentlyContinue }
}

try {
    $manifestPath = Join-Path $repoRoot 'runtime-manifest.json'
    $manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    $manifestValid = $manifest.schema_version -eq 1 -and
        $manifest.compose_project -eq 'jobpilot' -and
        $manifest.compose_file -eq 'compose.desktop.yaml' -and
        [Uri]::new([string]$manifest.frontend_origin).Host -in @('127.0.0.1', 'localhost') -and
        @($manifest.required_services).Count -eq 3 -and
        @($manifest.required_services | Where-Object { $_ -notin @('db', 'backend', 'frontend') }).Count -eq 0 -and
        [string]$manifest.backend_image -match ':v0\.3\.0$' -and
        [string]$manifest.frontend_image -match ':v0\.3\.0$'
    Write-Check -Name 'Runtime Manifest' -Passed $manifestValid -Detail 'schema/project/origin/services/versioned images validated'
} catch {
    Write-Check -Name 'Runtime Manifest' -Passed $false -Detail $_.Exception.Message
}

foreach ($context in @('apps/api', 'apps/web', 'apps/desktop', 'tests/e2e')) {
    $ignorePath = Join-Path $repoRoot "$context/.dockerignore"
    if (-not (Test-Path -LiteralPath $ignorePath)) {
        Write-Check -Name ".dockerignore $context" -Passed $false -Detail 'missing'
        continue
    }
    $ignore = Get-Content -LiteralPath $ignorePath -Raw
    $requiredPattern = if ($context -eq 'apps/api') { '(?m)^\.venv\s*$' } else { '(?m)^node_modules\s*$' }
    Write-Check -Name ".dockerignore $context" -Passed ($ignore -match $requiredPattern) -Detail 'dependency and generated-output exclusions present'
}

$generatedDirectories = @(
    'tests/e2e/playwright-report',
    'tests/e2e/test-results',
    'apps/desktop/out',
    'apps/desktop/.vite',
    'apps/desktop/test-results'
)
$repoPrefix = [System.IO.Path]::GetFullPath($repoRoot + [System.IO.Path]::DirectorySeparatorChar)
foreach ($relativePath in $generatedDirectories) {
    $absolutePath = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $relativePath))
    Write-Check -Name "generated directory $relativePath" -Passed ($absolutePath.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase)) -Detail 'output is scoped below repository'
}

$testDataRoot = Join-Path ([System.IO.Path]::GetTempPath()) $ComposeProject
$userDataPath = Join-Path $testDataRoot 'companion-user-data'
$tempPrefix = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$resolvedTestRoot = [System.IO.Path]::GetFullPath($testDataRoot)
$isolatedPath = $resolvedTestRoot.StartsWith($tempPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and $resolvedTestRoot -ne $tempPrefix
if ($isolatedPath) {
    New-Item -ItemType Directory -Force -Path $userDataPath | Out-Null
    $probe = Join-Path $userDataPath '.write-probe'
    Set-Content -LiteralPath $probe -Value 'synthetic-only' -NoNewline
    Remove-Item -LiteralPath $probe
}
Write-Check -Name 'isolated Companion userData' -Passed $isolatedPath -Detail $userDataPath

$existingProjects = @()
try {
    $existingProjects = @(& docker compose ls --format json 2>$null | ConvertFrom-Json | Select-Object -ExpandProperty Name)
} catch {
    $existingProjects = @()
}
$projectCollision = $existingProjects -contains $ComposeProject
Write-Check -Name 'database and Worker isolation' -Passed (-not $projectCollision) -Detail $(if ($projectCollision) { "$ComposeProject already running" } else { "$ComposeProject reserved; product and acceptance projects untouched" })

$finishedAt = Get-Date
Write-Output "Spec 003 G0/$Role finished at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
if ($failures.Count -gt 0) {
    Write-Error ("G0 failed:`n- " + ($failures -join "`n- "))
    exit 1
}
Write-Output 'G0 passed.'
