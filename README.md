# Antigravity Plugins (`orzic-router` + `agy-iqpi-wallpaper`)

一套开箱即用、跨平台（Windows / macOS / Linux）的 Antigravity 2.0 精选插件仓库，包含多智能体编排路由器 **Orzic Router** 与全窗壁纸磨砂玻璃插件 **agy-iqpi-wallpaper**。

> **安全承诺**：本仓库仅包含插件源码与脱敏示例模板，不含任何私有密钥、个人路径或特定代理配置。安装或更新时，**绝不会覆盖你本机已有的 `config.json`、API Key 或壁纸设置**。

---

## 插件一览

### 1. Orzic Router (`plugins/orzic-router`)
- **6 角色主管编排**：`scout`（侦察）、`sonic`（极速修改）、`task`（主力执行）、`architect`（架构设计）、`reviewer`（代码审查）、`security`（安全审计）。
- **混合后端路由**：每个角色均可独立绑定 Antigravity 原生子代理或任意 OpenAI 兼容外部服务商（DeepSeek、OpenRouter、本地 Ollama 等，外部调用不消耗 Antigravity 额度）。
- **严格门禁与闭环审查**：支持 `PreToolUse` 严格主管门禁、`Stop` 自动审查返工、Git 检查点回滚，以及对话内实时液态玻璃编排舱（HUD）。

### 2. Antigravity 壁纸插件 (`plugins/agy-iqpi-wallpaper`)
- **全窗清晰壁纸 + 控件磨砂**：支持壁纸压暗、界面透明度、控件磨砂模糊、逐图独立压暗、XY 构图定位、缩放与定时轮换，且壁纸原图始终保持锐利不模糊。
- **跨平台选图与魔法字节校验**：支持 Windows 原生弹窗、跨平台「上传/导入图片」（支持 PNG / JPG / JFIF / WebP / GIF / BMP，按真实文件头识别）以及「手动填路径」添加壁纸目录。

---

## 快速安装

### Windows
1. 克隆本仓库到本机任意目录：
   ```powershell
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   ```
2. 直接双击运行根目录下的 **`Windows-双击一键安装.bat`**（或命令行执行 `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1`）。

### macOS / Linux
```bash
git clone https://github.com/esseener/antigravity-plugins.git
cd antigravity-plugins
bash install-macos-linux.sh
```

> 要求本机已安装 **Node.js v20+**（用于运行插件后台服务与 Hook 脚本）。若系统 `PATH` 中存在 `agy` 命令，安装脚本会自动执行 `agy plugin validate --strict` 严格校验。

---

## 副机 / 多设备一键拉取更新

当你在这台仓库更新版本后，在其他电脑上只需一步即可同步最新插件代码（**本机已有配置文件与 API Key 会自动保留**）：

- **Windows**：双击根目录下的 **`Windows-一键拉取更新并安装.bat`**
- **macOS / Linux**：在仓库目录执行：
  ```bash
  bash update-macos-linux.sh
  ```

---

## 安装后配置

1. 打开或重启 **Antigravity**，进入 **插件 (Plugins)** 确认 `orzic-router` 与 `agy-iqpi-wallpaper` 均已启用。
2. **配置 Orzic Router**：打开右侧 **Orzic Router** 面板 →「外部服务商」，为你使用的服务商填写你自己的 API Key 并点击保存（如尚未配置，默认模板已提供 DeepSeek / OpenRouter / Ollama 示例）。
3. **配置壁纸插件**：打开右侧 **壁纸** 面板，点击「文件夹」「图片」或「上传/导入图片」添加本机壁纸即可预览与启用。
   - 如面板提示「当前尚未连接主窗口显示层」，请确认以支持连接的方式重启 Antigravity 后生效。

---

## 开发与测试

```bash
# 1. 安装 UI 构建依赖并打包 Orzic Router 设置页与 HUD
npm --prefix packages/orzic-router-ui install
npm --prefix packages/orzic-router-ui run build

# 2. 运行 Orzic Router 完整测试套件
npm --prefix packages/orzic-router-ui test

# 3. 运行壁纸插件测试套件
node --test tests/agy-iqpi-wallpaper/*.test.mjs

# 4. 严格校验两个插件清单与结构
agy plugin validate --strict plugins/orzic-router
agy plugin validate --strict plugins/agy-iqpi-wallpaper
```

---

## 许可证

[MIT License](./LICENSE) © 2026 esseener
