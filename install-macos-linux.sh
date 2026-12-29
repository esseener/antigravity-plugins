#!/usr/bin/env bash
set -euo pipefail

TARGET_HOME="${HOME:-}"
SKIP_ROUTER=0
SKIP_WALLPAPER=0
SKIP_HOUSEKEEPER=0
SKIP_CONFIG_TEMPLATE=0

usage() {
  cat <<'EOF'
用法: bash install-macos-linux.sh [选项]

选项:
  --target-home <dir>     指定目标用户主目录 (默认: $HOME)
  --skip-router           跳过安装 orzic-router
  --skip-wallpaper        跳过安装 agy-iqpi-wallpaper
  --skip-housekeeper      跳过安装 antigravity-housekeeper
  --skip-config-template  跳过初始化默认配置模板
  -h, --help              显示此帮助信息
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-home)
      if [[ $# -lt 2 || -z "${2}" || "${2}" == -* || "${2}" =~ ^[[:space:]]*$ ]]; then
        echo "[错误] --target-home 需要提供有效的非空目录路径（且不能以 - 开头）。" >&2
        exit 1
      fi
      TARGET_HOME="$2"
      shift 2
      ;;
    --target-home=*)
      TARGET_HOME="${1#*=}"
      if [[ -z "$TARGET_HOME" || "$TARGET_HOME" == -* || "$TARGET_HOME" =~ ^[[:space:]]*$ ]]; then
        echo "[错误] --target-home 不能为空或以 - 开头。" >&2
        exit 1
      fi
      shift
      ;;
    --skip-router)
      SKIP_ROUTER=1
      shift
      ;;
    --skip-wallpaper)
      SKIP_WALLPAPER=1
      shift
      ;;
    --skip-housekeeper)
      SKIP_HOUSEKEEPER=1
      shift
      ;;
    --skip-config-template)
      SKIP_CONFIG_TEMPLATE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[错误] 未知参数：$1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "$TARGET_HOME" || "$TARGET_HOME" == -* || "$TARGET_HOME" =~ ^[[:space:]]*$ ]]; then
  echo "[错误] 无法确定目标主目录，请使用 --target-home <dir> 指定有效目录。" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PLUGINS_ROOT="${TARGET_HOME%/}/.gemini/config/plugins"
INSTALLED_NAMES=()
INSTALLED_PATHS=()
INSTALLED_COUNT=0

install_plugin_safely() {
  local plugin_name="$1"
  local src_dir="${SCRIPT_DIR}/plugins/${plugin_name}"
  local dest_dir="${PLUGINS_ROOT}/${plugin_name}"

  if [[ ! -d "$src_dir" ]]; then
    echo "[错误] 安装包缺少插件目录：$src_dir" >&2
    exit 1
  fi

  mkdir -p -- "$PLUGINS_ROOT"

  if [[ -L "$dest_dir" ]]; then
    echo "[错误] 目标插件路径为符号链接，出于安全策略拒绝覆盖：$dest_dir" >&2
    exit 1
  fi

  local stage_dir="${PLUGINS_ROOT}/.tmp-${plugin_name}-$$"
  local backup_dir="${PLUGINS_ROOT}/.bak-${plugin_name}-$$"
  rm -rf -- "$stage_dir" "$backup_dir"

  cp -R -- "$src_dir" "$stage_dir"

  if [[ -e "$dest_dir" ]]; then
    mv -- "$dest_dir" "$backup_dir"
  fi

  if ! mv -- "$stage_dir" "$dest_dir"; then
    if [[ ( -e "$backup_dir" || -L "$backup_dir" ) && ! -e "$dest_dir" && ! -L "$dest_dir" ]]; then
      mv -- "$backup_dir" "$dest_dir"
    fi
    rm -rf -- "$stage_dir"
    echo "[错误] 写入插件目录失败：$dest_dir" >&2
    exit 1
  fi

  rm -rf -- "$backup_dir"
}

echo ""
echo "=================================================="
echo "  Antigravity 插件安装器 (macOS / Linux)"
echo "=================================================="
echo "目标用户目录: $TARGET_HOME"
echo "插件安装目录: $PLUGINS_ROOT"
echo ""

if [[ "$SKIP_ROUTER" -eq 0 ]]; then
  install_plugin_safely "orzic-router"
  ROUTER_DEST="${PLUGINS_ROOT}/orzic-router"
  echo "[成功] 已安装插件 orzic-router -> $ROUTER_DEST"
  INSTALLED_NAMES+=("orzic-router")
  INSTALLED_PATHS+=("$ROUTER_DEST")
  INSTALLED_COUNT=$((INSTALLED_COUNT + 1))
else
  echo "[跳过] 已跳过 orzic-router 安装 (--skip-router)"
fi

if [[ "$SKIP_WALLPAPER" -eq 0 ]]; then
  install_plugin_safely "agy-iqpi-wallpaper"
  WALLPAPER_DEST="${PLUGINS_ROOT}/agy-iqpi-wallpaper"
  echo "[成功] 已安装插件 agy-iqpi-wallpaper -> $WALLPAPER_DEST"
  INSTALLED_NAMES+=("agy-iqpi-wallpaper")
  INSTALLED_PATHS+=("$WALLPAPER_DEST")
  INSTALLED_COUNT=$((INSTALLED_COUNT + 1))
else
  echo "[跳过] 已跳过 agy-iqpi-wallpaper 安装 (--skip-wallpaper)"
fi

