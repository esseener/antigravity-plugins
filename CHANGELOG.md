# 更新日志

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
