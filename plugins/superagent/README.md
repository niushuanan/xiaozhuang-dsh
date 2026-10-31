# Superagent 插件

Superagent 集成在 Xiaozhuang DSH 的原工作台中。打开本机 3080，在侧栏选择 **Superagent**，查看来源、触发、评估、执行及设置。

它接收指定 GitHub 仓库及可选飞书来源的请求，按名单和策略决定是否创建工单，在独立会话与工作目录中执行。没有配置来源与账号时，面板显示待配置，不会接单。

## 安装与运行

本目录是原生产品插件；主仓构建自动发现 `package.json` 和 `cordis.patch.yml`，不需要另装 DSH、不创建单独 profile、不占用新端口。数据放在 `$DSH_HOME/state/superagent`，默认是 `~/.dsh/state/superagent`。模型复用原工作台配置。

运行随原有 `dsh web` 服务启停。插件内部重启只重建自身组件。Superagent 的主会话、执行器和协作助手使用专属子进程环境，机器人 CLI、Git 身份和禁用命令不会改写宿主 `process.env` 或普通会话环境。

在 **设置 → 来源 / 策略 / 执行 / 提示词** 配置目标仓库、专用机器人账号、允许发起工作的用户及任务准备命令。完整说明见 [SETUP.md](SETUP.md) 和 [部署文档](docs/006-deployment.md)。

## 开发与验证

在本目录运行 `pnpm bundle` 构建；`pnpm typecheck` 检查类型。共享环境、部署与运行流程的定向测试为 `tests/shared-host.spec.ts`、`tests/environment.spec.ts`、`tests/deployment.spec.ts` 和 `tests/runtime.spec.ts`。移走本目录即停止向原工作台提供 Superagent 能力。

## 来源与许可

本插件改编自 DeepSeek 的研究原型 [dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)，保留 [MIT 许可证](LICENSE)。本地适配包括原生目录加载、现有 SDK 兼容、共享宿主下的子进程环境隔离及内嵌部署说明。上游领域设计、策略、面板及执行流程见 `docs/000` 到 `docs/008`。
