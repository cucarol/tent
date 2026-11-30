# Tent / 帷幄

[English](README.md)

**Tent 是项目的上下文图谱：你想要什么，路上说了什么、给了什么，最后做出了什么。**

![Tent 的页面：项目的 goal 画成一棵树，最近一轮的改动标在上面](assets/readme/page.png)

你和 Agent 一句一句把项目聊成形。你说想要什么，一个个决定定下来，文件跟着变。文件里留下的是结果。其余的由 Tent 记成一张你读得懂的图谱：每个 goal 底下，是路上说过的、给过的，和它做成的样子。

Agent 边干活边写图谱，动手前先读用得上的那一片。你打开一个页面，就看到项目现在到了哪儿、每一轮做了什么。Tent 支持 Claude Code、Codex 和 DeepSeek Harness，代码、小说、视频都一样用，数据是你电脑上的 Markdown 文件。

## 快速开始

1. **安装插件**，Claude Code、Codex 或 DeepSeek Harness 都可以（见[安装](#安装)）。
2. **在项目里对 Agent 说：**

   ```text
   给这个项目装上 Tent。
   ```

   Agent 会把项目画出来：最顶上的 goal，也就是这个项目为什么存在；它底下的各个 goal；每个 goal 现在做成了什么、管着哪些文件；还有你的文档和历史里已经有的决定和材料。做到一半的项目也是这样接进来。

3. **说一句要看图谱：**

   ```text
   给我看看图谱。
   ```

   页面在浏览器里打开，工作往前走，图跟着变。

## 图谱

图谱是一棵树，Node 有三种。

- **Goal**：你想要的东西。goal 是整棵树的骨架：最顶上那个说明项目为什么存在，其余每个 Node 都挂在某个 goal 底下。
- **Prompt**：通往一个 goal 的路上说过的、给过的，比如一句要求、一个决定、一份参考、一批素材、一个计划。它对那个 goal 底下的一切都算数。
- **Output**：一个 goal 做成的样子，以现在为准：项目的一块和它管的文件、一个结果、一个发现、一个已知的问题。

每个 Node 是 `.tent/` 下自己文件夹里的一个 Markdown 文件，文件夹怎么套，树就怎么长。读、改、挪、删用任何编辑器都行，Agent 也用它自带的工具做这些。每一次改动都记在 `.tent/history.sqlite` 里，图谱以前任何时刻的样子都能再看到。`.tent/` 自带一个 `.gitignore`，你项目里的文件 Tent 一个都不改。

第一张图按项目的文件夹、文件名和 Git 历史里哪些文件总一起改来画，所以代码、文字、素材和数据是同一种画法。

想让图谱长成什么样，告诉 Agent，它会写进 `~/.tent/graph.md`。之后每个 Agent 在每个项目里都照着来。

## 页面

`tent view` 在浏览器里打开图谱。

- **整棵树一眼看全。** goal 是文字，output 是叶子，一个 goal 的 prompt 收成名字旁边的一个数，点开才展开。搜索能搜到每个 Node 的正文。
- **时间。** 底下的时间轴标出每个会话加了、改了、删了哪些 Node，颜色是那个会话的颜色。缩小时，挨得近的点合成一个；放大后，每个点显出做这件事的会话的脸。沿着时间轴往回走，树就画成那一刻的样子。
- **每一轮。** 选一个点，看到是哪个会话做的、什么时候、Agent 最后说了什么、碰了哪些 Node。点 `Explain this turn`，那个会话会带你走一遍：解释一段一段地播，说到的 Node 在树上亮起来。
- **批注。** 指着你说的东西，写下你想要的：Node 里的一段话、图上的一个点或一块、视频里的某一刻、文件里的几行，或者一起选中的几个 Node。每条批注发给一个会话，默认是最后改过那个 Node 的会话，原话当场送到；它改好 Node 或者活，再告诉你它做了什么。没送到的批注会写明原因，你可以改发给别的会话。
- **你自己的摆法。** 拖动一个 goal，换它的先后顺序，或者换它长在树的哪一侧；也可以在树旁边画和写。图谱怎么长，排版都保持整齐，这些摆法不改图谱。
- **存成文件。** 一个 HTML 文件装下页面和此刻的图谱，在浏览器里单独就能打开，留着看或者发给别人。

![在时间轴上选中一轮：树旁边是这一轮的卡片，它碰到的 Node 在树上亮着](assets/readme/turn.png)

## Agent 拿到什么

Tent 只在 Agent 一轮工作的开头和结尾说话，中间的事交给它自己。

- **会话开始时**，三行：图谱是什么，顶上的 goal 在哪儿，以及你说了想要什么、定了什么，要在这一轮结束前记下来。
- **动手之前**，Agent 可以运行 `tent load <文件>`。Tent 列出管这些文件的 Node，再列出它们上方的 goal 和各自的 prompt，Agent 就从「这活为了什么」和「关于它说过什么」开始。
- **一轮结束时**，Tent 记下这一轮做了什么，不出声；只有 Agent 写的 Tent 文件有问题时才说。Agent 记下你要什么、定了什么，也改掉被它的工作弄得不对的 Node。goal 变了，Agent 会告诉你。

Tent 给的是指路的信息：名字、类型、路径和开头一段。读、改、搜，Agent 用它本来就有的工具。

## 会话

每一轮都记着是哪个会话做的，用宿主自己给会话起的标题显示。页面右上角用一张张小脸列出在这个项目上干过活的会话：会话在运行时睁眼，不在运行时闭眼。时间轴上每个点用它那个会话的颜色，你能分清哪个会话做了什么。换会话就是去跟另一个会话说话。

批注和 `Explain this turn` 经 [cross-agent](https://github.com/cucarol/cucai/tree/main/cross-agent) 送到会话：它把内容送进会话的对话里，会话空闲时会被叫醒。没送到时，页面写明原因，比如那个会话已经不在了。

## 安装

需要 Node.js 22.19+ 和 Git。负责把批注和讲解送到会话的 cross-agent 需要 Node.js 24+。Tent 在 Git 仓库里工作，文件夹还不是仓库时会先运行 `git init`。

Tent 和 cross-agent 都在 [cucai](https://github.com/cucarol/cucai) 插件市场里。

**Claude Code：**

```sh
claude plugin marketplace add cucarol/cucai
claude plugin install tent@cucai
claude plugin install cross-agent@cucai
```

**Codex：**

```sh
codex plugin marketplace add cucarol/cucai
codex plugin add tent@cucai
codex plugin add cross-agent@cucai
```

**DeepSeek Harness：** Tent 按[在 DeepSeek Harness 里安装](docs/INSTALL.md#deepseek-harness)装，cross-agent 按[它的说明](https://github.com/cucarol/cucai/blob/main/cross-agent/README.md#install-in-deepseek-harness)装。

每个插件都自带两个 Skill（`init` 和 `graph`）、Start 和 Stop 两个 Hook，以及 CLI，不需要 npm install。Claude Code 装上插件 Hook 就启用；Codex 第一次会请你审查它们。不启用 Hook，所有命令照样能用。详见 [安装、更新、卸载、从源码构建](docs/INSTALL.md)。

也可以把下面这段发给你的 Agent：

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

每个 [Release](https://github.com/cucarol/tent/releases/latest) 都附有构建好的包。只要 CLI 的话，`npm install -g vibe-tent` 会提供 `tent` 命令。

### 从源码安装

```sh
git clone https://github.com/cucarol/tent.git
cd tent
npm ci --ignore-scripts
npm run plugin:build
```

然后在克隆目录里：Claude Code 运行 `claude plugin marketplace add "$PWD/release/claude-code"` 和 `claude plugin install tent@tent-local`；Codex 运行 `codex plugin marketplace add "$PWD/release/codex"` 和 `codex plugin add tent@tent-local`。

## 手动用 CLI

命令平时由 Agent 通过 Skill 运行，你自己会敲的大概只有 `tent view`。`tent` 是 npm 装的命令；用插件时，Agent 运行包里的 `cli.mjs`。

`tent --help` 列出全部命令；精确规则见 [docs/SPEC.md](docs/SPEC.md)。

## 开发

```sh
npm ci
npm run build
npm run test:fast
```

见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 安全

漏洞请按 [SECURITY.md](SECURITY.md) 的说明私下报告。不要开公开 issue。

## 许可证

[MIT](LICENSE)

## 友情链接

[Linux DO](https://linux.do)：连接开发者与技术爱好者的开放社区。
