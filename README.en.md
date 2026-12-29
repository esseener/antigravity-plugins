<div align="center">

<img src="./docs/assets/hero-banner.png" alt="Antigravity Plugins — Orzic Router × Sharp Full-Window Wallpaper & Frosted Glass × Housekeeper" width="100%" />

<br />
<br />

[![简体中文](https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-%E5%88%87%E6%8D%A2%E4%B8%AD%E6%96%87-272a34?style=for-the-badge&labelColor=181a20)](./README.md)
![English (Current)](https://img.shields.io/badge/English-Current-f4f4f6?style=for-the-badge&labelColor=181a20)

[简体中文](./README.md) | English

<br />

[![Version](https://img.shields.io/badge/version-v2.1.0-181a20?style=flat-square&labelColor=272a34)](./CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-181a20?style=flat-square&labelColor=272a34)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-181a20?style=flat-square&labelColor=272a34)](#manual-install)
[![Node](https://img.shields.io/badge/node-%3E%3D%2020-181a20?style=flat-square&labelColor=272a34)](#faq)
[![Privacy](https://img.shields.io/badge/privacy-Local--Only%20%C2%B7%200%20Telemetry-181a20?style=flat-square&labelColor=272a34)](#privacy)

**An open-source plugin suite for Antigravity 2.0 combining quota-saving multi-agent orchestration, crisp full-window wallpaper & frosted glass, and tri-state automatic memory & disk housekeeping.**

[✨ Why This Suite](#why) · [🤖 AI One-Shot Setup](#ai-install) · [🖼️ Visual Previews](#preview) · [🧠 Workflow](#workflow) · [🎛️ Commands](#commands) · [📦 Manual Install](#manual-install) · [🔒 Privacy](#privacy) · [❓ FAQ](#faq)

</div>

---

<a id="why"></a>
## ✨ Why This Plugin Suite?

| Everyday Friction | How This Suite Solves It |
| :--- | :--- |
| **Frontier model quota drains too fast**: Simple repo lookups, constant edits, and boilerplate tweaks burn through your main model quota. | **6-Role Smart Routing (`orzic-router`)**: Keep your flagship model as the **Supervisor** for decomposition and final calls. Route `scout` / `sonic` to DeepSeek, OpenRouter, or local Ollama for **0 Antigravity quota usage**. |
| **AI says "done", but hidden bugs remain**: Without independent checks, a single model grades its own work and misses edge cases. | **Closed-Loop Review & Security Gate (`orzic-router`)**: After code changes, `reviewer` (P0/P1 rework loop) and `security` (auth, secrets, injection, data-loss audit) automatically inspect the diff before handoff. |
| **Multi-agent runs feel like a black box**: Hard to tell which subagent is running or roll back safely if something breaks. | **Live Liquid-Glass HUD + Zero-RAM Checkpoints (`orzic-router`)**: Track per-role progress and live steps inline inside the chat, with stage-relay collapse and lightweight Git checkpoints for instant rollback. |
| **Plain workspace or blurry unreadable backgrounds**: Full-window blur ruins code contrast and readability. | **Sharp Wallpaper + Tunable Frosted Controls (`agy-iqpi-wallpaper`)**: Your wallpaper stays razor-sharp while only sidebars, command palettes, and modals receive adjustable transparency and blur, with per-image dimming. |
| **Memory bloats & old caches pile up over long sessions**: Multi-window IDE runs consume gigabytes of RAM while killing processes risks breaking messaging or local bots. | **Tri-State Smart Housekeeping (`antigravity-housekeeper`)**: Runs automatically in the background with Active Escort / Background Anti-Burn / Idle Dual-Pass Squeeze (Windows-only, `0x0500` physically cannot terminate processes), custom business-process isolation, plus cross-platform 5-guard conversation auto-archiving, 0-token `/compact` nudges, and expired disk cleanup. |

---

<a id="ai-install"></a>
## 🤖 Zero-Friction AI Setup: Copy One Prompt & Let Your AI Install It

No manual CLI wrestling required. Open **Antigravity** (or Claude Code / Codex / Cursor, etc.) and paste the prompt that matches what you want to do—your AI assistant will handle environment checks, installation, and validation automatically.

### ① One-Shot AI Auto-Install (Recommended for New Setups)

```text
Please install the Antigravity 2.0 3-plugin suite (`orzic-router`, `agy-iqpi-wallpaper`, and `antigravity-housekeeper`) from `https://github.com/esseener/antigravity-plugins.git`:
1. First check that Node.js (v20+ required) and git are available on this machine; if anything is missing, tell me clearly how to install it.
2. Clone the repository into a standard tools/plugins directory on my machine, and run `cd antigravity-plugins` to enter the repository root before running subsequent commands (skip cloning if already inside the repo root).
3. From the repository root, run the installer for my current operating system:
   - Windows: powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
   - macOS / Linux: bash install-macos-linux.sh
4. Important: The installer automatically preserves any existing config.json, API keys, wallpaper settings, and housekeeper protection rules on this machine—do not delete or overwrite my local configuration directories.
5. If the `agy` command is available, the installer automatically validates all three installed plugins under `~/.gemini/config/plugins/`. You can also re-verify from the repo root with:
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
   - agy plugin validate --strict plugins/antigravity-housekeeper
6. Report the installed paths and validation results, and remind me to restart Antigravity and enter my own external API key, preferred wallpaper, and confirm housekeeper protected processes & memory thresholds in the side panels.
```

### ② Multi-Device / Secondary Machine Auto-Sync

```text
Please update my local antigravity-plugins installation to the latest version (`orzic-router`, `agy-iqpi-wallpaper`, and `antigravity-housekeeper`):
1. Locate the existing antigravity-plugins repository on this machine; if you cannot find it, ask me for the path instead of blindly cloning a duplicate copy.
2. Enter the repository root and run `git pull --ff-only` to fetch the latest commits. If it fails (for example due to uncommitted local changes), stop immediately and report the reason—NEVER run `git reset --hard` to overwrite local state.
3. From the repository root, re-run the installer for my current OS (Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1`, macOS / Linux: `bash install-macos-linux.sh`), ensuring existing config.json, API keys, wallpaper settings, and housekeeper exemption rules remain untouched.
4. If the `agy` CLI is present, run from the repo root:
   - agy plugin validate --strict plugins/orzic-router
   - agy plugin validate --strict plugins/agy-iqpi-wallpaper
   - agy plugin validate --strict plugins/antigravity-housekeeper
5. Read CHANGELOG.md to summarize what changed in this update, and remind me to restart Antigravity for the updated plugins to take effect.
```

### ③ Post-Install Quota-Saving & Housekeeper Tuning

```text
First verify that I have restarted Antigravity and that `orzic-router` and `antigravity-housekeeper` are loaded, then walk me through setting up quota-saving routing and housekeeping:
1. Open the Orzic Router settings panel (or guide me to open it from the side panel).
2. I want to keep my flagship Antigravity model for supervisor decisions, core implementation, and final gates, while routing `scout` and `sonic` to an external provider (such as DeepSeek, OpenRouter, or local Ollama) for 0 Antigravity quota usage. Guide me in the proper order: first open the "External Providers" (外部服务商) tab, enter my own API key in the panel UI (never ask me to paste a plaintext key into chat), click "Test & Fetch Models" (测试连通并拉取模型) and "Save" (保存配置), and only then switch `scout` / `sonic` to that external provider and "Save" (保存配置).
3. If I have casual chat or note-taking directories that shouldn't trigger supervisor orchestration, help me add them to `excludedProjects` and Save.
4. Next, open the "Antigravity Housekeeper" (自动保洁) panel (or call `housekeeper_status`): help me tune `thresholdMB` (floor 1024 MB) to fit this machine's RAM, confirm the context reminder threshold (`compactNudgePercent`, default `80%`), and verify that `protectedProcesses` and `protectedKeywords` cover any messaging apps or local automation bots I want strictly isolated.
```

*Supply-Chain Security Tip: For stricter verification, ask your AI to check out a specific release tag (e.g., `v2.1.0`) or inspect the installer scripts before executing them.*

---

<a id="preview"></a>
## 🖼️ Visual Previews

*All UI screenshots below are rendered from sanitized sample data and contain no real API keys, private process names, or personal wallpapers.*

### 1. Orzic Router · Live Liquid-Glass Orchestration HUD (Stage-Relay)

<div align="center">
  <img src="./docs/assets/orzic-hud-preview.png" alt="Orzic Router Live Liquid-Glass Orchestration HUD and Stage-Relay Preview" width="100%" />
</div>

- **Stage-Relay Rebirth**: As long conversations progress, older HUD cards smoothly collapse into a `28px` minimal relay strip (`↳ 已接力至下方`) while a fresh active HUD spawns beneath the newest turn—keeping chat readable while allowing one-click inspection of prior stages.
- **Real-Time Subagent & Step Tracking**: See at a glance which role runs on `0-Quota External` vs. `Antigravity Native Subagent`, and click any role pill to inspect its active phase, model, and duration.
- **2-Second Auto-Collapse**: Once a run completes (`done`) and your pointer isn't hovering over the HUD, it folds quietly into a single summary bar after 2 seconds.

---

### 2. Orzic Router · Recommended 6-Role Quota-Saving Matrix

<div align="center">
  <img src="./docs/assets/orzic-settings-preview.png" alt="Orzic Router 6-Role Settings Panel Preview" width="100%" />
</div>

Every role can be switched independently between **`Antigravity Native`** and any **`External OpenAI-Compatible Provider`**:

| Role | Responsibility | Pure Native (Zero-Config) | 🌟 Recommended Hybrid 0-Quota Setup |
| :--- | :--- | :--- | :--- |
| **`scout`** | Fast read-only codebase exploration with compressed summaries | `Gemini Hydrogen` (Medium) | **External · DeepSeek / `deepseek-chat`** (0 Quota) |
| **`sonic`** | Rapid small edits, renames, and config tweaks | `Gemini Hydrogen` (Low) | **External · DeepSeek / `deepseek-chat`** (0 Quota) |
| **`task`** | Multi-file implementation, refactoring, builds, and tests | `Gemini Helium` (Medium) | `Gemini Helium` (Medium) or strong external coder |
| **`reviewer`** | Independent `git diff` review; rejects P0/P1 issues for rework | `Gemini Carbon` (Medium) | `Gemini Carbon` (Medium) |
| **`security`** | Audits auth, permissions, secrets, injection, and data-loss risks | `Gemini Carbon` (High) | `Gemini Carbon` (High) |
| **`architect`** | Deep architectural trade-offs, root-cause analysis, second opinions | `Gemini Neon` (XHigh) | `Gemini Neon` (XHigh) |

---

### 3. agy-iqpi-wallpaper · Sharp Full-Window Wallpaper + Frosted Workspace

<div align="center">
  <img src="./docs/assets/wallpaper-studio-preview.png" alt="agy-iqpi-wallpaper Sharp Full-Window Wallpaper and Frosted Side Panel" width="100%" />
</div>

- **Sharp Background × Tunable Frosted Controls**: The wallpaper image stays crisp on the underlying window layer while sidebars, command palettes, and modals get adjustable `Transparency` and `Blur`—preserving both atmosphere and text contrast.
- **Magic-Byte Image Header Sniffing**: Supports `.png`, `.jpg`, `.jpeg`, `.jfif`, `.webp`, `.gif`, and `.bmp` by inspecting actual magic bytes rather than trusting file extensions alone, while rejecting corrupted or non-image payloads.
- **Cross-Platform Media Import**: Native pickers on Windows plus cross-platform **"Upload / Import Images" (上传/导入图片)** and **"Manual Folder Path" (手动填路径)** across macOS, Linux, and Windows.
- **Fine Framing & Per-Image Dimming**: Supports `Cover / Contain / Stretch`, X/Y focal positioning, zoom, timed rotation, and per-wallpaper dim percentages.

---

### 4. antigravity-housekeeper · Tri-State Smart Memory Governance

<div align="center">
  <img src="./docs/assets/housekeeper-preview.png" alt="Antigravity Housekeeper v2.1.0 Tri-State Memory Governance and Business Process Isolation Panel" width="100%" />
</div>

```mermaid
stateDiagram-v2
    [*] --> ActiveEscort: "Antigravity focused in foreground"
    ActiveEscort --> BackgroundAntiBurn: "Unfocused continuously >= 5 min"
    BackgroundAntiBurn --> ActiveEscort: "Focus returns to Antigravity"
    ActiveEscort --> IdleDualSqueeze: "No keyboard/mouse input >= 5 min"
    BackgroundAntiBurn --> IdleDualSqueeze: "No keyboard/mouse input >= 5 min"
    IdleDualSqueeze --> ActiveEscort: "User input resumes"
    ActiveEscort --> StopHookTrim: "Stop Hook (85% threshold)"
    StopHookTrim --> ActiveEscort: "Reclaimed <120MB -> >=45m backoff"
```

| State / Trigger | Threshold & Policy | Protection & Isolation | Platform |
| :--- | :--- | :--- | :--- |
| **Active Escort** | Regular threshold (`1024–32768 MB` floor); auto-lowers by `25%` (min `1024 MB`) when host RAM `>= 82%` | Skips `< 800 MB` focused foreground windows so typing stays lag-free | Windows |
| **Background Anti-Burn** | Drops to `50%` of threshold (min `512 MB`) when unfocused for configured minutes | Single light trim of cold working-set pages without killing any process | Windows |
| **Idle Dual-Pass Squeeze** | Drops to `30%` of threshold (min `512 MB`) after idle minutes | **Dual-pass squeeze**: waits `800ms` after pass 1, then re-trims only stubborn `> 200 MB` processes | Windows |
| **Stop-Hook Release** | Uses `max(1024, thresholdMB × 85%)` | Skips routine chat silently; releases peak RAM in a fast detached worker; `< 120 MB` reclaimed triggers `>= 45m` backoff | Windows |
| **Cross-Platform Caretaker** | 5-guard old conversation auto-archive + 80% context single-shot `/compact` nudge + expired scratch/cache disk clean | Uses `UpdateConversation` only (zero deletion APIs) and skips symlinks/reparse points | **Windows / macOS / Linux** |

- **Tri-State Smart Sensing (Windows-Only)**: Automatically shifts between Active Escort, Background Anti-Burn, and Idle Dual-Pass Squeeze on Windows; gracefully skips memory trimming on macOS / Linux while keeping all other 3 features active.
- **Physically Cannot Kill Processes + Hard Allowlist Isolation**: Requests only `OpenProcess(0x0500)` + `EmptyWorkingSet` to compress cold pages with zero termination rights; hard-isolates Windows critical processes and custom `protectedProcesses` (`WeChat`, `DingTalk`, `Feishu`, etc.) across the entire pipeline.
- **80% Real Context Single-Shot Nudge (Zero Spam)**: Reads only the tail of the active session's `transcript.jsonl` to compute real context occupancy; emits a single `/compact` nudge at `80%` (configurable `50%–95%`), stays silent with zero disk writes as usage climbs, and resets automatically after `/compact`.

---

<a id="workflow"></a>
## 🧠 Supervisor Orchestration Workflow

```mermaid
flowchart LR
    U["User Prompt or Command"] --> S{"Supervisor Triage<br/>(excludedProjects / /direct?)"}
    S -->|"Excluded Project or /direct"| D["Direct Pass-Through · Native Chat"]
    S -->|"Enter Orchestration Mode"| R["6-Role Parallel & Staged Dispatch"]
    R --> E["External 0-Quota Roles<br/>(scout / sonic · DeepSeek, etc.)"]
    R --> A["Antigravity Native Subagents<br/>(task / architect)"]
    E --> G["Independent Review & Security Gate<br/>(reviewer + security)"]
    A --> G
    G -->|"P0/P1 or High Risk Found"| R
    G -->|"PASS Verified"| O["Concise Delivery · HUD Auto-Collapses"]
```

---

<a id="commands"></a>
## 🎛️ Everyday Natural-Language Commands

Once installed, you can control orchestration, visuals, and housekeeping naturally in chat without memorizing complex CLI flags:

| Use Case | What to Say / Type | Behavior |
| :--- | :--- | :--- |
| **Temporary direct edit by Supervisor** | Include `/direct`, `主管直接改`, or `别派子代理` in your prompt | Relaxes the strict supervisor gate for the current turn only, then restores it automatically on the next turn. |
| **Exclude casual chat/note projects** | Ask AI to add a project name or path to `excludedProjects` (or add it in the **Simulation & Exclusions (编排预览与放行词)** tab) | Matching folders bypass orchestration, write gates, and HUD popups completely. |
| **Create / restore lightweight Git checkpoints** | "Create an Orzic checkpoint first" or "Restore that checkpoint" | Creates lightweight zero-RAM Git ref checkpoints (`refs/orzic-checkpoints/*`, without polluting `git stash` or rewriting `HEAD`) and captures a safety checkpoint before restoring. |
| **Tune 6-role models or external APIs** | "Open Orzic Router settings" | Switch any role to DeepSeek, OpenRouter, or local Ollama, or adjust reasoning effort on the fly. |
| **Cooperate with native `/swarm` & `/goal`** | Use Antigravity's native `/swarm` or `/goal` commands | Aligns with native swarm/goal workflows when Native Mode Cooperation is enabled and yields cleanly to built-in Orchestrator. |
| **Switch wallpaper mode or dim level** | Press `Alt+Shift+W` (cycle mode), `Alt+Shift+←` `→` or `Alt+Shift+[` `]` (prev/next image), or open the **Wallpaper (壁纸)** panel | Toggle Normal / Wallpaper / Solid Black and tune global dim, per-image dim, and frosted glass blur live. |
| **Inspect housekeeper & protect processes** | "Open Antigravity Housekeeper panel" or "Check Antigravity memory usage and cleanup logs" | View live whitelisted memory, disk usage, protected-process status, and edit `protectedProcesses` / `protectedKeywords`. |

---

<a id="manual-install"></a>
## 📦 Manual Installation & Multi-Device Sync

> **Prerequisite**: **Node.js v20+** is required to run plugin MCP servers, hooks, and the wallpaper sidecar. Installing or updating **never overwrites** your existing `config.json`, API keys, wallpaper settings, or housekeeper exemption lists.

### Windows

1. Clone the repository:
   ```powershell
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   ```
2. **First-time install**: Double-click **`Windows-双击一键安装.bat`** in the repo root (or run `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1`; supports `-SkipRouter`, `-SkipWallpaper`, `-SkipHousekeeper`).
3. **Sync updates on other machines**: Double-click **`Windows-一键拉取更新并安装.bat`** to run `git pull --ff-only` and reinstall cleanly.

### macOS / Linux

1. Clone and install (supports `--skip-router`, `--skip-wallpaper`, `--skip-housekeeper`):
   ```bash
   git clone https://github.com/esseener/antigravity-plugins.git
   cd antigravity-plugins
   bash install-macos-linux.sh
   ```
   > Note: Working-set memory trimming is Windows-only (gracefully skipped on macOS/Linux without errors). **Expired cache disk cleanup, 5-guard conversation archiving, and 0-token `/compact` nudges work across Windows, macOS, and Linux.**
2. **Sync updates on other machines**:
   ```bash
   bash update-macos-linux.sh
   ```

Restart **Antigravity** and confirm `orzic-router`, `agy-iqpi-wallpaper`, and `antigravity-housekeeper` are enabled under **Plugins**.

<details>
<summary>🛠️ Developers: Local Build, Test & Strict Validation Commands</summary>

```bash
# 1. Build Orzic Router Settings & HUD and run its unit tests
npm --prefix packages/orzic-router-ui install
npm --prefix packages/orzic-router-ui run build
npm --prefix packages/orzic-router-ui test

# 2. Build Antigravity Housekeeper UI panel
npm --prefix packages/antigravity-housekeeper-ui install
npm --prefix packages/antigravity-housekeeper-ui run build

# 3. Run Wallpaper & Housekeeper test suites
node --test tests/agy-iqpi-wallpaper/*.test.mjs
node --test tests/antigravity-housekeeper/*.test.mjs

# 4. Strictly validate all 3 plugin manifests and structures
agy plugin validate --strict plugins/orzic-router
agy plugin validate --strict plugins/agy-iqpi-wallpaper
agy plugin validate --strict plugins/antigravity-housekeeper
```

</details>

---

<a id="privacy"></a>
## 🔒 Privacy & Security Commitment

- **100% Local Storage · Zero Telemetry**: This plugin suite collects zero telemetry and makes zero background cloud reports. Local files are organized strictly into four local directories:
  - **Installed plugins**: `~/.gemini/config/plugins/`
  - **`orzic-router` config & runtime data** (API keys, role profiles, orchestration logs): `~/.gemini/antigravity/plugin_data/orzic-router/` (overridable via `PLUGIN_DATA`)
  - **`agy-iqpi-wallpaper` config & uploaded gallery** (`wallpaper.json` and `uploads/`): `~/.gemini/config/agy-iqpi-wallpaper/`
  - **`antigravity-housekeeper` config & runtime data** (`config.json`, `history.json`, locks/logs): `~/.gemini/antigravity/plugin_data/antigravity-housekeeper/` (overridable via `PLUGIN_DATA`)
  - *Data-flow transparency*: When you explicitly enable an external provider (such as DeepSeek or OpenRouter), prompts and code snippets for those assigned roles are sent to the provider endpoint you configured.
- **Non-Destructive Updates**: Neither AI-assisted updates nor `install-*` / `update-*` scripts overwrite your existing `config.json` or wallpaper preferences.
- **Defense-in-Depth Hardening**:
  - **External Request Hardening (`orzic-router`)**: External provider URLs enforce **baseline SSRF protection**, blocking `0.0.0.0`, link-local ranges (`169.254.*`, `fe80::`), cloud metadata endpoints, and `3xx` redirects; logs and HUD snapshots automatically redact secrets.
  - **Wallpaper Path & Header Verification (`agy-iqpi-wallpaper`)**: Enforces local absolute path validation, gallery-ID mapped reads, and **Magic-Byte header verification**.
  - **Non-Destructive Memory Trim + Anti-ReDoS + Symlink Protection (`antigravity-housekeeper`)**:
    - Memory trimming requests only `OpenProcess(0x0500)` (`PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA`) to invoke `EmptyWorkingSet`, which **physically cannot terminate processes**. Windows critical system processes (`csrss`, `lsass`, `smss`, `wininit`, `services`, `dwm`, `explorer`, `svchost`) are always hard-exempted, alongside user-defined `protectedProcesses` and literal case-insensitive `protectedKeywords` (**no regex matching** to prevent ReDoS/injection) verified across root collection, BFS expansion, pre-`OpenProcess`, and post-`QueryFullProcessImageNameW`.
    - Auto-archiving only calls `UpdateConversation` after all 5 safety guards pass (not current conversation, `RUN_STATE_IDLE`, unpinned, unstarred, inactive beyond cutoff); **zero `DeleteConversation` APIs exist** in the codebase. Loopback calls enforce port `1..65535`, `redirect: 'error'`, and strip CSRF/LS environment variables when archiving is inactive.
    - Disk cleanup skips symlinks and Windows reparse points (`ReparsePoint`) and enforces strict subpath containment.
    - Context tail-reading is locked to Antigravity `brain` directories and the `transcript.jsonl` allowlist (blocking symlinks/reparse points, mixed UNC paths, NT prefixes, and ADS), performing zero disk writes when latch state is unchanged.

---

<a id="faq"></a>
## ❓ FAQ

<details>
<summary>1. Why is Node.js v20+ required?</summary>

All three plugins' MCP servers, hook scripts, and wallpaper sidecar rely on modern Node.js ESM, native `fetch`, and atomic file-write primitives available in Node v20+. Run `node -v` to confirm `v20.0.0` or newer.

</details>

<details>
<summary>2. What if the Wallpaper (壁纸) panel says it is not yet connected to the main window display layer?</summary>

Your images are already saved in your local gallery and can be previewed inside the panel, while the wallpaper service has not yet attached to Antigravity's main window display layer. Fully quit Antigravity (making sure no old background processes remain) and relaunch it.

</details>

<details>
<summary>3. Will updating or reinstalling overwrite my API keys, wallpaper settings, or housekeeper exemptions?</summary>

**No.** This repository only ships source code and sanitized templates ([`templates/orzic-router-config.example.json`](./templates/orzic-router-config.example.json) and [`templates/antigravity-housekeeper-config.example.json`](./templates/antigravity-housekeeper-config.example.json)). The installers only initialize a template if no local config exists yet; existing `config.json` and `wallpaper.json` files are preserved intact.

</details>

<details>
<summary>4. Can Housekeeper accidentally kill WeChat, Feishu, DingTalk, or my local bots?</summary>

**No.** First, the trimmer only requests `OpenProcess(0x0500)` to call `EmptyWorkingSet` and **physically lacks process-termination rights**. Second, it only targets Antigravity / `language_server` / `agy` / `magpie` and their `msedgewebview2` children, and `WeChat`, `Weixin`, `WeChatAppEx`, `DingTalk`, `Feishu`, `Lark` are protected in `protectedProcesses` by default—plus you can add any custom process names or path/command-line keywords in the UI.

</details>

<details>
<summary>5. Does Antigravity Housekeeper work on macOS / Linux?</summary>

**Three of its four modules work cross-platform.** Working-set trimming (`EmptyWorkingSet`) is Windows-specific and gracefully skipped on macOS/Linux without errors, while **expired cache/scratch disk cleanup, 5-guard conversation auto-archiving, and 0-token `/compact` nudges** run on Windows, macOS, and Linux.

</details>

<details>
<summary>6. Which external model providers are supported?</summary>

Any provider offering **OpenAI-compatible `/v1/chat/completions` and `/v1/models` endpoints**. Built-in templates cover **DeepSeek**, **OpenRouter**, and local **Ollama**, and you can add custom providers anytime in the **External Providers (外部服务商)** tab.

</details>

---

## 📄 Project Structure & License

```text
antigravity-plugins/
├── docs/assets/                            # Sanitized high-DPI preview screenshots
├── packages/
│   ├── orzic-router-ui/                    # Orzic Router Settings & HUD source + unit tests
│   └── antigravity-housekeeper-ui/         # Housekeeper UI source & build script
├── plugins/
│   ├── orzic-router/                       # Multi-agent supervisor router plugin (Hooks / MCP / UI)
│   ├── agy-iqpi-wallpaper/                 # Sharp full-window wallpaper + frosted glass plugin
│   └── antigravity-housekeeper/            # Tri-state memory, disk, archive & compact-nudge plugin
├── templates/                              # Sanitized default config templates (Router & Housekeeper)
├── tests/
│   ├── agy-iqpi-wallpaper/                 # Wallpaper plugin unit tests
│   └── antigravity-housekeeper/            # Housekeeper unit tests (isolation / MCP / hooks / bounds)
├── install-windows.ps1                     # Windows installer
├── Windows-双击一键安装.bat                # Windows one-click install launcher
├── Windows-一键拉取更新并安装.bat          # Windows pull & update launcher
├── install-macos-linux.sh                  # macOS / Linux installer
├── update-macos-linux.sh                   # macOS / Linux pull & update script
├── CHANGELOG.md                            # Release changelog
├── LICENSE                                 # MIT License
├── README.md                               # Chinese Home Page (Default)
└── README.en.md                            # English Home Page
```

[MIT License](./LICENSE) © 2026 esseener · View [CHANGELOG](./CHANGELOG.md)
