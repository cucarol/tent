# Tent release notes

## 0.3.1

- When only highlighted Nodes are shown and the selection is cleared, the bar that stays at the top reads “Showing only these 11”, and its × shows the whole graph again.
- A session's face at the top right is removed from its right-click menu.
- A session's new look shows at once in the turn card, the Node panels and the comment box that are already open.
- Right-clicking a Node outlines it for the menu and leaves the tree as it is; the Node is selected when a menu entry runs.
- The text of an open Node, what an Agent said in a turn and a comment's words can be selected and copied again, so a passage can be quoted in a comment.
- A point's card opens above the point and follows it along the timeline, joined to it by a line; the tree moves aside so the card does not cover the Nodes it lights.
- The card's button names the session it asks to explain the turn, and its play button says it plays the explanation; the button that only selected the card's Nodes is gone, since opening the card already lights them.
- Zoomed in, the timeline shows the overview with its frame, so the stretch shown can be dragged, resized or widened to the whole history again.
- The timeline zooms in until the closest points stand apart, a gathered point from one session shows that session's face with a count, and points that cannot stand apart open a card listing them.
- Resting the pointer on the timeline marks the moment a click goes back to; the frame and the replay button say what they do, and Now at the present reads as a state rather than a button.
- An Agent can ask the user to look at Nodes with `tent show <node-id>...`: its face sits after their names on the tree and in their cards, resting on it outlines the whole set, and clicking it lights them. Showing again replaces the set; `tent show` alone clears it. The graph Skill tells Agents to use it when a turn leaves a decision or a result for the user.
- Outlines drawn from the timeline sit outside a Node's selection ring, so both show.
- A point on the timeline grows smoothly from a dot into its session's face as zooming in opens room around it; changes are drawn solid like additions, additions carry a small mark, and removals stay hollow.
- Every session's face is brighter, the same colour on the timeline, at the top right, on Nodes and in cards.
- Zoomed in, a faint cone joins the overview's frame to the ends of the timeline and the zoom shows under Now, so a narrower frame reads as a closer look.
- The first point and the Now marker show whole at the ends of the timeline.
- A point's card opens out of its point, and a face a session has just shown pops in.
- A comment to a DeepSeek Harness session reaches it while a second copy of the plugin takes over its inbox.

## 0.3.0

Tent is now a context graph the user reads: a tree of what the user wants, what was said and given on the way, and what came of it, with a page that shows it over time. Turns are kept with the host's own sessions, and comments go back to one session. A workspace made by an earlier version is set up again: delete its `.tent/` and run `tent init`.

### The graph

- The graph is a tree. A `goal` is something the user wants, and only a goal has children. A `prompt` is what was said or given on the way to a goal and applies to everything under it. An `output` is what came of the goal it sits under. The top level holds one goal: why the project exists.
- A Node is one Markdown file in its own directory, `<name>/<name>.md`. A directory inside another Node's directory is its child. Frontmatter holds `id`, `type` and `files`, and the first paragraph of the body is what Tent shows wherever it lists the Node.
- `files` names the files, directories, file-name prefixes and Markdown sections a Node is about, from the Workspace root, so a Node keeps its files when it moves.
- `tent node create` makes a Node. Agents edit, rename, move and delete Node files with the host's own tools. A Node refers to another with a link to its id, `[Sign-in](node-k2m9qa)`, which holds through renames and moves.
- Every change to a Node is one event in history with the bytes before and after. `tent node history <node-id>` pages a Node's versions, also after it was deleted.
- `.tent/` is an Open Knowledge Format 0.3 bundle and can be read without Tent.
- The graph Skill tells Agents what each type of Node is and how a Node is written. The user's own preferences for how the graph looks go in `~/.tent/graph.md`, which Agents read when it exists and which wins over the Skill.

### Sessions

