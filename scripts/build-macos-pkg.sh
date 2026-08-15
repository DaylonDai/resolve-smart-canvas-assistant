#!/bin/zsh
set -euo pipefail
export COPYFILE_DISABLE=1

SCRIPT_DIR="${0:A:h}"
PROJECT_DIR="${SCRIPT_DIR:h}"
PLUGIN_SOURCE="${PROJECT_DIR}/plugin/com.mokeaigc.resolve.autofill"
POSTINSTALL_SOURCE="${SCRIPT_DIR}/pkg/postinstall"
OUTPUT_DIR="${PROJECT_DIR}/插件/易安装版本"
OUTPUT_PKG="${OUTPUT_DIR}/智能画幅助手-安装器-v0.2.7.pkg"
WORK_DIR="$(mktemp -d /tmp/resolve-smart-canvas-pkg.XXXXXX)"
PAYLOAD_ROOT="${WORK_DIR}/root"
PACKAGE_SCRIPTS="${WORK_DIR}/scripts"
PAYLOAD_PLUGIN="${PAYLOAD_ROOT}/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.mokeaigc.resolve.autofill"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

if [[ ! -f "${PLUGIN_SOURCE}/manifest.xml" ]]; then
  echo "找不到插件源文件：${PLUGIN_SOURCE}" >&2
  exit 1
fi

mkdir -p "${PAYLOAD_PLUGIN}" "${PACKAGE_SCRIPTS}" "${OUTPUT_DIR}"
/bin/cp -R -X "${PLUGIN_SOURCE}/." "${PAYLOAD_PLUGIN}/"
xattr -cr "${PAYLOAD_ROOT}"
find "${PAYLOAD_ROOT}" -name '._*' -delete
cp "${POSTINSTALL_SOURCE}" "${PACKAGE_SCRIPTS}/postinstall"
chmod 755 "${PACKAGE_SCRIPTS}/postinstall"

pkgbuild \
  --root "${PAYLOAD_ROOT}" \
  --scripts "${PACKAGE_SCRIPTS}" \
  --identifier "com.mokeaigc.resolve.autofill.installer" \
  --version "0.2.7" \
  --install-location "/" \
  "${OUTPUT_PKG}"

echo "安装包已生成：${OUTPUT_PKG}"
