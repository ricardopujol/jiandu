# Builds the native hook helper (Native AOT) into .harness/hook-helper.exe
#
# vswhere.exe must be on PATH or the ILCompiler targets emit a malformed link
# command and fail with MSB3073 / exit code 123 -- the error names link.exe, so
# it reads like a missing linker when the linker is actually present and fine.
#
# Fallback: with no `dotnet` on PATH, or when the AOT publish fails (no .NET 10
# SDK, no Visual Studio C++ tools), the same hook-helper.cs is compiled with the
# .NET Framework's csc.exe that ships with Windows. That helper works the same
# but pays CLR startup on every hook (~36 ms instead of ~5 ms; see the csproj).

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot

function Build-WithFrameworkCsc([string]$reason) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path $csc)) { throw "$reason, and the .NET Framework compiler is missing at $csc" }
    $harness = Join-Path $repo '.harness'
    New-Item -ItemType Directory -Force $harness | Out-Null
    $exe = Join-Path $harness 'hook-helper.exe'
    & $csc /nologo /optimize+ "/out:$exe" (Join-Path $PSScriptRoot 'hook-helper.cs')
    if ($LASTEXITCODE -ne 0) { throw "csc.exe failed with $LASTEXITCODE" }
    Write-Host "hook-helper.exe -> $exe (slower .NET Framework build: $reason; install the .NET 10 SDK and the VS C++ tools for the ~5 ms Native AOT helper)"
}

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    Build-WithFrameworkCsc 'dotnet is not on PATH'
    return
}

$installer = 'C:\Program Files (x86)\Microsoft Visual Studio\Installer'

if (Test-Path (Join-Path $installer 'vswhere.exe')) {
    $env:PATH = "$installer;$env:PATH"
} else {
    Write-Warning "vswhere.exe not found at $installer - Native AOT publish will likely fail."
}

$out = Join-Path $repo '.harness\aot'
dotnet publish (Join-Path $PSScriptRoot 'hook-helper.csproj') -c Release -o $out
if ($LASTEXITCODE -ne 0) {
    Build-WithFrameworkCsc "dotnet publish failed with $LASTEXITCODE"
    return
}

Copy-Item (Join-Path $out 'hook-helper.exe') (Join-Path $repo '.harness\hook-helper.exe') -Force
Write-Host "hook-helper.exe -> $(Join-Path $repo '.harness\hook-helper.exe')"
