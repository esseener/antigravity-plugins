# Orzic Router · 主管编排态（v2.0）

**主模型即主管，输入即进编排态。**

你可以在右下角直接选 **`Gemini Neon`**（或任何你喜欢的模型）作为**主管（Supervisor）**。每次在输入框正常发话，插件都会**零等待**进入编排状态并展示内联编排条，由主管负责理解意图、澄清歧义、拆解任务，并按你配置的模型与思考强度调配 6 个专业角色协同完成：

| 角色 | 默认子代理 / 后端 | 默认模型与思考强度 | 职责 |
| --- | --- | --- | --- |
| `scout` 侦察 | `orzic-scout`（只读） | `Gemini Hydrogen (Medium)` | 快速并行检索仓库，带回压缩摘要，保主管上下文干净 |
| `sonic` 机械 | `orzic-sonic` | `Gemini Hydrogen (Low)` | 边界清晰的局部小改、重命名、配置微调 |
| `task` 执行 | `orzic-task` | `Gemini Helium (Medium)` | 多文件开发、功能实现、构建与验证测试 |
| `reviewer` 验收 | `orzic-reviewer` 或外部 DeepSeek | `Gemini Carbon (Medium)` | 独立只读检查 `git diff` 与跨边界逻辑，P0/P1 返工 |
| `security` 审计 | `orzic-security` 或外部 DeepSeek | `Gemini Carbon (High)` | 权限/认证/密钥/数据安全审计（默认按风险触发） |
| `architect` 顾问 | `orzic-architect`（只读） | `Gemini Neon (XHigh)` | 疑难设计取舍与独立第二意见 |

## 严格主管门禁（Strict Supervisor）

默认开启：通过 `PreToolUse` Hook 拦截主管直接对业务源码调用 `write_file` / `edit_file`，强制派发给便宜的 `orzic-sonic` 或 `orzic-task` 子代理执行（允许写 artifact 与根目录 `PLAN.md`）。可在配置面板一键关闭，或在单轮消息里写 `/direct` / `主管直接改` / `别派子代理` 临时放行。

## 配置与外部便宜模型（0 Antigravity 额度）

从左侧边栏 / 右侧面板 `+` 菜单打开 **Orzic Router**，或输入 `/orzic-router`：
- 6 个角色的模型与思考强度全部独立可选、可替换。
- 支持接入 DeepSeek / OpenRouter / Ollama / 任意 OpenAI 兼容服务商，把 `reviewer`（代码验收）与 `security`（安全审计）切到外部便宜模型，彻底不消耗 Antigravity 额度。
- Key 仅保存于本机插件私有目录 `${PLUGIN_DATA}/config.json`，UI 与模型侧均自动脱敏。

## 边界说明

- `invoke_subagent` 当前仅支持 Antigravity 目录内的 Gemini 系列模型（不含 Claude 5.5）；若想在主对话用 Claude 5.5 当主管，完全没问题，下属角色仍会按你配置的 Gemini / 外部模型执行。
- 严格门禁只作用于主会话 `write_file` / `edit_file`；子代理设置了 `inheritCustomizations: false`，不会递归触发 Hook 或被门禁误拦。
