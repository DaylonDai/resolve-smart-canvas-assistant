#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
SOURCE_DIR="${SCRIPT_DIR}/../plugin/com.mokeaigc.resolve.autofill"
RESOLVE_SUPPORT="/Library/Application Support/Blackmagic Design/DaVinci Resolve"
TARGET_ROOT="${RESOLVE_SUPPORT}/Workflow Integration Plugins"
TARGET_DIR="${TARGET_ROOT}/com.mokeaigc.resolve.autofill"
BRIDGE_SOURCE="${RESOLVE_SUPPORT}/Developer/Workflow Integrations/Examples/SamplePlugin/WorkflowIntegration.node"

if [[ ! -f "${BRIDGE_SOURCE}" ]]; then
  echo "未找到 Resolve 官方 WorkflowIntegration.node。请先安装 DaVinci Resolve Studio 19、20 或 21。"
  exit 1
fi

if [[ ! -d "${SOURCE_DIR}" ]]; then
  echo "插件源目录不存在：${SOURCE_DIR}"
  exit 1
fi

sudo mkdir -p "${TARGET_ROOT}"
sudo rm -rf "${TARGET_DIR}"
sudo cp -R "${SOURCE_DIR}" "${TARGET_DIR}"
sudo cp "${BRIDGE_SOURCE}" "${TARGET_DIR}/WorkflowIntegration.node"

echo "安装完成：${TARGET_DIR}"
echo "请完全重启 Resolve，然后打开：工作区 → 工作流程集成 → 智能画幅助手"
