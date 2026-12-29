<div align="center">

<img src="./docs/assets/hero-banner.png" alt="Antigravity Plugins — Orzic Router × 全窗壁纸液态磨砂玻璃" width="100%" />

<br />
<br />

![简体中文（当前）](https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-%E5%BD%93%E5%89%8D-f4f4f6?style=for-the-badge&labelColor=181a20)
[![English](https://img.shields.io/badge/English-Switch%20to%20EN-272a34?style=for-the-badge&labelColor=181a20)](./README.en.md)

中文 | [English](./README.en.md)

<br />

[![Version](https://img.shields.io/badge/version-v2.0.0-181a20?style=flat-square&labelColor=272a34)](./CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-181a20?style=flat-square&labelColor=272a34)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-181a20?style=flat-square&labelColor=272a34)](#manual-install)
[![Node](https://img.shields.io/badge/node-%3E%3D%2020-181a20?style=flat-square&labelColor=272a34)](#faq)
[![Privacy](https://img.shields.io/badge/privacy-Local--Only%20%C2%B7%200%20Telemetry-181a20?style=flat-square&labelColor=272a34)](#privacy)

**一套专为 Antigravity 2.0 打造的「多智能体省额编排 × 全窗壁纸液态磨砂玻璃」开源插件套装。**

[✨ 核心价值](#why) · [🤖 AI 一键安装](#ai-install) · [🖼️ 实景预览](#preview) · [🧠 编排流](#workflow) · [🎛️ 口令表](#commands) · [📦 手动安装](#manual-install) · [🔒 隐私安全](#privacy) · [❓ FAQ](#faq)

</div>

---

<a id="why"></a>
## ✨ 为什么需要这套插件？

| 日常痛点 | 本仓库解决方案 |
| :--- | :--- |
| **高阶模型额度烧太快**：搜文件、改常量、跑简单修改全用主模型，额度很快见底。 | **六角色智能分流**：高阶主模型只做「主管」拆解与拍板；`scout` / `sonic` 等角色可自由绑定 DeepSeek / OpenRouter / 本地 Ollama，**外部调用 0 Antigravity 额度**。 |
| **AI 改完就说好了，其实藏着 Bug**：缺少独立复核，主模型自己写自己夸，越改越乱。 | **独立验收与安全审计闭环**：主力执行完代码后，自动触发 `reviewer`（P0/P1 打回返工）与 `security`（权限/密钥/注入审计），不通过不放行。 |
| **多任务运行黑盒、怕改坏代码**：不知道子代理跑到哪一步，改乱了回退全靠手动 `git`。 | **实时液态玻璃编排舱 + 0 运存回退点**：对话内实时显示角色进度与步数、阶段接力自动折叠；支持轻量 Git 检查点，随时一句话退回。 |
| **默认界面单调，或全窗模糊看不清字**：想要好看的桌面壁纸氛围，又怕背景糊成一团影响写代码。 | **全窗清晰壁纸 + 可控磨砂控件**：壁纸原图始终锐利不模糊，仅对侧栏、命令栏和弹窗施加可调透明磨砂；支持跨平台传图与逐图压暗。 |

---

<a id="ai-install"></a>
## 🤖 AI 时代零门槛：复制一句话，让 AI 帮你装

不会敲命令行也没关系。打开 **Antigravity**（或 Claude Code / Codex / Cursor 等任意 Coding AI），直接复制下方对应场景的一段话发给它，AI 会自动完成检查、安装与校验。

### ① 一键让 AI 自动安装（推荐新装使用）

```text
请帮我安装开源仓库 https://github.com/esseener/antigravity-plugins.git 的 Antigravity 2.0 插件套装（orzic-router 和 agy-iqpi-wallpaper）：
1. 先检查本机 Node.js 版本（需要 v20+）和 git 是否可用；如有缺失请明确告诉我如何安装。
2. 将仓库克隆到我常用的软件/插件目录，并执行 cd antigravity-plugins 进入仓库根目录再执行后续步骤（如果当前已在仓库根目录则跳过克隆）。
3. 在仓库根目录根据我的当前操作系统，自动执行对应的安装脚本：
   - Windows：powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
   - macOS / Linux：bash install-macos-linux.sh
4. 注意：安装脚本会自动保留我本机已有的 config.json、API Key 和壁纸配置，不要手动删改我的配置目录。
5. 安装脚本若检测到 agy 命令会自动校验已安装目录（~/.gemini/config/plugins/orzic-router 与 ~/.gemini/config/plugins/agy-iqpi-wallpaper）；你也可以在仓库根目录手动执行以下命令复检：
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
6. 完成后告诉我安装路径、校验结果，并提醒我重启 Antigravity 后在右侧面板填入自己的外部 API Key 和喜欢的壁纸。
```

### ② 一键让 AI 自动同步升级（副机 / 多设备同步）

```text
请帮我把本机的 antigravity-plugins 更新到最新版并同步安装：
1. 查找本机已有的 antigravity-plugins 仓库目录；如果找不到，请先向我询问路径，不要盲目重复克隆。
2. 进入仓库目录执行 git pull --ff-only 拉取最新代码；如果失败（例如本地有未提交的改动），请立即停止并向我汇报原因，严禁执行 git reset --hard 强行覆盖。
3. 在仓库根目录根据当前系统重新执行安装脚本（Windows 运行 powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1，macOS / Linux 运行 bash install-macos-linux.sh），确保保留我本机已有的 config.json、API Key 与壁纸设置。
4. 如果系统中存在 agy 命令，请在仓库根目录执行以下校验命令确认通过：
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
5. 读取 CHANGELOG.md 向我简要汇报本次更新了哪些功能，并提醒我重启 Antigravity 使新版插件生效。
```

### ③ 装完后让 AI 帮你调配省额方案

```text
请先确认我已重启 Antigravity 并成功加载了 orzic-router 插件，然后帮我完成初始化省额调配：
1. 调用工具打开 Orzic Router 设置面板（或引导我在右侧插件面板打开）。
2. 我想保留 Antigravity 高阶模型只做主管拍板和核心执行/审查，把 scout（侦察）和 sonic（极速小改）切换到外部服务商（如 DeepSeek、OpenRouter 或本地 Ollama）实现 0 额度消耗。请按正确顺序引导我：先在「外部服务商」页签填入我自己的 Key（不要让我把明文 Key 直接粘贴在聊天记录里）、点击「测试连通并拉取模型」并保存，再把 scout / sonic 切换到该外部服务商并保存。
3. 如果我有日常纯聊天/问答目录不希望触发主管编排，也帮我添加到「免编排项目（excludedProjects）」中并保存。
```

*安全提示：如对供应链安全有更高要求，可让 AI 先检出指定 Release 标签（如 `v2.0.0`）或先查看安装脚本内容再运行。*

---

<a id="preview"></a>
## 🖼️ 图文实景预览

*以下界面图均由脱敏示例数据渲染生成，不含任何真实 API Key 与个人壁纸。*

### 1. Orzic Router · 实时液态玻璃编排舱（Stage-Relay HUD）

<div align="center">
  <img src="./docs/assets/orzic-hud-preview.png" alt="Orzic Router 实时液态玻璃编排舱与阶段接力重生预览" width="100%" />
</div>

- **阶段接力重生（Stage-Relay）**：随着长对话不断往下推进，上方旧的编排舱会自动折叠为 `28px` 极简接力条（`↳ 已接力至下方`），并在最新回复下方重生出活跃编排舱，**不占屏、不遮挡阅读、随时可点击「回看」**。
- **后台步数与状态实时追踪**：无需来回切窗口，直接看清每个角色使用的是 `0 额度外部模型` 还是 `Antigravity 原生子代理`，并可点开胶囊查看当前执行阶段与运行耗时。
- **结束后 2 秒自动收起**：任务完成（`done`）且鼠标未悬停查看时，2 秒后静默折叠为单行完成条，把干净的对话视野还给你。

---

### 2. Orzic Router · 六角色智能配比与外部 0 额度混编

<div align="center">
  <img src="./docs/assets/orzic-settings-preview.png" alt="Orzic Router 六角色配置与开关面板预览" width="100%" />
</div>

每个角色都可以一键在 **`Antigravity 原生`** 与 **`外部 OpenAI 兼容服务商`** 之间自由切换。以下为推荐的两种常用配比：

| 角色 | 职责定位 | 全原生模式（零配置开箱） | 🌟 推荐「高质省额」混编方案 |
| :--- | :--- | :--- | :--- |
| **`scout`** 侦察调研 | 快速只读检索仓库，带回压缩摘要保主管上下文干净 | `Gemini Hydrogen` (Medium) | **外部 · DeepSeek / `deepseek-chat`**（0 额度） |
| **`sonic`** 极速机械手 | 局部小改、重命名、配置文件微调、批量机械替换 | `Gemini Hydrogen` (Low) | **外部 · DeepSeek / `deepseek-chat`**（0 额度） |
| **`task`** 主力执行员 | 多文件核心开发、复杂重构、构建与验证测试 | `Gemini Helium` (Medium) | `Gemini Helium` (Medium) 或外部强编码模型 |
| **`reviewer`** 独立代码验收 | 审查 `git diff` 与跨边界逻辑，发现 P0/P1 打回返工 | `Gemini Carbon` (Medium) | `Gemini Carbon` (Medium) |
| **`security`** 独立安全审计 | 审计权限、认证、密钥、注入与数据丢失风险 | `Gemini Carbon` (High) | `Gemini Carbon` (High) |
| **`architect`** 深度架构顾问 | 高难度架构权衡、疑难根因排查与第二意见 | `Gemini Neon` (XHigh) | `Gemini Neon` (XHigh) |

---

### 3. agy-iqpi-wallpaper · 全窗清晰壁纸 + 磨砂玻璃工作台

<div align="center">
  <img src="./docs/assets/wallpaper-studio-preview.png" alt="agy-iqpi-wallpaper 全窗清晰壁纸与侧栏磨砂控制面板" width="100%" />
</div>

- **背景锐利不模糊 × 控件可调磨砂**：壁纸原图直接挂载于主窗口底层并保持原生锐利度；仅对侧栏、命令面板与对话框施加 `界面透明度` 与 `控件磨砂模糊`，既通透又不影响代码阅读对比度。
- **Magic-Byte 真实图片头校验**：支持 `.png` / `.jpg` / `.jpeg` / `.jfif` / `.webp` / `.gif` / `.bmp`，按真实文件头字节（Magic Byte）识别图像类型，免疫「后缀是 `.jpg` 实际是 WebP/PNG」导致的加载失败，同时拦截损坏文件。
- **跨平台选图无死角**：Windows 支持原生弹窗选图；macOS / Linux / Windows 均支持**「上传/导入图片」**（多图安全保存至插件数据目录）与**「手动填路径」**添加壁纸文件夹。
- **精细构图与逐图压暗**：支持 `覆盖 / 完整 / 拉伸`、XY 构图定位、画面缩放、定时轮换，以及单张壁纸独立压暗百分比。

---

<a id="workflow"></a>
## 🧠 主管编排工作流一览

```mermaid
flowchart LR
    U["用户输入任务或指令"] --> S{"主管模型理解与拆解<br/>(excludedProjects / /direct?)"}
    S -->|"命中免编排项目 或 /direct"| D["直改放行 · 原生对话直接处理"]
    S -->|"进入主管编排态"| R["六角色并行与阶段分流"]
    R --> E["外部 0 额度角色<br/>(scout / sonic · DeepSeek 等)"]
    R --> A["Antigravity 原生子代理<br/>(task / architect)"]
    E --> G["独立验收 & 安全审计闭环<br/>(reviewer + security)"]
    A --> G
    G -->|"发现 P0/P1 或 High 风险"| R
    G -->|"PASS 验收通过"| O["简洁交付结果 · HUD 自动收起"]
```

---

<a id="commands"></a>
## 🎛️ 日常自然语言操控口令表

装好后无需记复杂命令，日常在对话框里直接用自然语言就能操控一切：

| 使用场景 | 直接这样说 / 这样写 | 效果说明 |
| :--- | :--- | :--- |
| **临时让主管直接改小问题** | 在消息里加上 `/direct`、`主管直接改` 或 `别派子代理` | 本轮临时关闭严格主管门禁，由主对话直接动手修改，下轮自动恢复严格编排。 |
| **某类纯聊天项目不想编排** | 「帮我把这个项目名/路径加入 Orzic 的免编排项目」或去设置页「编排预览与放行词」添加 | 命中名单的文件夹将彻底跳过主管编排、门禁拦截与 HUD 弹窗，按原生对话运行。 |
| **动手前留安全退路 / 撤回** | 「先帮我打个 Orzic 检查点」或「退回到刚才那个检查点」 | 创建轻量 Git 回退点（0 常驻内存消耗），恢复前还会自动再留一个保护点防误操作。 |
| **调整六角色模型 / 接入外部 API** | 「打开 Orzic Router 设置面板」 | 随时切换某角色到 DeepSeek / OpenRouter / 本地 Ollama，或切换思考强度。 |
| **配合 Antigravity 原生指令** | 直接使用原生 `/swarm` 或 `/goal` | 开启「原生模式协同」后自动对齐原生蜂群/长跑模式，并兼容内置 Orchestrator 自动退让。 |
| **壁纸切换与护眼暗度** | 快捷键 `Alt+Shift+W`（模式切换）/ `Alt+Shift+←` `→` 或 `Alt+Shift+[` `]`（换图），或打开右侧「壁纸」面板 | 秒切「默认 / 壁纸 / 纯黑」三种模式，实时拖动调节全局压暗、单图压暗与磨砂透明。 |

---

<a id="manual-install"></a>
## 📦 传统手动安装与副机一键同步

> **环境要求**：请先确保本机已安装 **Node.js v20+**（用于运行插件服务与 Hook 脚本）。安装或更新过程**绝不会覆盖**你本机已有的 `config.json`、API Key 与壁纸配置。

### Windows

1. 克隆仓库并进入目录：
   ```powershell
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   ```
2. **首次安装**：直接双击根目录下的 **`Windows-双击一键安装.bat`**（或在终端运行 `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1`）。
3. **副机 / 多设备拉取更新**：以后仓库有新版本时，直接双击 **`Windows-一键拉取更新并安装.bat`** 即可自动 `git pull --ff-only` 并重装最新插件。

### macOS / Linux

1. 克隆仓库并执行安装脚本：
   ```bash
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   bash install-macos-linux.sh
   ```
2. **副机 / 多设备拉取更新**：在仓库目录执行：
   ```bash
   bash update-macos-linux.sh
   ```

安装完成后，重启 **Antigravity**，在 **插件 (Plugins)** 中确认 `orzic-router` 与 `agy-iqpi-wallpaper` 均已启用即可开始使用。

<details>
<summary>🛠️ 开发者：本地源码构建、测试与插件校验命令</summary>

```bash
# 1. 安装 UI 构建依赖并打包 Orzic Router 设置页与 HUD
npm --prefix packages/orzic-router-ui install
npm --prefix packages/orzic-router-ui run build

# 2. 运行 Orzic Router 完整测试套件
npm --prefix packages/orzic-router-ui test

# 3. 运行壁纸插件测试套件
node --test tests/agy-iqpi-wallpaper/*.test.mjs

# 4. 使用 Antigravity CLI 严格校验两个插件清单与结构
agy plugin validate --strict plugins/orzic-router
agy plugin validate --strict plugins/agy-iqpi-wallpaper
```

</details>

---

<a id="privacy"></a>
## 🔒 隐私与安全承诺

- **100% 本地存储 · 零遥测**：本插件自身没有任何遥测统计或云端上报；所有本地文件按职责分存以下三个本机目录：
  - **插件安装目录**：`~/.gemini/config/plugins/`
  - **`orzic-router` 配置与运行数据**（含 API Key、角色配比与编排日志）：`~/.gemini/antigravity/plugin_data/orzic-router/`（支持通过环境变量 `PLUGIN_DATA` 覆盖）
  - **`agy-iqpi-wallpaper` 壁纸配置与图库**（含 `wallpaper.json` 与上传图库 `uploads/`）：`~/.gemini/config/agy-iqpi-wallpaper/`
  - *透明说明*：当你主动启用外部服务商（如 DeepSeek / OpenRouter）时，对应角色的提示词/代码片段会发送至你自行配置的服务商 API。
- **更新绝不覆盖配置**：无论通过 AI、一键脚本还是 `update` 脚本更新版本，本机 `config.json` 与壁纸设置都会原样保留。
- **全链路安全防护**：
  - 外部服务商地址内置 **SSRF 基础防护**，拒绝 `0.0.0.0`、链路本地地址（`169.254.*`、`fe80::`）、云元数据端点及 `3xx` 重定向跳转；私网地址与本地回环服务（如 Ollama）请仅在可信本机环境中手动显式配置。
  - 日志与实时编排舱 HUD 内置**密钥与敏感字段自动脱敏**，查看已保存 Key 需 UI 会话令牌校验且 20 秒后自动隐藏。
  - 壁纸插件采用**本机绝对路径安全校验**（拒绝相对路径、空字节与 UNC/设备路径）、图库 ID 映射读图与 **Magic-Byte 真实图片头校验**，防止路径穿越与伪造扩展名文件加载。

---

<a id="faq"></a>
## ❓ 常见问题（FAQ）

<details>
<summary>1. 为什么要求 Node.js v20 以上版本？</summary>

两个插件的 MCP 服务、Hook 脚本与壁纸 Sidecar 后台均基于现代 Node.js ESM 与原生 `fetch` / 文件原子写入特性运行。请确保终端执行 `node -v` 显示 `v20.0.0` 及以上版本。

</details>

<details>
<summary>2. 壁纸面板提示「当前尚未连接主窗口显示层」怎么办？</summary>

这意味着图片已经正常加入你的本机图库（面板内可正常预览），但壁纸服务尚未连接到 Antigravity 主窗口显示层。请完整退出并重启 Antigravity，确保没有残留旧进程即可。

</details>

<details>
<summary>3. 以后更新仓库或重装插件，我的 API Key 和壁纸设置会丢吗？</summary>

**不会。** 本仓库只包含源码和脱敏模板（[`templates/orzic-router-config.example.json`](./templates/orzic-router-config.example.json)）。`install-*` 与 `update-*` 脚本只会在你本机尚未创建配置文件时初始化一次模板；若已存在 `config.json` 或 `wallpaper.json`，会原封不动保留。

</details>

<details>
<summary>4. 我平时有些纯聊天、记笔记的项目不想触发主管编排和拦截怎么办？</summary>

打开 **Orzic Router** 面板 → 切换到 **「编排预览与放行词」** 页签 → 在 **「免编排项目」** 中输入该项目名或路径并保存；或者临时某句话不想编排，直接在消息里加上 `/direct` 即可。

</details>

<details>
<summary>5. 支持哪些外部模型服务商？</summary>

只要是提供 **OpenAI 兼容接口（`/v1/chat/completions` 与 `/v1/models`）** 的服务商均可接入，默认模板已预置 **DeepSeek**、**OpenRouter** 与本地 **Ollama**，你也可以在「外部服务商」页签点击「+ 新增服务商」接入其他兼容平台。

</details>

---

## 📄 许可证与项目结构

```text
antigravity-plugins/
├── docs/assets/                        # README 高清实景展示图（脱敏渲染）
├── packages/orzic-router-ui/           # Orzic Router 设置页与 HUD 前端源码及单测
├── plugins/
│   ├── orzic-router/                   # 多智能体主管编排路由器插件（含 Hook / MCP / UI）
│   └── agy-iqpi-wallpaper/             # 全窗清晰壁纸 + 磨砂玻璃工作台插件
├── templates/                          # 脱敏默认配置模板
├── tests/agy-iqpi-wallpaper/           # 壁纸插件单元测试
├── install-windows.ps1                 # Windows 安装脚本
├── Windows-双击一键安装.bat            # Windows 图形化一键安装入口
├── Windows-一键拉取更新并安装.bat      # Windows 副机一键同步更新入口
├── install-macos-linux.sh              # macOS / Linux 安装脚本
├── update-macos-linux.sh               # macOS / Linux 副机一键同步更新入口
├── CHANGELOG.md                        # 版本更新日志
├── LICENSE                             # MIT 开源许可证
├── README.md                           # 中文主页（默认）
└── README.en.md                        # English Home Page
```

[MIT License](./LICENSE) © 2026 esseener · 查看 [更新日志 (CHANGELOG)](./CHANGELOG.md)
