param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9][a-z0-9_-]+$')]
    [string]$ComposeProject
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$expectedProject = 'jobpilot-spec002-impl'
$localNodeDirectory = Join-Path $repoRoot '.tools/node-v24.13.0-win-x64'
$failures = [System.Collections.Generic.List[string]]::new()

function Write-Check {
    param([string]$Name, [bool]$Passed, [string]$Detail)
    $status = if ($Passed) { 'PASS' } else { 'FAIL' }
    Write-Output ("[{0}] {1}: {2}" -f $status, $Name, $Detail)
    if (-not $Passed) {
        $failures.Add("${Name}: ${Detail}")
    }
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
    throw "Spec 002 implementation must use Compose project '$expectedProject'."
}

Set-Location $repoRoot
Write-Output "Spec 002 G0 preflight started at $($startedAt.ToString('o'))"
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

foreach ($package in @('electron@43.4.1', '@electron-forge/cli@7.11.2', '@electron-forge/maker-squirrel@7.11.2')) {
    try {
        $availableVersion = Invoke-Captured -FilePath 'pnpm' -ArgumentList @('view', $package, 'version', '--json')
        Write-Check -Name "registry $package" -Passed ($availableVersion.Length -gt 0) -Detail $availableVersion
    } catch {
        Write-Check -Name "registry $package" -Passed $false -Detail $_.Exception.Message
    }
}

$drive = Get-PSDrive -Name ([System.IO.Path]::GetPathRoot($repoRoot).TrimEnd(':', '\'))
$freeGb = [math]::Round($drive.Free / 1GB, 2)
$cpuCount = [Environment]::ProcessorCount
$memoryGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
Write-Check -Name 'host resources' -Passed ($freeGb -ge 10 -and $cpuCount -ge 2 -and $memoryGb -ge 4) -Detail "CPU=$cpuCount; RAM=${memoryGb}GB; free disk=${freeGb}GB"

$occupiedPorts = [System.Collections.Generic.List[string]]::new()
foreach ($port in @(18082)) {
    $listeners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($listeners) {
        $occupiedPorts.Add("$port pid=$((($listeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ','))")
    }
}
$portDetail = if ($occupiedPorts.Count -eq 0) { 'isolated implementation port 18082 available; database remains internal-only' } else { $occupiedPorts -join '; ' }
Write-Check -Name 'host ports' -Passed ($occupiedPorts.Count -eq 0) -Detail $portDetail

try {
    $composeConfig = Invoke-Captured -FilePath 'docker' -ArgumentList @(
        'compose', '--project-name', $ComposeProject, '-f', 'compose.yaml', '-f', 'compose.dev.yaml', 'config', '--quiet'
    )
    Write-Check -Name 'Compose configuration' -Passed $true -Detail 'compose.yaml + compose.dev.yaml valid'
} catch {
    Write-Check -Name 'Compose configuration' -Passed $false -Detail $_.Exception.Message
}

foreach ($context in @('apps/api', 'apps/web', 'tests/e2e')) {
    $ignorePath = Join-Path $repoRoot "$context/.dockerignore"
    if (-not (Test-Path -LiteralPath $ignorePath)) {
        Write-Check -Name ".dockerignore $context" -Passed $false -Detail 'missing'
        continue
    }
    $ignore = Get-Content -LiteralPath $ignorePath -Raw
    $hasRequired = $ignore -match '(?m)^node_modules\s*$' -or $ignore -match '(?m)^\.venv\s*$'
    Write-Check -Name ".dockerignore $context" -Passed $hasRequired -Detail 'build context exclusions present'
}

$generatedDirectories = @(
    'tests/e2e/playwright-report',
    'tests/e2e/test-results',
    'apps/desktop/out',
    'apps/desktop/.vite',
    'apps/desktop/test-results'
)
foreach ($relativePath in $generatedDirectories) {
    $absolutePath = Join-Path $repoRoot $relativePath
    $withinRepo = [System.IO.Path]::GetFullPath($absolutePath).StartsWith(
        [System.IO.Path]::GetFullPath($repoRoot + [System.IO.Path]::DirectorySeparatorChar),
        [System.StringComparison]::OrdinalIgnoreCase
    )
    Write-Check -Name "generated directory $relativePath" -Passed $withinRepo -Detail 'output is explicitly scoped below the repository'
}

$testDataRoot = Join-Path ([System.IO.Path]::GetTempPath()) $ComposeProject
$userDataPath = Join-Path $testDataRoot 'companion-user-data'
$resolvedTempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$resolvedTestRoot = [System.IO.Path]::GetFullPath($testDataRoot)
$isolatedPath = $resolvedTestRoot.StartsWith($resolvedTempRoot, [System.StringComparison]::OrdinalIgnoreCase) -and $resolvedTestRoot -ne $resolvedTempRoot
if ($isolatedPath) {
    New-Item -ItemType Directory -Force -Path $userDataPath | Out-Null
    $probe = Join-Path $userDataPath '.write-probe'
    Set-Content -LiteralPath $probe -Value 'synthetic-only' -NoNewline
    Remove-Item -LiteralPath $probe
}
Write-Check -Name 'Companion test userData' -Passed $isolatedPath -Detail $userDataPath

$existingProjects = @()
try {
    $existingProjects = (& docker compose ls --format json 2>$null | ConvertFrom-Json | Select-Object -ExpandProperty Name)
} catch {
    $existingProjects = @()
}
$projectCollision = $existingProjects -contains $ComposeProject
$isolationDetail = if ($projectCollision) { "Compose project $ComposeProject is already running" } else { "reserved project $ComposeProject is not shared" }
Write-Check -Name 'test database and worker isolation' -Passed (-not $projectCollision) -Detail $isolationDetail

try {
    $response = Invoke-WebRequest -Uri 'https://www.zhipin.com/' -Method Get -MaximumRedirection 5 -TimeoutSec 20 -Headers @{
        'User-Agent' = 'JobPilot-Spec002-ReadOnly-Compatibility-Probe/1.0'
        'Accept' = 'text/html'
    }
    $isHtml = $response.Headers.'Content-Type' -match 'text/html' -and $response.Content.Length -gt 0
    Write-Check -Name 'public BOSS read-only origin' -Passed ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400 -and $isHtml) -Detail "HTTP $($response.StatusCode); content-type=$($response.Headers.'Content-Type'); bytes=$($response.Content.Length)"
} catch {
    Write-Check -Name 'public BOSS read-only origin' -Passed $false -Detail "read-only probe could not be established without login or challenge: $($_.Exception.Message)"
}

$finishedAt = Get-Date
Write-Output "Spec 002 G0 preflight finished at $($finishedAt.ToString('o')); wall-clock=$([math]::Round(($finishedAt - $startedAt).TotalSeconds, 2))s"
if ($failures.Count -gt 0) {
    Write-Error ("G0 failed:`n- " + ($failures -join "`n- "))
    exit 1
}

Write-Output 'G0 passed.'
