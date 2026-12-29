# 更新日志

## v2.1.0

### Antigravity 自动保洁 (`plugins/antigravity-housekeeper`)
- **全新加入套装（第 3 款开源插件）**：挂着即全自动运行，提供三态智能内存治理、任务收尾泄压、旧对话安全归档、长对话 0-Token `/compact` 提醒与过期缓存磁盘保洁五大能力，零 `node_modules` 运行时依赖。
- **三态智能感知 + 系统内存压力自适应（Windows 专属）**：
  - **活跃工作态**：常规阈值（硬保底 `1024–32768 MB`）+ 前台窗口护航（保护 `< 800 MB` 前台窗口）；系统物理内存占用 `>= 82%` 时自动临时减负 25%（不低于 `1024 MB`）。
  - **后台防空烧态**：离开 Antigravity 切去使用其他软件连续达设定分钟数（默认 `5` 分钟），自动降档至 `50%`（最低 `512 MB`）单轮轻修剪。
  - **离开空闲态**：键鼠无操作满设定分钟数自动降档至 `30%`（最低 `512 MB`），执行**两段式压榨**（800ms 后对仍 `> 200 MB` 的进程精准补扫）。
  - **防空转自退避**：单次自动修剪释放 `< 120 MB` 时，自动将冷却拉长至至少 `45` 分钟。
- **通用自定义业务进程安全隔离**：
  - 彻底移除私有硬编码进程名，升级为可配置的 `protectedProcesses`（进程名白名单，开源默认 `["WeChat", "Weixin", "WeChatAppEx", "DingTalk", "Feishu", "Lark"]`）与 `protectedKeywords`（路径/命令行关键词，严格采用忽略大小写纯字面量匹配，禁止正则以防 ReDoS 与注入）。
  - 内置 Windows 系统关键进程硬豁免（`csrss`、`lsass`、`smss`、`wininit`、`services`、`dwm`、`explorer`、`svchost`），在根收集、BFS 扩散、`OpenProcess(0x0500)` 前与 `QueryFullProcessImageNameW` 后全链路严格拦截。
  - 仅申请 `PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA`（`0x0500`）调用 `EmptyWorkingSet`，物理上不具备终止进程权限。
- **全平台优雅降级与 4 重协同**：
  - 非 Windows 平台（macOS / Linux）自动优雅跳过内存修剪并返回清晰提示，**过期缓存磁盘清理、旧对话每日五重保护安全归档（仅 `UpdateConversation`，无任何删除接口）与长对话 80% 真实上下文单次 `/compact` 提醒全平台正常可用**。
- **80% 真实上下文单次 `/compact` 提醒（零刷屏、零冗余写盘）**：
  - 升级 `PreInvocation` Hook 为真实模型上下文占比检测（`compactNudgePercent: 80`，面板支持 `50%–95%` 调节）：通过 `resolveModelContextWindow` 适配 `512k` / `200k` / `1m` 上下文窗口，分块尾读 `transcript.jsonl`（`256 KB + 768 KB`）。
  - 尾读路径强制锁定 Antigravity `brain` 目录与 `transcript.jsonl` 白名单，拦截符号链接/重解析点、混合 UNC、NT 前缀与 ADS，并采用无原型链映射防御 `__proto__` 键注入与状态未变零写盘锁存（`/compact` 后自动复位，调高阈值可再提醒一次）。
- **安装器、前端构建与跨平台单测接入**：
  - 新增 `packages/antigravity-housekeeper-ui/`、`templates/antigravity-housekeeper-config.example.json` 与 `tests/antigravity-housekeeper/housekeeper.test.mjs`（16 项全自动校验）；`install-windows.ps1`（`[switch]$SkipHousekeeper`）与 `install-macos-linux.sh`（`--skip-housekeeper`）自动保留本机已有 `config.json`，并纳入 `agy plugin validate --strict` 校验。

## v2.0.0

### Orzic Router (`plugins/orzic-router`)
- 完整集成 6 角色编排路由（`scout` / `sonic` / `task` / `architect` / `reviewer` / `security`）、严格主管门禁、Stop 自动返工审查、Git 安全检查点与实时液态玻璃编排舱（HUD）。
- 支持 Antigravity 原生子代理与 OpenAI 兼容外部服务商（0 Antigravity 额度消耗）自由混编。
- 构建与测试脚本全面改为相对路径，支持 Windows / macOS / Linux 跨平台开发与校验。

### Antigravity 壁纸磨砂玻璃插件 (`plugins/agy-iqpi-wallpaper`)
- **Magic-Byte 真实图片嗅探**：支持 `.png` / `.jpg` / `.jpeg` / `.jfif` / `.webp` / `.gif` / `.bmp`，按真实文件头字节而非仅凭扩展名提供服务（解决部分网图保存为 `.jpg` 实为 WebP/PNG 导致的 `404 Invalid image` 问题），同时拦截损坏或非图片文件。
- **跨平台上传与手动路径**：新增「上传/导入图片」（`<input type="file" multiple>` + `POST /api/files/upload`）与可折叠「手动填路径」（`POST /api/folders/add-path`），macOS / Linux / Windows 均可直接导入图片到插件数据目录。
- **Windows 原生选图弹窗加固**：使用 `powershell.exe -NoProfile -NonInteractive -Sta -EncodedCommand`（UTF-16LE Base64）与隐藏 `TopMost` 宿主窗体，解决弹窗躲在主窗口后方及中文编码/单选数组序列化异常；解析唯一 `ORZIC_WP_JSON:` 标记行，免疫 Profile 输出干扰。
- **原子保存与体验优化**：Windows 文件保存增加 `EPERM`/`EBUSY`/`EACCES` 短退避重试；首次添加含图片文件夹自动选中首图并切换至壁纸模式；新增主窗口显示层未连接诊断提示条与缩略图损坏回退占位。
- 移除硬编码本机路径，改用 `IQPI_WALLPAPER_CONFIG` 环境变量可选导入。

### 跨设备安装与一键更新
- 提供 `install-windows.ps1`、`Windows-双击一键安装.bat`、`Windows-一键拉取更新并安装.bat`、`install-macos-linux.sh` 与 `update-macos-linux.sh`，更新插件代码时自动保留本机已有配置与 API Key，绝不覆盖。
