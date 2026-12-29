---
name: orzic-router
description: >-
  打开 Orzic Router 主管编排配置面板，查看或修改六角色（scout 侦察 / sonic 机械 / task 执行 / reviewer 验收 / security 安全审计 / architect 深度顾问）的模型与思考强度、外部服务商、严格主管门禁及编排开关。
  当用户提到 Orzic Router、主管编排、打开配置面板、切换角色模型/思考强度、严格门禁或外包验收/审计时使用。
---

# Orzic Router 主管编排管理

使用 `orzic-router_router` MCP 服务管理与委派外部模型：

1. **打开可视化配置面板**：调用 `orzic_router_open_panel`（参数 `{}`）。用户也可从左侧边栏或右侧面板 `+` 菜单打开 **Orzic Router**。
2. **查看状态与六角色配置**：调用 `orzic_router_status`（不回显真实 API Key）。
3. **查询可选模型目录**：调用 `orzic_router_list_models`（`forceRefresh: true` 可刷新 `agy models`）。
4. **修改单角色模型与思考强度**：调用 `orzic_router_set_role`（`role`: `scout` | `sonic` | `task` | `architect` | `reviewer` | `security`）。
5. **切换全局编排开关**：调用 `orzic_router_set_switches`（`enabled`、`strictSupervisor`、`showBanner`、`autoReviewOnStop`、`nativeModeCoop`、`conciseVisualMode`、`gitCheckpoints`、`reviewerBackend`、`securityBackend`、`securityPolicy`、`maxReworkRounds`）。
6. **外部便宜模型协作（0 Antigravity 额度）**：
   - `orzic_delegate_role`：用配置的外部服务商执行任意角色（`scout`/`sonic`/`task`/`architect` 多步工作区工具代理，或 `reviewer`/`security` 独立验收/审计；需显式传入安全工作区 `cwd`）。
   - `orzic_delegate_review`：用配置的外部服务商独立只读审 `git diff`，自动标记该 diff 已验收，避免 `Stop` 重复审查。
   - `orzic_delegate_audit`：用配置的外部服务商独立做安全审计。
   - `orzic_delegate_external`：把纯摘要、草拟或轻量分析交给外部便宜模型。
7. **轻量 Git 回退点（0 运存、零拷贝）**：
   - `orzic_checkpoint`：`action` 为 `create` | `list` | `restore` | `prune`（需传安全工作区 `cwd`）。基于 `refs/orzic-checkpoints/*` 与 `git stash create`，不复制文件、不污染 `git stash list`、不改 `HEAD` 历史，恢复前自动创建保护点。
8. **原生模式协同与视觉验收简洁汇报**：
   - 自动识别 `/goal`、`/swarm` 与官方 `Orchestrator` 并切换协同/退让策略；前端界面改动验收前优先做 `browser` 视觉自检，交付时用三段大白话汇报。