if [[ "$SKIP_HOUSEKEEPER" -eq 0 ]]; then
  install_plugin_safely "antigravity-housekeeper"
  HK_DEST="${PLUGINS_ROOT}/antigravity-housekeeper"
  echo "[成功] 已安装插件 antigravity-housekeeper -> $HK_DEST"
  INSTALLED_NAMES+=("antigravity-housekeeper")
  INSTALLED_PATHS+=("$HK_DEST")
  INSTALLED_COUNT=$((INSTALLED_COUNT + 1))
else
  echo "[跳过] 已跳过 antigravity-housekeeper 安装 (--skip-housekeeper)"
fi

if [[ "$SKIP_ROUTER" -eq 0 && "$SKIP_CONFIG_TEMPLATE" -eq 0 ]]; then
  TEMPLATE_PATH="${SCRIPT_DIR}/templates/orzic-router-config.example.json"
  DATA_DIR="${TARGET_HOME%/}/.gemini/antigravity/plugin_data/orzic-router"
  CONFIG_PATH="${DATA_DIR}/config.json"

  if [[ -e "$CONFIG_PATH" || -L "$CONFIG_PATH" ]]; then
    echo "[保留] 检测到已有配置文件，已完整保留未覆盖：$CONFIG_PATH"
  else
    if [[ ! -f "$TEMPLATE_PATH" ]]; then
      echo "[错误] 安装包缺少配置模板：$TEMPLATE_PATH" >&2
      exit 1
    fi
    mkdir -p -- "$DATA_DIR"
    chmod 700 -- "$DATA_DIR"
    cp -- "$TEMPLATE_PATH" "$CONFIG_PATH"
    chmod 600 -- "$CONFIG_PATH"
    echo "[成功] 已写入脱敏初始配置模板（API Key 为空）-> $CONFIG_PATH"
  fi
elif [[ "$SKIP_ROUTER" -eq 0 && "$SKIP_CONFIG_TEMPLATE" -eq 1 ]]; then
  echo "[跳过] 已跳过 orzic-router 配置模板复制 (--skip-config-template)"
fi

if [[ "$SKIP_HOUSEKEEPER" -eq 0 && "$SKIP_CONFIG_TEMPLATE" -eq 0 ]]; then
  HK_TEMPLATE_PATH="${SCRIPT_DIR}/templates/antigravity-housekeeper-config.example.json"
  HK_DATA_DIR="${TARGET_HOME%/}/.gemini/antigravity/plugin_data/antigravity-housekeeper"
  HK_CONFIG_PATH="${HK_DATA_DIR}/config.json"

  if [[ -e "$HK_CONFIG_PATH" || -L "$HK_CONFIG_PATH" ]]; then
    echo "[保留] 检测到已有自动保洁配置，已完整保留未覆盖：$HK_CONFIG_PATH"
  else
    if [[ ! -f "$HK_TEMPLATE_PATH" ]]; then
      echo "[错误] 安装包缺少自动保洁配置模板：$HK_TEMPLATE_PATH" >&2
      exit 1
    fi
    mkdir -p -- "$HK_DATA_DIR"
    chmod 700 -- "$HK_DATA_DIR"
    cp -- "$HK_TEMPLATE_PATH" "$HK_CONFIG_PATH"
    chmod 600 -- "$HK_CONFIG_PATH"
    echo "[成功] 已写入自动保洁脱敏初始配置模板 -> $HK_CONFIG_PATH"
  fi
elif [[ "$SKIP_HOUSEKEEPER" -eq 0 && "$SKIP_CONFIG_TEMPLATE" -eq 1 ]]; then
  echo "[跳过] 已跳过 antigravity-housekeeper 配置模板复制 (--skip-config-template)"
fi

echo ""
echo "--- 运行环境检查 ---"
if command -v node >/dev/null 2>&1; then
  echo "[环境] Node.js 已就绪：$(node -v)"
else
  echo "[警告] 未检测到 Node.js（node 命令不在 PATH 中）。"
  echo "       请先安装 Node.js（建议 v20+），否则插件后台服务与脚本将无法启动。"
fi

if command -v agy >/dev/null 2>&1; then
  if [[ "$INSTALLED_COUNT" -gt 0 ]]; then
    echo ""
    echo "--- 插件严格校验 (agy plugin validate --strict) ---"
    for i in "${!INSTALLED_PATHS[@]}"; do
      name="${INSTALLED_NAMES[$i]}"
      path="${INSTALLED_PATHS[$i]}"
      agy plugin validate --strict "$path"
      echo "[校验通过] ${name} 符合 Antigravity 插件规范。"
    done
  fi
else
  echo "[提示] 未在 PATH 中检测到 agy 命令，已跳过自动校验；打开 Antigravity 后将自动识别插件。"
fi

echo ""
echo "=================================================="
echo "  安装完成！接下来请完成以下 2 步收尾："
echo "=================================================="
echo "  1. 打开或重启 Antigravity，进入「插件 (Plugins)」确认"
echo "     orzic-router、agy-iqpi-wallpaper 与 antigravity-housekeeper 均已启用。"
echo "  2. 打开右侧 Orzic Router -> 外部服务商，填写你自己的"
echo "     API Key 并点击保存；"
echo "     打开右侧「壁纸」面板选择或上传本机壁纸；"
echo "     注：antigravity-housekeeper 的内存工作集修剪为 Windows 专属，"
echo "     其余 3 项（过期缓存磁盘清理、旧对话安全归档、长对话 /compact 提醒）全平台可用。"
echo ""
