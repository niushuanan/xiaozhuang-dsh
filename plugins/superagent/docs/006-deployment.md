# 006 Deployment

This distribution is a native plugin of Xiaozhuang DSH. It runs in the existing Web profile and uses that profile's server, models, sessions, and credentials. The local workbench is `http://127.0.0.1:3080/`; choose **Superagent** in its sidebar. Do not create a separate DSH installation, Home, profile, port, or tmux service.

## Runtime and data

`cordis.patch.yml` supplies the plugin and its managed agent presets. `stateDir` defaults to `$DSH_HOME/state/superagent`. It contains the SQLite database, worker command shims, Git configuration, and ticket directories. Plugin restarts use the existing loader and preserve ordinary conversations.

The scoped subprocess provider in `src/worker-environment.ts` applies the agent's PATH and Git configuration only to Superagent host operations and managed sessions, including their subagents. It never changes the parent process environment. The provider is a default-command guardrail, not OS account isolation: a worker still runs as the local user.

## Accounts and settings

Use an existing dedicated GitHub user with write access to the target repository. Wrap `gh` with a dedicated `GH_CONFIG_DIR` and sign in as that user. GitHub Apps cannot provide the notification inbox used by this prototype.

In **Settings → Sources**, enter the `owner/name` repository and the wrapper's absolute path. In **Policy**, allow the accounts that may request work. Keep inferred work in observe mode initially. In **Execution**, set the ticket directory and prepare command. Configure author identity and delivery requirements in **Prompts**. Optional Feishu setup uses a separate bot-only CLI configuration.

Without a repository, agent account, or allowed user, the overview identifies the missing setup and does not start work. After setup succeeds, resume processing and verify a request from an allowed account through its Ticket, execution session, and final delivery.

## Management API

Use `/orchestrator/api/` on the existing server, with `x-orchestrator-request: 1`. `GET state` returns setup, component health, load and pause state. `GET settings` returns the editable blocks and revisions. `PUT settings/<block>` accepts `{value, revision}`; account changes may restart the plugin. `POST executor/pause` accepts `{paused: true}` or `false`. `POST setup/check` rechecks externally fixed account setup. These are local panel operations with the same permissions as the panel.

## Build and service lifecycle

The repository's product build invokes `pnpm bundle` in this directory. For a local service restart, use the existing Xiaozhuang DSH launcher. Removing this directory removes the plugin from Web composition. Its state directory is separate from ordinary session history and can be deleted independently when uninstalling.

This bundled variant has no standalone service script or hourly recovery task. Service availability is owned by the existing DSH process.
