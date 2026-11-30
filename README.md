# Tent / 帷幄

[中文](README.zh-CN.md)

**A context graph for your project: what you want, what was said on the way, and what came of it.**

![The Tent page: a project's goals as a tree, with the latest turn marked on it](assets/readme/page.png)

You and your agents talk a project into shape. You say what you want, decisions are made, files change. The files keep the result. Tent keeps the rest as a graph you can read: every goal, with what was said and given on the way to it and what came of it underneath.

Agents write the graph as they work and read the part they need before they start. You open one page and see where the project stands and what each turn did. Tent works with Claude Code, Codex and DeepSeek Harness, on code, a novel or a video alike, and stays on your machine as plain Markdown.

## Quick start

1. **Install the plugin** for Claude Code, Codex or DeepSeek Harness ([Install](#install)).
2. **In your project, tell your agent:**

   ```text
   Set up Tent for this project.
   ```

   The agent maps the project: the top goal, which is why the project exists; the goals under it; what each has come to, with the files it covers; and the decisions and material your documents and history already hold. A project you are halfway through joins this way.

3. **Ask to see it:**

   ```text
   Show me the graph.
   ```

   The page opens in your browser and follows the work as it is done.

## The graph

The graph is a tree of Nodes of three types.

- **Goal**: something you want. Goals are the skeleton: the top one says why the project exists, and every other Node sits under a goal.
- **Prompt**: what was said or given on the way to a goal, such as an instruction, a decision, a reference, material to work from or a plan. It applies to everything under that goal.
- **Output**: what came of a goal, as it is now: a part of the project with the files it covers, a result, a finding, a known problem.

Each Node is a Markdown file in its own folder under `.tent/`, nested the way the tree is. Read, edit, move and delete them with any editor; your agent does the same with its own tools. Every change is recorded in `.tent/history.sqlite`, so any earlier state of the graph can be shown again. `.tent/` carries its own `.gitignore`, and Tent changes no file of your project.

The first map comes from the project's folders, file names and what changes together in Git history, so code, prose, footage and data are mapped the same way.

Tell your agent how you want the graph to look, and it writes that in `~/.tent/graph.md`. Every agent follows it, in every project.

## The page

`tent view` opens the graph in your browser.

- **The whole tree at once.** Goals are plain text, outputs are leaves, and the prompts of a goal fold into a count beside its name until you open it. Search covers the text of every Node.
- **Time.** The timeline along the bottom marks each Node a session added, changed or removed, in that session's colour. Zoomed out, nearby points gather into one. Zoomed in, each point shows the face of the session that made it. Move along the timeline and the tree is redrawn as it stood at that moment.
- **Turns.** Pick a point to see which session made it, when, what the agent last said and the Nodes it touched. `Explain this turn` asks that session to walk you through it; the explanation plays paragraph by paragraph while the Nodes it speaks of light up on the tree.
- **Comments.** Point at what you mean and write what you want: a passage of a Node, a spot or an area of an image, a moment in a video, a few lines of a file, or several Nodes selected together. Each comment goes to one session, by default the one that last changed that Node, and reaches it in your words at once; the agent corrects the Node or the work and tells you what it did. A comment that could not be delivered shows why, and you can send it to another session.
- **Your arrangement.** Drag a goal to change its order or the side of the tree it grows on, and draw or write around the tree. The layout keeps everything tidy as the graph grows, and none of this changes the graph.
- **Save as file.** One HTML file holds the page with the graph as it stands. It opens in a browser on its own, to keep or to send.

![A turn picked on the timeline: its card beside the tree, with the Nodes it touched lit](assets/readme/turn.png)

## What the agent gets

Tent speaks to the agent at the two ends of its work and stays out of the middle.

- **When a session starts**, three lines: what the graph is, where the top goal is, and to record what you want and what you settle before the turn ends.
- **Before a change**, the agent can run `tent load <files>`. Tent lists the Nodes that cover those files, then the goals above them with their prompts, so the agent starts from what the work is for and what was said about it.
- **At the end of a turn**, Tent records what the turn did and stays quiet, unless a Tent file the agent wrote has a problem. The agent records what you want and decide, and corrects a Node its work made untrue. When a goal changes, the agent tells you.

Tent hands out pointers: a name, a type, a path and the opening line. The agent reads, edits and searches the files with the tools it already has.

## Sessions

Every turn is kept with the session that made it, shown by the host's own title. The page lists the sessions that worked on the project as small faces at the top right. A face has its eyes open while its session is running and shut while it is not. Each point on the timeline takes its session's colour, so you can tell what one session did from what another did. You switch sessions by talking to another one.

Comments and `Explain this turn` reach a session through [cross-agent](https://github.com/cucarol/cucai/tree/main/cross-agent). It delivers into the session's conversation and wakes the session when it is idle. If a delivery fails, the page shows why, for example a session that no longer exists.

## Install

You need Node.js 22.19+ and Git. cross-agent, which carries comments and explanations to a session, needs Node.js 24+. Tent works inside a Git repository and runs `git init` in a folder that is not one yet.

Tent and cross-agent are both in the [cucai](https://github.com/cucarol/cucai) plugin marketplace.

**Claude Code:**

```sh
claude plugin marketplace add cucarol/cucai
claude plugin install tent@cucai
claude plugin install cross-agent@cucai
```

**Codex:**

```sh
codex plugin marketplace add cucarol/cucai
codex plugin add tent@cucai
codex plugin add cross-agent@cucai
```

**DeepSeek Harness:** follow [Install in DeepSeek Harness](docs/INSTALL.md#deepseek-harness) for Tent and [the cross-agent guide](https://github.com/cucarol/cucai/blob/main/cross-agent/README.md#install-in-deepseek-harness) for cross-agent.

Each plugin bundles two Skills (`init` and `graph`), the Start and Stop Hooks and the CLI. It needs no npm install. Claude Code turns the Hooks on with the plugin. Codex asks you to review them the first time. Every command works without them. Details: [installing, updating, removing, building from source](docs/INSTALL.md).

Or give your agent this:

```text
Install the Tent and cross-agent plugins from the cucarol/cucai marketplace.
In Claude Code run
claude plugin marketplace add cucarol/cucai
claude plugin install tent@cucai
claude plugin install cross-agent@cucai
In Codex run
codex plugin marketplace add cucarol/cucai
codex plugin add tent@cucai
codex plugin add cross-agent@cucai
Check that the Tent Skills init and graph appear and that the Hooks are enabled.
```

Prebuilt packages are attached to each [release](https://github.com/cucarol/tent/releases/latest). For the CLI alone, `npm install -g vibe-tent` gives you the `tent` command.

### From source

```sh
git clone https://github.com/cucarol/tent.git
cd tent
npm ci --ignore-scripts
npm run plugin:build
```

Then, from the clone, run `claude plugin marketplace add "$PWD/release/claude-code"` and `claude plugin install tent@tent-local` for Claude Code, or `codex plugin marketplace add "$PWD/release/codex"` and `codex plugin add tent@tent-local` for Codex.

## The CLI by hand

Agents run the commands through the Skills; the one you are likely to type yourself is `tent view`. `tent` is the npm command; with a plugin, the agent runs the bundled `cli.mjs`.

`tent --help` lists them all; the exact rules are in [docs/SPEC.md](docs/SPEC.md).

## Development

```sh
npm ci
npm run build
npm run test:fast
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes. Do not open a public issue.

## License

[MIT](LICENSE)

## Friends

[Linux DO](https://linux.do): an open community for developers and tech enthusiasts.