- Each turn is recorded with its host, its session and the host's own title for that session. Roles, Role files and Cards are removed.
- Comments and requests to explain a turn go to one session, into its conversation, and wake it when it is idle. Tent keeps whether each was delivered and why one was not.
- Each plugin carries its own build of [cross-agent](https://github.com/cucarol/cucai/tree/main/cross-agent) for this, so nothing else needs installing.
- The `bot` Skill lets an Agent list the sessions on the machine and send one a message, with files.

### Hooks

- Start: when a session starts in a Workspace, Tent adds three lines to its context: what the graph is, where the top goal is, and to record what the user wants and settles before the turn ends.
- Stop records what the turn did and says nothing, unless a Tent file the Agent wrote has a problem.
- Linked worktrees share one graph. A turn is recorded in every checkout the session worked in: the one it started in, the one it is in, and worktrees whose HEAD moved while it ran.
- A turn is credited only with its own work. Commits it made or amended count, and so do the paths it resolved in a merge or a replayed commit; a fast-forward, a checkout or a merge Git made by itself does not.

### The page

- `tent view` serves a page that shows the tree and follows the work as it is done. Its address stays the same from one run to the next.
- The sessions that worked on the Workspace are small faces at the top right, with their eyes open while the session is running. A face's × removes it from the list until that session makes a newer turn.
- The timeline marks each Node a session added, changed or removed, in the session's colour. Nearby points gather when zoomed out. Zoomed in, a point shows its session's face. Moving along the timeline redraws the tree as it stood at that moment.
- A point's card shows the session, when, what the Agent last said and the Nodes it touched. `Explain this turn` asks that session, and the explanation plays across the tree with the Nodes it links marked.
- A comment can be on a Node, a passage of it, several Nodes selected together, or a file a Node shows and a place in it: a point or an area of an image, a time in a video or audio file, lines of a text file. Comments are submitted together. Each goes to one session, by default the one that last changed the Node, and shows as sending, delivered or not delivered with the reason. A comment that was not delivered can be sent again, to the same session or another.
- Dragging on the canvas selects. Dragging a goal changes its order among its siblings or the side of the top goal it grows on. The user can draw, write and place pictures around the tree.
- The page has search, a Help that lists shortcuts and gestures, English and Simplified Chinese, and a layout for a narrow side panel.
- `tent view --output <new-file>` and the page's `Save as file` button write the page with the graph as it stands into one HTML file that opens in a browser on its own.

### Mapping a project

- `tent init` creates an empty `.tent/`, after `git init` when the folder is not in a repository.
- `tent scan --draft <file>` reads file names and Git history and drafts the project's parts, each an `output` with the files it covers. The Agent writes the top goal, the goals the parts serve and the prompts the project's documents give, and `tent node create --draft <file>` saves what is written.
- In a mapped Workspace, `tent scan` reports files no Node covers and outputs that have grown too large.

### Plugin

- Plugins for Claude Code, Codex and DeepSeek Harness, installed from the `cucai` marketplace as `tent@cucai` for Claude Code and Codex.
- Three Skills: `init`, `graph` and `bot`, shown by the host as `tent:init`, `tent:graph` and `tent:bot`.
- Each plugin registers the Start and Stop hooks.

## 0.2.1

Tent now works at the two ends of an agent's turn. Before a change, `tent load` lists the Nodes for the files it will touch; at the end of the turn, Stop lists the Nodes covering what changed and asks the agent to correct each one against its own source. Agents read and edit Node, Role and Card files with their own tools, and any project can be mapped, not only code.

### Nodes

- A Node's `type` says what it is corrected against: a `goal` against what the user wants now, a `prompt` against the decisions and requirements given, an `output` against what the workspace holds.
- Agents edit Node Markdown with their own file tools; the next Tent command or Stop records the edit.
- `tent node create` makes a Node; `rename`, `move`, `archive` and `delete` change the tree; `tent node history <id>` lists saved versions and `--version` prints one.
- A Node covers files through its `resource` and `sources`: a file, a directory, a file-name prefix such as `src/api/*`, or a Markdown section. For each changed file the most specific declaration wins.
- Body links ending in `/` accept existing local directories.

### Before and after a change

- `tent load <path>...` lists the Nodes covering those paths, then the prompts under them and under every goal above them, nearest first.
- Stop lists the Nodes covering the files changed this turn, each with its type and file path. Files that no Node covers get one reminder, changed goals are named so the user hears about them, and Node format problems and broken references are reported once until they are fixed. Node text is never copied into the reminder.
- Stop is the only hook.

### Mapping a project

- `tent workspace scan --draft <file>` writes a map draft and a JSON Lines report beside it. Parts follow directories, then imports, file-name stems, shared prefixes and history. Prose, data and asset projects map as well as code, and `package.json` entry points and plugin manifests mark product boundaries.
- `tent node create --draft <file>` saves the entries whose bodies are written and leaves the rest in the draft, so a map is built and saved part by part.
- With Nodes in place, `tent workspace scan` checks the map: uncovered files, oversized parts, import cycles and parts that always change together. Parts are the goals that cover files. A body line `allow:<rule>` keeps an intended exception.
- `tent new` runs `git init` when the folder is not in a repository; Tent needs Git.

### Cards and Roles

- A Card's sources are live addresses. `tent card take` prints the task and where each source is now, following a Node that was renamed or moved and marking one that was deleted.
- Every Card names its target Role, and pending Cards queue by publication time.
- Roles are plain Markdown files, read and edited with the host's tools. `role create` and `role delete` make and remove them.
- In Codex, `wake.mjs` binds a chat to a Role so that new Cards and returned results reach it. In Claude Code, an idle Role waits with `tent card watch` in the background.

### Storage

- History lives in `.tent/.git/history.sqlite`. An interrupted save recovers as the complete old or new state on the next Tent command.

### Plugin

- Four Skills, one for each moment: `tent-init`, `tent-load`, `tent-save` and `tent-role`.

## 0.2.0

Tent can now join a project already under way. It drafts a module map from the code, asks at the end of each turn that changed mapped code whether a Node should change, and lets you lay related Nodes out together on the map to see how they relate. One build ships packages for both Codex and Claude Code.

### Joining an existing project

- `tent workspace scan` reports module-planning facts from the checkout: coverage, directory imports and cycles, generated directories, filename groups and guidance files. It writes nothing.
- `tent workspace scan --draft <file>` writes an editable module map in the `node write-many` format for an empty Tent. Each module is a goal that holds its directory or prefix as a `track: structure` source. Real directory layers become parent and child modules, and leaf modules aim at ten code files or fewer.
- `tent workspace check-modules` checks a module map against local imports and the latest 300 first-parent commits, and suggests one fix per issue.
- Imports are read from TypeScript, JavaScript, Python, Go, Rust, Java, C#, C, C++ and PHP. Each import is classed as `module-load`, `deferred`, `type-only` or `compile-time`; only load-time imports decide how modules are grouped.
- The tent-init Skill maps modules from these facts and records a rule only where a project file or test states it, as wide as that source.

### Materials

- A Node can track a directory, or a prefix such as `src/core/*`. Ignored files stay out.
- A module's `track: structure` source records which local dependencies its code has. `tent node check` lists the dependencies added or deleted since.
- Saving a goal or prompt whose local file Git does not track warns and suggests `output`, because Tent keeps no old bytes to compare.
- `tent workspace drift` shows each behind Node's materials with their recorded and current versions.
- Material paths resolve from the workspace root whatever the current directory.

### Ahead and behind

- An output records one moment. Changes to its materials or its goals no longer make it behind; only `stale_after` does. A full read lists what changed since in `changedSince`, and confirming the output clears it.
- A goal that covers a directory or prefix keeps its own basis. Confirming it clears ahead without an output; changing it makes it ahead again.
- `tent workspace brief` always lists every pending Card and returned result for the Role in scope. It no longer lists written files that no output records.

### Hooks

- Stop runs synchronously. When the turn wrote files that a module covers, it names those modules and asks whether one of them now says something wrong, or whether the turn produced a rule worth keeping. A turn that wrote nothing mapped gets no review.
- Edits made in a linked worktree count against the main checkout's modules, and Node edits there write to the main checkout's `.tent/`.
- SessionStart collects Node edits made with the Agent's own file tools and points to `tent workspace brief`.

### Cards

- A Card can name `returnTo`. The receiver ends it with `tent card return --result <text>`, and taking the returned Card collects the result. States are `pending`, `consumed`, `returned` and `closed`.
- `tent card watch` also wakes when a Card addressed back to the Role is returned.
- Each Role has an ordered queue of pending Cards. `tent card move` reorders a Card or sends it to another Role. A public area holds untargeted Cards; `tent card watch --include-open` shows them.
- Card progress (`has-output`, `needs-review`, `received-no-output`) is removed. Cards show delivery state only; goals keep their own ahead findings.
- `tent role delete` removes a Role and refuses while Cards still wait on it.

### Web UI

- The map is one canvas. Cards you move keep their place, and the layout, regions and drawings are saved in `.tent/canvas.json`.
- Hold one card over another and let go to form a region. Inside a region the map draws only relations Tent records: parent and child, citations, shared materials, code imports and results returned through Cards.
- A region reacts to the pairs of cards in it: Verify, Constrain, Contrast, Overlap, Co-govern, Sequence and Loop. Each reaction states facts; judging them is left to an Agent.
- A region can look one layer out and bring in the cards linked to it.
- Roles sit in the top bar as a stack that opens into a list. Drop cards or a region on a Role to start a Card for it, and drag waiting Cards to set the order it takes them in. Roles can be deleted from the page.
- The pen draws shapes, lines, freehand strokes and text, with undo and redo.
- The map exports as a PNG picture.
- A Node page shows the tests that import its code and the Nodes most often changed in the same commits.
- A file Node shows its file type, and a card can preview its file beneath it.

### Plugin

- One build produces Codex and Claude Code packages from the same CLI, Skills and specification.
- Agents read and edit Node Markdown with their own file tools. Tent records the edits at the next Tent command.
- The CLI shows times in the local time zone.

### Speed

- Reads reuse cached file observations that are checked against file state, and each command reads the workspace once.
- The map's first screen loads the graph and fetches details when opened.
- Stop finds covering modules from a persistent index that it updates only for changed files.
- `tent workspace brief` and the map skip Cards that are done, so finished Cards no longer slow them down.
- On a 2,000-Node workspace, a warm `tent workspace brief` is about six times faster than in 0.1.2, and the map's first screen about seven times faster.

## 0.1.2

Tent is a project's context graph. This release makes it show what is ahead, goals nothing implements yet, and what is behind, facts whose material changed.

### Node types and tags

- A Node's `type` is exactly `goal`, `prompt` or `output`. Form and topic belong in `tags`. Any other type value, including the former `goal|prompt|output-<label>` form, makes the document an invalid Node.
- Tent suggests ten tag presets, such as `decision` and `evidence`. `tent node tags` lists the tags in use with their counts.
- `tent node type` and `tent node tags set|add|remove` change a Node's type and tags under an ETag.
- `tent node list --type <type> --tag <tag>` selects matching Nodes from a whole subtree.

### Ahead and behind

- Saving a Node records the versions of its `resource` and `sources` in `.tent/.git`. The Markdown carries no hash fields.
- `tent node check`, `tent workspace drift` and `tent workspace brief` report two findings. Ahead: a goal has no undeprecated output under it, or changed since its outputs were reviewed. A Node whose material changed, or whose `stale_after` time has passed, is behind.
- Behind propagates down the goal chain. Changing a goal's body or material makes every output under it behind, including through nested goals. Confirming the goal does not confirm its outputs.
- Every current output under a goal counts as implementing it, whatever its tags.
- `tent node confirm` records a review and refreshes the Node's versions. `tent node write --confirm` saves and confirms together. Rewriting an output's whole body also refreshes its dependencies.
- A Markdown material can track one section, as in `docs/design.md#State`.
- A tracked file missing from the workspace checkout is read from another checkout of the same repository, unless the main checkout also lacks it and its history deleted that path.
- `tent workspace brief` fits in 4 KiB. It also lists Card inputs and recently written files that no output records.

### Writing Nodes

- `tent node append` adds text without a prior read or ETag.
- `tent node get-section` and `tent node write-section` replace one Markdown section; edits to other sections do not conflict.
- Writes record OKF `generated` and confirmations record `verified`, each with an actor. `--by` names the actor.
- File paths in `--resource`, `--sources-json`, `tent card create --source` and `tent node link-output --resource` resolve from the workspace root.
- Node names follow Windows file-name rules on every platform.
- `tent node get` adds a bounded `context` of related Nodes and Cards.
- `tent workspace check` also reports missing Markdown sections and Node files that disagree with Tent Git.
- CLI writes wait briefly for a busy lock instead of failing at once.

### Cards

- Card progress comes from outputs whose `sources` name the Card; `tent node link-output --card <id>` records that link.
- A pending Card shows `pending`. A received Card shows `has-output` when every remaining goal has a current responding output. Otherwise it shows `needs-review` if an unfinished goal has a responding output awaiting review, such as a behind one, and `received-no-output` if not. A Card without goal sources, or whose goals are all deprecated, has no progress.
- `tent card deprecate` cancels a Card and keeps its input and reception. The interrupted state, `interrupt` and `continue` are removed.
- `tent card watch --role <role-id>` waits for pending Cards addressed to that Role.
- `tent card show` and `tent card take` list each source with its name, id and pinned version.
- When a source Node of a received Card changes, the brief asks the receiver to reread it.

### Web UI

- The page opens on Now: Role work from Card progress, outputs since your last visit, and current ahead and behind findings.
- The map marks ahead and behind Nodes and Cards awaiting review. Nodes can be confirmed from the page.
- Unsent Card drafts stay in the browser until you send them.
- The built-in Excalidraw annotations are removed. Save a sketch with Excalidraw as a workspace file and reference it from a Node.

### Skills and Hooks

- The four Skills are short checklists: when to act, which command to run and which field to read. All Agent-facing text stays under 12 KB.
- SessionStart states the workspace, the CLI, the build identity and a `tent workspace brief` hint.
- Stop states at most three findings: written files that no output records, changed materials that make a Node behind, and possible new decisions.

### Development

- The OKF specification is pinned in `docs/upstream/`. `npm run okf:upstream` reports upstream drift.
