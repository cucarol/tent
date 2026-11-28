# Install Tent

Tent runs as a plugin inside your agent: Claude Code, Codex or DeepSeek Harness. It needs Node.js 22.19 or later and Git.

Comments and `Explain this turn` reach a session through the cross-agent plugin, which needs Node.js 24 or later. Install it next to Tent. Without it, the page shows that it cannot send.

## Install

### Claude Code

Claude Code 2.1.163 or later is required for Stop feedback.

```sh
claude plugin marketplace add cucarol/cucai
claude plugin install tent@cucai
claude plugin install cross-agent@cucai
```

Trust the project folder when Claude Code asks. Tent's two Hooks register with it; `/hooks` lists them.

### Codex

```sh
codex plugin marketplace add cucarol/cucai
codex plugin add tent@cucai
codex plugin add cross-agent@cucai
```

In a session in your project, run `/hooks` and trust Tent's SessionStart and Stop. Then start a new session.

### DeepSeek Harness

```sh
dsh plugin --profile web add "git+https://github.com/cucarol/tent.git#plugin-dist&path:/dsh/plugins/tent"
```

Restart the web profile. `dsh --profile web --dump-config` lists `dsh-tent` once it is loaded. For cross-agent, follow [Install in DeepSeek Harness](https://github.com/cucarol/cucai/blob/main/cross-agent/README.md#install-in-deepseek-harness).

## Update

| Host | Command | Then |
| --- | --- | --- |
| Claude Code | `claude plugin marketplace update cucai`<br>`claude plugin update tent@cucai` | restart the session |
| Codex | `codex plugin marketplace upgrade cucai`<br>`codex plugin add tent@cucai` | start a new session |
| DeepSeek Harness | `dsh plugin --profile web update dsh-tent` | restart the web profile |

An update leaves every project's `.tent/` as it is.

## Remove

| Host | Command |
| --- | --- |
| Claude Code | `claude plugin uninstall tent@cucai` |
| Codex | `codex plugin remove tent@cucai` |
| DeepSeek Harness | `dsh plugin --profile web remove dsh-tent` |

Removing the plugin leaves your projects' graphs in place. To remove a project's graph, delete its `.tent/` folder.

## The `tent` command in your own terminal

The plugin carries its own copy of the command for the agent. To run `tent view` or `tent check` yourself, install the command on its own:

```sh
npm install -g vibe-tent
```

## Build from source

```sh
npm ci --ignore-scripts
npm run plugin:build
```

This writes one plugin for each host under `release/`: `release/claude-code/`, `release/codex/` and `release/dsh/`. Install from that folder, with `<dist>` as its absolute path:

| Host | Command |
| --- | --- |
| Claude Code | `claude plugin marketplace add "<dist>/claude-code"`<br>`claude plugin install tent@tent-local` |
| Codex | `codex plugin marketplace add "<dist>/codex"`<br>`codex plugin add tent@tent-local` |
| DeepSeek Harness | `dsh plugin --profile web add "<dist>/dsh/plugins/tent"` |

DeepSeek Harness links to the folder, so keep it after installing. To move Claude Code or Codex to a newer build, remove `tent@tent-local` and the `tent-local` marketplace, then install from the new folder.
