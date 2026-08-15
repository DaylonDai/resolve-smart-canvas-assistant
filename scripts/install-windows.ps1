$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceDir = Join-Path $ScriptDir "..\plugin\com.mokeaigc.resolve.autofill"
$ResolveSupport = Join-Path $env:ProgramData "Blackmagic Design\DaVinci Resolve\Support"
$TargetRoot = Join-Path $ResolveSupport "Workflow Integration Plugins"
$TargetDir = Join-Path $TargetRoot "com.mokeaigc.resolve.autofill"
$BridgeSource = Join-Path $ResolveSupport "Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node"

if (-not (Test-Path $BridgeSource)) {
    throw "未找到 Resolve 官方 WorkflowIntegration.node。请先安装 DaVinci Resolve Studio 19、20 或 21。"
}

New-Item -ItemType Directory -Path $TargetRoot -Force | Out-Null
if (Test-Path $TargetDir) { Remove-Item $TargetDir -Recurse -Force }
Copy-Item $SourceDir $TargetDir -Recurse
Copy-Item $BridgeSource (Join-Path $TargetDir "WorkflowIntegration.node") -Force

Write-Host "安装完成。请完全重启 Resolve，然后打开：工作区 > 工作流程集成 > 智能画幅助手"
