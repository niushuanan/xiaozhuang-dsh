# Xiaozhuang DSH

[English](README.md) | 中文

本地源码整合基于 DeepSeek Harness **0.2.1-alpha.1**，包含 20 个原生插件目录及本地适配的 Ego Browser。全部插件使用 [dsh-plugin-upgrade-skill](https://github.com/oh-my-dsh/dsh-plugin-upgrade-skill/) 完成迁移。下方已发布的 Xiaozhuang v0.4.2 下载仍是上一版发行包。当前源码升级保留 Harness Home、模型凭据、设置和历史会话文件。

**用原生插件，把 DeepSeek Harness 变成更适合日常工作与聊天的本地 AI 工作台。**

[![最新版本](https://img.shields.io/github/v/release/niushuanan/xiaozhuang-dsh?display_name=tag&sort=semver&label=release&color=111111)](https://github.com/niushuanan/xiaozhuang-dsh/releases/latest) [![DSH Plugin](https://img.shields.io/badge/DSH-dsh--plugin-4169e1)](https://github.com/topics/dsh-plugin) [![MIT](https://img.shields.io/badge/license-MIT-111111)](LICENSE) [![dshfind](https://dshfind.com/api/badge/niushuanan/xiaozhuang-dsh?lang=zh)](https://dshfind.com/plugins/niushuanan/xiaozhuang-dsh?ref=badge)

<p align="center">
  <a href="https://dshfind.com/plugins/niushuanan/xiaozhuang-dsh?ref=badge"><img src="https://dshfind.com/api/card/niushuanan/xiaozhuang-dsh?lang=zh" alt="Xiaozhuang DSH 在 dshfind 的展示卡" width="440"></a>
</p>

[下载最新版本](https://github.com/niushuanan/xiaozhuang-dsh/releases/latest) · [查看全部插件](#plugins) · [给项目 Star](https://github.com/niushuanan/xiaozhuang-dsh) · [DeepSeek Harness 上游](https://github.com/deepseek-ai/deepseek-harness)

> 独立社区发行版，不是 DeepSeek 官方产品。保留上游架构、许可证和署名。

<p align="center">
  <img src="docs/assets/readme/plugin-catalog.png" alt="小庄的插件：可搜索、启停和导出 16 个原生插件" width="800">
</p>

## 这是什么

Xiaozhuang DSH 保留 DeepSeek Harness 的 Agent、会话、工具、模型和插件主干，在同一个产品里补齐真实桌面操作、聊天模式、并行协作、Skill、长期记忆、用量观察和安全更新。新增能力优先做成可独立启停、导出和维护的原生插件。

侧边栏和浏览器标签使用产品插件提供的 Xiaozhuang DSH 品牌名。已有导入聊天与 Agent 会话在相邻历史格式升级后保留标题、分组和最近活动排序；每个分组按 5 → 10 → 20 条逐步展开，方便查找更早的对话。历史转换保留原始文件。Safari 桌面窗口和 Chromium 浏览器通过同一历史读取逻辑展示 Agent 回答及可展开的工具结果。重新打开桌面窗口时自动恢复仍有效的已保存登录；登录过期时，没有地址栏的窗口也能在页内恢复登录。服务重启后，已打开的页面提供手动重新加载入口。各产品设置入口保留原有自定义图标，由各自插件提供并随插件移除。

| 开始工作 | 开始聊天 |
| --- | --- |
| 绑定工作区，使用 Agent、工具、权限和 Skill 完成任务。 | 不选文件夹、不授予执行权限，打开即可聊天并上传图片或文本。 |

## 你得到什么

| 用户任务 | 产品能力 |
| --- | --- |
| **在工作台里看清一切** | 右侧栏 + 底部面板：文件、编辑器、真实终端、Git、内嵌浏览器、后台任务与侧边对话，按会话隔离。 |
| **完成复杂工作** | Teamwork、多 Agent 和隔离 Git worktree 并行推进，主 Agent 统一汇总。 |
| **管理知识与上下文** | Skill 管理、划词引用、侧边聊天和两份可编辑的长期记忆。 |
| **保持对话顺手** | 聊天模式、DeepSeek 历史导入、多对话分屏、会话内模式切换、图片理解和连续输出。 |
| **看清模型消耗** | DeepSeek、KIMI、GLM、GPT 用量，以及会话和整机 Token 详情。 |
| **安全持续更新** | 每 6 小时检查上游，窄范围 Agent 处理兼容，空闲切换并支持回滚。 |

<a id="run"></a>

## 开始使用

### 推荐：发行包

[Xiaozhuang DSH v0.4.2](https://github.com/niushuanan/xiaozhuang-dsh/releases/tag/xiaozhuang-v0.4.2) 已包含构建好的 Host、Client 和 Web 产物。

```sh
tar -xzf xiaozhuang-dsh-v0.4.2-prebuilt-source.tar.gz
cd xiaozhuang-dsh-v0.4.2
corepack enable
pnpm install --frozen-lockfile
pnpm dsh web
```

[直接下载](https://github.com/niushuanan/xiaozhuang-dsh/releases/download/xiaozhuang-v0.4.2/xiaozhuang-dsh-v0.4.2-prebuilt-source.tar.gz) · [SHA-256](https://github.com/niushuanan/xiaozhuang-dsh/releases/download/xiaozhuang-v0.4.2/SHA256SUMS.txt)

<a id="run-from-source"></a>

### 从源码运行

```sh
git clone https://github.com/niushuanan/xiaozhuang-dsh.git
cd xiaozhuang-dsh
corepack enable
pnpm install --frozen-lockfile
pnpm run build:official
pnpm dsh web
```

要求 Node.js `^22.19.0` 或 `>=24.0.0`，pnpm `11.7.0`。Web 默认打开 `http://127.0.0.1:3080`。本机窗口直接进入，浏览器会话到期后自动恢复，无需复制启动令牌。

<a id="plugins"></a>

### 原生图片输入

直接在输入框粘贴、拖入或上传图片。DeepSeek V4.1 等支持图片的模型直接接收原始附件，无需读图插件。修改内置 DeepSeek 模型的显示名称会保留默认输入能力；显式设置的输入类型仍优先。

## 17 个原生插件

在 **设置 → 小庄的插件** 中搜索、启停或选择导出。导出的 ZIP 包含源码、清单、哈希和 AI 安装说明。

### 工作能力

#### 01 · 侧边工作台

VSCode 风格右侧栏 + 底部面板：文件与编辑器、真实终端、Git 面板、支持显式网址／直接搜索模式的沙箱浏览器（拒绝嵌入时回退系统浏览器）、后台任务与 Codex 式侧边对话，全部按会话隔离、可拆分合并，并开放 `ctx.betterSidebar` 供后续插件注册页面。它的设置页与产品其余页面共用清晰的标题层级和无外围边框的扁平分区。

<p align="center"><img src="docs/assets/readme/plugins/01-workbench.webp" alt="侧边工作台的文件面板、标签栏与内嵌浏览器入口" width="800"></p>

#### 02 · Teamwork（[独立仓库](https://github.com/niushuanan/dsh-teamwork)）

原生 `subagent` 与 `subagent_fork` 负责常规并行任务；主 Agent 会把困难实现或独立复核选择性升级给可热插拔的 Codex、Z Code 外部专家，并通过同一套委派约定统一检查和汇总结果。关闭某位专家会同步移除可调用工具，重新开启即可恢复，无需重建工作流。

<p align="center"><img src="docs/assets/readme/plugins/02-teamwork.webp" alt="Teamwork 的并发协作与外部专家设置" width="800"></p>

#### 03 · 并发 worktree 协作（[独立仓库](https://github.com/niushuanan/dsh-parallel-worktree)）

把适合并行的任务放进隔离 Git worktree，完成后检查冲突并安全合回当前分支。

<p align="center"><img src="docs/assets/readme/plugins/03-parallel-worktree.webp" alt="并发 worktree 协作的开关和并发数量" width="640"></p>

### 对话体验

#### 04 · 鲸少女（[独立仓库](https://github.com/niushuanan/dsh-whale-girl)）

常驻输入框旁，集中提供一键换边、任务状态、语音听写和可配置的快捷动作。

<p align="center"><img src="docs/assets/readme/plugins/05-whale-girl.webp" alt="鲸少女的外观和快捷操作设置" width="800"></p>

#### 05 · 聊天模式（[组合仓库](https://github.com/niushuanan/dsh-chat-migration)）

不选文件夹、不授予 Agent 执行权限，打开即可和模型聊天，并保留文件上传与联网搜索入口。

<p align="center"><img src="docs/assets/readme/plugins/06-pure-chat.webp" alt="聊天模式的无工作区聊天输入页" width="812"></p>

#### 06 · 导入对话（[组合仓库](https://github.com/niushuanan/dsh-chat-migration)）

在**设置 → 导入对话**选择 DeepSeek 官方导出的 JSON 或 ZIP，先按 DeepSeek 的独立对话窗口预览、搜索和勾选，再把选中的原始顺序、标题、时间、回答和导出中已有的思维过程迁入原生聊天列表。已经导入的窗口会直接标记并跳过，不会生成副本。它和聊天模式分别启停、分别导出；组合仓库同时提供两项能力。

<p align="center"><img src="docs/assets/readme/plugins/06-chat-import.webp" alt="导入对话插件的 DeepSeek 历史导入设置页" width="800"></p>

#### 07 · 多对话分屏（[独立仓库](https://github.com/niushuanan/dsh-multi-window)）

把两个会话并排放进同一工作区，分别查看、输入和继续执行。

<p align="center"><img src="docs/assets/readme/plugins/07-multi-window.webp" alt="两个 DSH 会话并排显示和独立操作" width="920"></p>

#### 08 · 选中操作（[独立仓库](https://github.com/niushuanan/dsh-selection-memory)）

在回答里划词，原地引用、写入记忆或打开侧边聊天，不打断当前阅读。

<p align="center"><img src="docs/assets/readme/plugins/08-selection-actions.webp" alt="回答划词后的引用、记忆和侧边聊天工具条" width="920"></p>

#### 09 · 长期记忆（[独立仓库](https://github.com/niushuanan/dsh-selection-memory)）

分别维护“选中记忆”和“AI 主动记忆”两份全局文档，内容可见、可改、可恢复。

<p align="center"><img src="docs/assets/readme/plugins/09-long-term-memory.webp" alt="长期记忆的两份可编辑全局文档" width="800"></p>

#### 10 · 持续适配（[独立仓库](https://github.com/niushuanan/dsh-adaptive-update)）

每 6 小时检查上游，只让 Agent 处理必要兼容点，空闲切换，失败自动回滚。

<p align="center"><img src="docs/assets/readme/plugins/10-adaptive-update.webp" alt="持续适配的自动更新状态、版本和立即检查入口" width="800"></p>

#### 11 · Skill 管理（[独立仓库](https://github.com/niushuanan/dsh-skill-manager)）

直接查看 Skill 的分类、介绍、目录和文件内容，也能从文件、文件夹、ZIP 或 GitHub 自适应导入。

<p align="center"><img src="docs/assets/readme/plugins/11-skill-manager.png" alt="Skill 管理单列目录：分类标签、两行简介与可写徽章" width="800"></p>

#### 12 · 流畅输出

消息发送后立即进入对话，思考、工具和回答连续呈现，不再先空等状态变化。

<p align="center"><img src="docs/assets/readme/plugins/12-smooth-output.webp" alt="连续呈现上下文、思考和回答的会话消息流" width="748"></p>

#### 13 · Agent 预设

在会话中随时切换一整套工具、提示词和能力组合，也可以复制后自定义。

<p align="center"><img src="docs/assets/readme/plugins/13-agent-presets.webp" alt="Agent 预设的内置模式和自定义入口" width="800"></p>

### 数据与用量

#### 14 · 模型用量（[独立仓库](https://github.com/niushuanan/dsh-model-usage)）

在对话顶部快速查看 DeepSeek 余额和 KIMI、GLM、GPT 配额，默认每 5 分钟刷新。

<p align="center"><img src="docs/assets/readme/plugins/14-model-usage.webp" alt="DeepSeek、KIMI、GLM 和 GPT 模型用量卡片" width="520"></p>

#### 15 · 会话运行详情

展开当前会话的轮次、步骤、耗时、首 Token、输出速度和缓存命中。

<p align="center"><img src="docs/assets/readme/plugins/15-session-runtime.webp" alt="当前会话的运行步骤、耗时、速度和 Token 详情" width="620"></p>

#### 16 · Token 总览（[独立仓库](https://github.com/niushuanan/dsh-token-overview)）

按今天、近 7 天、本月或全部查看多客户端 Token、调用和成本趋势。设置页今日趋势直接显示已用和全天预计，数值四舍五入为整数，沿用三小时柱图，以实色表示已用、浅色叠加预计剩余。累计里程碑展示达成日期、自然日与活跃日、阶段耗时、单日峰值和连续使用记录。曲线向后预测一个自然月，以虚线、参考区间和滚动回测误差区分未来估算。详细报告页首直接显示今日已用的精确数字，并自动更新。设置页和报告共用今日实测数据，平台、模型、厂商和 Token 类型同步更新。打开任一页面时，Codex 和 DeepSeek Harness 每 30 秒检查一次，其他支持的平台每两分钟采集一次。全天预测随实测更新，打开页面时约每四分钟用最新实测重新估算剩余用量。平台的完整用量记录不足八天时，先按历史小时用量估算，并将预测区间标为暂定。逐小时用并排柱比较今天、昨天和近七天均值，也可切换累计实虚线，折叠说明中保留真实预测误差和 10% 目标。模型名称跨平台归一化，详细报告以紧凑工具栏提供即时搜索和可搜索的筛选菜单，合并后的模型明细保留来源平台。增长节奏支持 1–97 期移动平均，可切换查看平台贡献、缓存复用和模型调用。今日预测用已与日总量核对的完整小时记录修正旧观测，累计与每小时视图同步展示昨天对比。

<p align="center"><img src="docs/assets/readme/plugins/16-token-overview.webp" alt="跨客户端 Token 核心指标和分时用量趋势" width="800"></p>

## 内置交易工作区

点击侧栏的 **交易**，使用跨市场自选、行情图表、指标、策略、研究知识库和持仓台账。**发给 Agent** 将当前市场资料和可用的图表截图追加到当前会话草稿，由你检查后发送。**返回会话** 回到原有工作台。交易设置沿用现有设置窗口，四个可选交易角色与普通预设并存。

交易能力随整合版源码构建，集中位于 [`plugins/trading/`](plugins/trading/README.md)，无需另行安装，也不建立独立发布仓库。交易数据存放在 `$DSH_HOME/trading`，保留原有会话、模型设置和默认预设。下单默认模拟；数据源凭据在本机配置，实盘执行保留上游审批要求。

交易代码来自 [dsh-trading](https://github.com/zhu1090093659/dsh-trading)，保留 **PolyForm Noncommercial 1.0.0** 许可证。详见[来源与整合范围](plugins/trading/UPSTREAM.md)。交易组件不适用本仓库的 MIT 许可，商业使用需要先获得上游作者书面授权。

<p align="center"><img src="plugins/trading/assets/workspace.png" alt="整合在小庄 DSH 内的交易研究工作区" width="800"></p>

#### 17 · Mac 内存看板

在侧栏打开 **内存看板**，用应用原生 Logo、主题色和方块面积查看占用，点选即可退出应用。整机内存、可回收缓存与系统压力单独读取；应用数值包含压缩和磁盘交换。关闭看板即停止采集。详见[插件说明](plugins/memory-board/README.md)。

## Superagent 插件

在现有工作台侧栏打开 **Superagent**，配置 GitHub 或飞书请求来源、授权策略和任务执行。原生插件位于 [`plugins/superagent/`](plugins/superagent/README.md)，复用当前 DSH 服务及模型配置，仅给自身任务设置子进程环境。目标仓库和机器人账号配置完成后才开始接单。

## 数据、模型与更新

- 仓库和发行包不包含 API Key、登录信息、对话记录或本机 DSH 配置。
- DeepSeek 官方提供方使用 [Messages 接口](packages/llm/llm-deepseek/README.md#endpoint-and-wire-format)。已有配置若将 `baseURL` 覆盖为 `https://api.deepseek.com`，需改为 `https://api.deepseek.com/anthropic`，避免沿用 OpenAI 根地址导致 `HTTP_404`。
- Skill 导入、长期记忆维护和兼容适配默认使用低成本的 `deepseek-official/deepseek-v4-flash-vision-exp`；普通工作和聊天使用用户选择的模型。
- 持续适配保留原 DSH Home、对话和附件；候选版本失败时恢复源码与数据，只保留一份回滚快照并清理临时工作树。

## 开发与反馈

[开发指南](docs/development.zh.md) · [架构文档](docs/architecture.zh.md) · [贡献指南](CONTRIBUTING.zh.md) · [Issues](https://github.com/niushuanan/xiaozhuang-dsh/issues)

通用修复建议提交给 [DeepSeek Harness 上游](https://github.com/deepseek-ai/deepseek-harness)。本仓库公开源码和 Issues，但暂不接收外部 Pull Request。

## 许可证

[核心：MIT](LICENSE) · [交易：PolyForm Noncommercial](plugins/trading/LICENSE) · [第三方依赖与许可证](THIRD_PARTY_NOTICES.md)
