#!/bin/zsh
set -euo pipefail

TARGET_DIR="/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.mokeaigc.resolve.autofill"
sudo rm -rf "${TARGET_DIR}"
echo "智能画幅助手已卸载。请重启 Resolve。"
