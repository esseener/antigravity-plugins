<div align="center">

<img src="./docs/assets/hero-banner.png" alt="Antigravity Plugins — Orzic Router × 全窗壁纸液态磨砂玻璃 × 自动保洁" width="100%" />

<br />
<br />

![简体中文（当前）](https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-%E5%BD%93%E5%89%8D-f4f4f6?style=for-the-badge&labelColor=181a20)
[![English](https://img.shields.io/badge/English-Switch%20to%20EN-272a34?style=for-the-badge&labelColor=181a20)](./README.en.md)

中文 | [English](./README.en.md)

<br />

[![Version](https://img.shields.io/badge/version-v2.1.0-181a20?style=flat-square&labelColor=272a34)](./CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-181a20?style=flat-square&labelColor=272a34)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-181a20?style=flat-square&labelColor=272a34)](#manual-install)
[![Node](https://img.shields.io/badge/node-%3E%3D%2020-181a20?style=flat-square&labelColor=272a34)](#faq)
[![Privacy](https://img.shields.io/badge/privacy-Local--Only%20%C2%B7%200%20Telemetry-181a20?style=flat-square&labelColor=272a34)](#privacy)

**一套专为 Antigravity 2.0 打造的「多智能体省额编排 × 全窗壁纸液态磨砂玻璃 × 三态智能自动保洁」开源插件套装。**

[✨ 核心价值](#why) · [🤖 AI 一键安装](#ai-install) · [🖼️ 实景预览](#preview) · [🧠 编排流](#workflow) · [🎛️ 口令表](#commands) · [📦 手动安装](#manual-install) · [🔒 隐私安全](#privacy) · [❓ FAQ](#faq)

</div>

---

<a id="why"></a>
## ✨ 为什么需要这套插件？

| 日常痛点 | 本仓库解决方案 |
| :--- | :--- |
| **高阶模型额度烧太快**：搜文件、改常量、跑简单修改全用主模型，额度很快见底。 | **六角色智能分流（`orzic-router`）**：高阶主模型只做「主管」拆解与拍板；`scout` / `sonic` 等角色可自由绑定 DeepSeek / OpenRouter / 本地 Ollama，**外部调用 0 Antigravity 额度**。 |
| **AI 改完就说好了，其实藏着 Bug**：缺少独立复核，主模型自己写自己夸，越改越乱。 | **独立验收与安全审计闭环（`orzic-router`）**：主力执行完代码后，自动触发 `reviewer`（P0/P1 打回返工）与 `security`（权限/密钥/注入审计），不通过不放行。 |
| **多任务运行黑盒、怕改坏代码**：不知道子代理跑到哪一步，改乱了回退全靠手动 `git`。 | **实时液态玻璃编排舱 + 0 运存回退点（`orzic-router`）**：对话内实时显示角色进度与步数、阶段接力自动折叠；支持轻量 Git 检查点，随时一句话退回。 |
| **默认界面单调，或全窗模糊看不清字**：想要好看的桌面壁纸氛围，又怕背景糊成一团影响写代码。 | **全窗清晰壁纸 + 可控磨砂控件（`agy-iqpi-wallpaper`）**：壁纸原图始终锐利不模糊，仅对侧栏、命令栏和弹窗施加可调透明磨砂；支持跨平台传图与逐图压暗。 |
| **长跑后内存膨胀、旧缓存越积越多**：开多个窗口和长时间对话后卡顿占内存，又怕误杀微信或核心服务。 | **三态智能自动保洁（`antigravity-housekeeper`）**：挂着即自动运行「活跃护航 / 后台防空烧 / 空闲两段深压」修剪冷页（Windows 专属，`0x0500` 物理不可杀进程）+ 自定义业务进程硬隔离 + 全平台旧对话安全归档、`0-Token` `/compact` 提醒与过期磁盘清理。 |

---

<a id="ai-install"></a>
## 🤖 AI 时代零门槛：复制一句话，让 AI 帮你装

不会敲命令行也没关系。打开 **Antigravity**（或 Claude Code / Codex / Cursor 等任意 Coding AI），直接复制下方对应场景的一段话发给它，AI 会自动完成检查、安装与校验。

### ① 一键让 AI 自动安装（推荐新装使用）

```text
请帮我安装开源仓库 https://github.com/esseener/antigravity-plugins.git 的 Antigravity 2.0 三件套插件（orzic-router、agy-iqpi-wallpaper 与 antigravity-housekeeper）：
1. 先检查本机 Node.js 版本（需要 v20+）和 git 是否可用；如有缺失请明确告诉我如何安装。
2. 将仓库克隆到我常用的软件/插件目录，并执行 cd antigravity-plugins 进入仓库根目录再执行后续步骤（如果当前已在仓库根目录则跳过克隆）。
3. 在仓库根目录根据我的当前操作系统，自动执行对应的安装脚本：
   - Windows：powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
   - macOS / Linux：bash install-macos-linux.sh
4. 注意：安装脚本会自动保留我本机已有的 config.json、API Key、壁纸配置与自动保洁保护规则，不要手动删改我的配置目录。
5. 安装脚本若检测到 agy 命令会自动校验已安装目录（~/.gemini/config/plugins/ 下的 3 款插件）；你也可以在仓库根目录手动执行以下命令复检：
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
   - agy plugin validate --strict plugins/antigravity-housekeeper
6. 完成后告诉我安装路径、校验结果，并提醒我重启 Antigravity 后在右侧面板填入自己的外部 API Key、喜欢的壁纸，以及确认自动保洁的受保护业务进程与内存阈值。
```

### ② 一键让 AI 自动同步升级（副机 / 多设备同步）

```text
请帮我把本机的 antigravity-plugins 更新到最新版并同步安装（含 orzic-router、agy-iqpi-wallpaper 与 antigravity-housekeeper）：
1. 查找本机已有的 antigravity-plugins 仓库目录；如果找不到，请先向我询问路径，不要盲目重复克隆。
2. 进入仓库目录执行 git pull --ff-only 拉取最新代码；如果失败（例如本地有未提交的改动），请立即停止并向我汇报原因，严禁执行 git reset --hard 强行覆盖。
3. 在仓库根目录根据当前系统重新执行安装脚本（Windows 运行 powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1，macOS / Linux 运行 bash install-macos-linux.sh），确保保留我本机已有的 config.json、API Key、壁纸设置与自动保洁豁免规则。
4. 如果系统中存在 agy 命令，请在仓库根目录执行以下校验命令确认 3 款插件全部通过：
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
   - agy plugin validate --strict plugins/antigravity-housekeeper
5. 读取 CHANGELOG.md 向我简要汇报本次更新了哪些功能，并提醒我重启 Antigravity 使新版插件生效。
```

### ③ 装完后让 AI 帮你调配省额与保洁策略

```text
请先确认我已重启 Antigravity 并成功加载了 orzic-router 与 antigravity-housekeeper 插件，然后帮我完成初始化省额与保洁调配：
1. 调用工具打开 Orzic Router 设置面板（或引导我在右侧插件面板打开）。
2. 我想保留 Antigravity 高阶模型只做主管拍板和核心执行/审查，把 scout（侦察）和 sonic（极速小改）切换到外部服务商（如 DeepSeek、OpenRouter 或本地 Ollama）实现 0 额度消耗。请按正确顺序引导我：先在「外部服务商」页签填入我自己的 Key（不要让我把明文 Key 直接粘贴在聊天记录里）、点击「测试连通并拉取模型」并保存，再把 scout / sonic 切换到该外部服务商并保存。
3. 如果我有日常纯聊天/问答目录不希望触发主管编排，也帮我添加到「免编排项目（excludedProjects）」中并保存。
4. 接着调用工具打开「Antigravity 自动保洁」面板（或调用只读状态工具）：帮我根据本机内存大小微调常规内存阈值（thresholdMB，最低 1024 MB）、确认上下文提醒阈值（compactNudgePercent，默认 80%），并确认「豁免保护进程名（protectedProcesses）」与「豁免保护路径/命令行关键词（protectedKeywords）」已保护我需要常驻的业务进程（如微信、飞书、钉钉或本地自动化机器人）。
```

*安全提示：如对供应链安全有更高要求，可让 AI 先检出指定 Release 标签（如 `v2.1.0`）或先查看安装脚本内容再运行。*

---

<a id="preview"></a>
## 🖼️ 图文实景预览

*以下界面图均由脱敏示例数据渲染生成，不含任何真实 API Key、私人进程名或个人壁纸。*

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

### 4. Antigravity 自动保洁 · 三态智能内存治理（`antigravity-housekeeper`）

<div align="center">
  <img src="./docs/assets/housekeeper-preview.png" alt="Antigravity 自动保洁 v2.1.0 三态智能内存治理与业务进程隔离面板预览" width="100%" />
</div>

```mermaid
stateDiagram-v2
    [*] --> 活跃工作态: "前台使用 Antigravity"
    活跃工作态 --> 后台防空烧态: "切去其他软件连续 ≥ 5 分钟"
    后台防空烧态 --> 活跃工作态: "切回 Antigravity"
    活跃工作态 --> 离开空闲态: "键鼠无操作 ≥ 5 分钟"
    后台防空烧态 --> 离开空闲态: "键鼠无操作 ≥ 5 分钟"
    离开空闲态 --> 活跃工作态: "恢复键鼠操作"
    活跃工作态 --> 任务收尾泄压: "Stop Hook 触发 (85% 阈值)"
    任务收尾泄压 --> 活跃工作态: "释放 <120MB 自动退避 ≥45 分钟"
```

| 状态 / 触发时机 | 生效阈值与策略 | 护航与隔离机制 | 适用平台 |
| :--- | :--- | :--- | :--- |
| **活跃工作态** | 常规阈值（硬保底 `1024–32768 MB`）；系统物理内存 `>= 82%` 自动临时减负 `25%`（不低于 `1024 MB`） | 跳过 `< 800 MB` 的前台聚焦窗口，仅修剪超限冷页，拒绝打字卡顿 | Windows |
| **后台防空烧态** | 离开窗口连续达设定分钟数降档至 `50%`（最低 `512 MB`） | 单轮轻修剪全部白名单冷页，切回即用不丢进程 | Windows |
| **离开空闲态** | 键鼠无操作达设定分钟数降档至 `30%`（硬保底 `≥ 512 MB`） | **两段式压榨**：首轮修剪后等待 `800ms`，仅对仍 `> 200 MB` 进程精准补扫 | Windows |
| **任务收尾泄压 (`Stop`)** | 采用 `max(1024, thresholdMB × 85%)` | 普通连续对话静默跳过，重活峰值过后于后台子进程毫秒级泄压；释放 `< 120 MB` 自退避 `≥ 45` 分钟 | Windows |
| **日常三项全能管家** | 五重保护旧对话自动归档 + 80% 上下文单次 `/compact` 提醒 + 过期临时垃圾定期清理 | 仅调用 `UpdateConversation` 归档，无任何删除对话接口；严格跳过符号链接/重解析点 | **Windows / macOS / Linux** |

- **三态智能感知（Windows 专属）**：在 Windows 上自动切换活跃护航 / 后台防空烧 / 空闲两段深压；macOS / Linux 上优雅跳过内存修剪并保留其余 3 项全平台能力。
- **物理不可杀进程 + 白名单硬隔离**：仅申请 `OpenProcess(0x0500)` 调用 `EmptyWorkingSet` 压缩冷页，物理上无法终止任何进程；全链路硬豁免系统核心进程与自定义受保护业务进程（`WeChat`、`DingTalk`、`Feishu` 等）。
- **80% 真实上下文单次提醒不刷屏**：仅在每轮首次调用读取当前会话 `transcript.jsonl` 尾部实际上下文占比，达到 `80%`（可在面板 `50%–95%` 调整）时单次注入 `/compact` 提示，后续增长不刷屏且零重复写盘，执行 `/compact` 降回后自动复位。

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
| **查看保洁状态 / 调节阈值与豁免** | 「打开 Antigravity 自动保洁面板」或「查看当前 Antigravity 内存占用和保洁记录」 | 实时查看进程分布、累计释放内存与磁盘占用，随时修改内存阈值与自定义受保护进程/关键词。 |

---

<a id="manual-install"></a>
## 📦 传统手动安装与副机一键同步

> **环境要求**：请先确保本机已安装 **Node.js v20+**（用于运行插件服务与 Hook 脚本）。安装或更新过程**绝不会覆盖**你本机已有的 `config.json`、API Key、壁纸配置与自动保洁豁免规则。

### Windows

1. 克隆仓库并进入目录：
   ```powershell
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   ```
2. **首次安装**：直接双击根目录下的 **`Windows-双击一键安装.bat`**（或在终端运行 `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1`；支持 `-SkipRouter`、`-SkipWallpaper`、`-SkipHousekeeper` 按需跳过）。
3. **副机 / 多设备拉取更新**：以后仓库有新版本时，直接双击 **`Windows-一键拉取更新并安装.bat`** 即可自动 `git pull --ff-only` 并重装最新插件。

### macOS / Linux

1. 克隆仓库并执行安装脚本（支持 `--skip-router` / `--skip-wallpaper` / `--skip-housekeeper`）：
   ```bash
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   bash install-macos-linux.sh
   ```
   > 提示：`antigravity-housekeeper` 的工作集内存修剪为 Windows 专属（非 Windows 平台自动优雅跳过），**过期缓存磁盘清理、旧对话五重保护安全归档与长对话 `/compact` 提醒在 macOS / Linux 上同样完整可用**。
2. **副机 / 多设备拉取更新**：在仓库目录执行：
   ```bash
   bash update-macos-linux.sh
   ```

安装完成后，重启 **Antigravity**，在 **插件 (Plugins)** 中确认 `orzic-router`、`agy-iqpi-wallpaper` 与 `antigravity-housekeeper` 均已启用即可开始使用。

<details>
<summary>🛠️ 开发者：本地源码构建、测试与插件校验命令</summary>

```bash
# 1. 构建 Orzic Router 设置页与 HUD 并运行单测
npm --prefix packages/orzic-router-ui install
npm --prefix packages/orzic-router-ui run build
npm --prefix packages/orzic-router-ui test

# 2. 构建 Antigravity 自动保洁前端面板
npm --prefix packages/antigravity-housekeeper-ui install
npm --prefix packages/antigravity-housekeeper-ui run build

# 3. 运行壁纸与自动保洁测试套件
node --test tests/agy-iqpi-wallpaper/*.test.mjs
node --test tests/antigravity-housekeeper/*.test.mjs

# 4. 使用 Antigravity CLI 严格校验全部 3 款插件清单与结构
agy plugin validate --strict plugins/orzic-router
agy plugin validate --strict plugins/agy-iqpi-wallpaper
agy plugin validate --strict plugins/antigravity-housekeeper
```

</details>

---

<a id="privacy"></a>
## 🔒 隐私与安全承诺

- **100% 本地存储 · 零遥测**：本插件套装没有任何遥测统计或云端上报；所有本地文件按职责分存以下四个本机目录：
  - **插件安装目录**：`~/.gemini/config/plugins/`
  - **`orzic-router` 配置与运行数据**（含 API Key、角色配比与编排日志）：`~/.gemini/antigravity/plugin_data/orzic-router/`（支持通过环境变量 `PLUGIN_DATA` 覆盖）
  - **`agy-iqpi-wallpaper` 壁纸配置与图库**（含 `wallpaper.json` 与上传图库 `uploads/`）：`~/.gemini/config/agy-iqpi-wallpaper/`
  - **`antigravity-housekeeper` 保洁配置与运行记录**（含 `config.json`、`history.json` 与锁/日志）：`~/.gemini/antigravity/plugin_data/antigravity-housekeeper/`（支持通过环境变量 `PLUGIN_DATA` 覆盖）
  - *透明说明*：当你主动启用外部服务商（如 DeepSeek / OpenRouter）时，对应角色的提示词/代码片段会发送至你自行配置的服务商 API。
- **更新绝不覆盖配置**：无论通过 AI、一键脚本还是 `update` 脚本更新版本，本机已有的 `config.json` 与 `wallpaper.json` 都会原样保留。
- **全链路安全防护**：
  - **外部请求防护（`orzic-router`）**：外部服务商地址内置 **SSRF 基础防护**，拒绝 `0.0.0.0`、链路本地地址（`169.254.*`、`fe80::`）、云元数据端点及 `3xx` 重定向跳转；日志与 HUD 内置密钥脱敏。
  - **壁纸路径与文件头校验（`agy-iqpi-wallpaper`）**：强制本地绝对路径校验、图库 ID 映射读图与 **Magic-Byte 真实图片头校验**。
  - **物理不可杀进程 + 防 ReDoS + 防符号链接穿越（`antigravity-housekeeper`）**：
    - 内存修剪仅申请 `OpenProcess(0x0500)`（`PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA`）调用 `EmptyWorkingSet`，物理上不具备终止进程权限；硬豁免 Windows 核心系统进程（`csrss`、`lsass`、`smss`、`wininit`、`services`、`dwm`、`explorer`、`svchost`），并在根收集、BFS 扩散、`OpenProcess` 前与 `QueryFullProcessImageNameW` 后全链路拦截用户自定义 `protectedProcesses` 与纯字面量忽略大小写 `protectedKeywords`（**禁用正则以防 ReDoS 与注入**）。
    - 自动归档仅在满足「非当前对话 + `RUN_STATE_IDLE` + 未置顶 + 未星标 + 超龄未活跃」五重保护后调用 `UpdateConversation` 归档，**代码内无任何 `DeleteConversation` 删除对话接口**；后台调用强制回环地址 `1..65535` 校验、`redirect: 'error'` 且非归档场景剥离 CSRF/LS 环境变量。
    - 磁盘保洁严格跳过符号链接与重解析点（`ReparsePoint`），并校验子路径前缀边界防止目录穿越。
    - 上下文尾读锁定在 Antigravity `brain` 目录与 `transcript.jsonl` 白名单内（拦截符号链接/重解析点、混合 UNC、NT 前缀与 ADS），状态未变化时零写盘。

---

<a id="faq"></a>
## ❓ 常见问题（FAQ）

<details>
<summary>1. 为什么要求 Node.js v20 以上版本？</summary>

三款插件的 MCP 服务、Hook 脚本与壁纸 Sidecar 后台均基于现代 Node.js ESM 与原生 `fetch` / 文件原子写入特性运行。请确保终端执行 `node -v` 显示 `v20.0.0` 及以上版本。

</details>

<details>
<summary>2. 壁纸面板提示「当前尚未连接主窗口显示层」怎么办？</summary>

这意味着图片已经正常加入你的本机图库（面板内可正常预览），但壁纸服务尚未连接到 Antigravity 主窗口显示层。请完整退出并重启 Antigravity，确保没有残留旧进程即可。

</details>

<details>
<summary>3. 以后更新仓库或重装插件，我的 API Key、壁纸设置和保洁豁免进程会丢吗？</summary>

**不会。** 本仓库只包含源码和脱敏模板（[`templates/orzic-router-config.example.json`](./templates/orzic-router-config.example.json) 与 [`templates/antigravity-housekeeper-config.example.json`](./templates/antigravity-housekeeper-config.example.json)）。`install-*` 与 `update-*` 脚本只会在你本机尚未创建配置文件时初始化一次模板；若已存在 `config.json` 或 `wallpaper.json`，会原封不动保留。

</details>

<details>
<summary>4. 自动保洁会误杀我的微信、飞书、钉钉或本地自动化机器人吗？</summary>

**不会。** 一方面，保洁脚本仅使用 `OpenProcess(0x0500)` 调用 `EmptyWorkingSet` 压缩冷页，**物理上没有杀进程权限**；另一方面，内部只对 Antigravity / `language_server` / `agy` / `magpie` 及所辖 `msedgewebview2` 子进程修剪，且默认已在 `protectedProcesses` 中保护 `WeChat`、`Weixin`、`WeChatAppEx`、`DingTalk`、`Feishu`、`Lark`，你还可以随时在保洁面板追加自定义进程名或路径/命令行关键词进行全链路硬隔离。

</details>

<details>
<summary>5. macOS / Linux 上可以使用 Antigravity 自动保洁吗？</summary>

**可以使用其中 3 项全平台能力。** 工作集内存修剪（`EmptyWorkingSet`）属于 Windows 专属特性，在 macOS / Linux 上会自动优雅跳过且不报错；**过期缓存与脑区临时垃圾清理、超龄闲置旧对话五重保护自动归档、长对话 0-Token `/compact` 提醒**均支持在 Windows / macOS / Linux 全平台正常运行。

</details>

<details>
<summary>6. 支持哪些外部模型服务商？</summary>

只要是提供 **OpenAI 兼容接口（`/v1/chat/completions` 与 `/v1/models`）** 的服务商均可接入，默认模板已预置 **DeepSeek**、**OpenRouter** 与本地 **Ollama**，你也可以在「外部服务商」页签点击「+ 新增服务商」接入其他兼容平台。

</details>

---

## 📄 许可证与项目结构

```text
antigravity-plugins/
├── docs/assets/                            # README 高清实景展示图（脱敏渲染）
├── packages/
│   ├── orzic-router-ui/                    # Orzic Router 设置页与 HUD 前端源码及单测
│   └── antigravity-housekeeper-ui/         # 自动保洁面板前端源码与打包脚本
├── plugins/
│   ├── orzic-router/                       # 多智能体主管编排路由器插件（Hook / MCP / UI）
│   ├── agy-iqpi-wallpaper/                 # 全窗清晰壁纸 + 磨砂玻璃工作台插件
│   └── antigravity-housekeeper/            # 三态智能自动保洁插件（内存/磁盘/归档/提醒）
├── templates/                              # 脱敏默认配置模板（Router & Housekeeper）
├── tests/
│   ├── agy-iqpi-wallpaper/                 # 壁纸插件单元测试
│   └── antigravity-housekeeper/            # 自动保洁单元测试（隔离/协议/安全底线）
├── install-windows.ps1                     # Windows 安装脚本
├── Windows-双击一键安装.bat                # Windows 图形化一键安装入口
├── Windows-一键拉取更新并安装.bat          # Windows 副机一键同步更新入口
├── install-macos-linux.sh                  # macOS / Linux 安装脚本
├── update-macos-linux.sh                   # macOS / Linux 副机一键同步更新入口
├── CHANGELOG.md                            # 版本更新日志
├── LICENSE                                 # MIT 开源许可证
├── README.md                               # 中文主页（默认）
└── README.en.md                            # English Home Page
```

[MIT License](./LICENSE) © 2026 esseener · 查看 [更新日志 (CHANGELOG)](./CHANGELOG.md)
