#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v git >/dev/null 2>&1; then
  echo "[错误] 未检测到 git 命令，请先安装 git 后重试。" >&2
  exit 1
fi

echo "[更新] 正在从远程仓库拉取最新代码 (git pull --ff-only)..."
if ! git -C "$SCRIPT_DIR" pull --ff-only; then
  echo "[错误] 拉取更新失败：请检查网络连接，或确认本地没有未提交的修改冲突。" >&2
  echo "       如仅需重新安装当前本地插件文件，请运行：bash \"$SCRIPT_DIR/install-macos-linux.sh\"" >&2
  exit 1
fi

echo ""
echo "[安装] 正在同步最新三件套插件到本机（已有 config.json / wallpaper.json 与 API Key 会自动保留）..."
exec bash "$SCRIPT_DIR/install-macos-linux.sh" "$@"
