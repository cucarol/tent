# Tent Specification

This is Tent's public contract: what Tent does, as seen through its files, CLI, hooks and page. The rules live in `src/core/`; the CLI and the plugin packages stay thin. A workspace made by an earlier version is not read: delete its `.tent/` and set Tent up again.

## 1. Purpose and workspace

Tent turns the work a user and their agents do on a project into a context graph the user can read. The graph is a tree of Markdown Nodes that follows the structure every project has: goals, the results the project is for; prompts, the inputs its work is given; and outputs, what that work has produced. Each turn is kept with the session that made it, so the user can tell who did what. Work, answers, code edits, review and Git stay in the host conversation and the user's tools. Tent has no managed Agent, session registry or task scheduler.

Tent does three things with the graph: it points Agents to the part of it they need, it records how it changes, and it shows it to the user (§8). Agents and the user edit, move and delete its files with their own tools.

A workspace is a directory inside a Git repository that contains `.tent/`. Git is required. Discovery walks up from the current directory and stops at a Git checkout boundary. From a linked worktree it follows the `.git` pointer to the main checkout's `.tent/`, so every worktree shares one graph. The files a Node names are read in the checkout the command or the session is in, so a linked worktree is checked against its own files. A file that checkout lacks counts as missing only when no other checkout of the repository has it. Submodules, nested clones and bare repositories do not inherit a parent workspace. `--workspace` overrides discovery.

`tent init [<path>]`, in the current folder when no path is given, first runs `git init` in that directory if it is not already inside a Git repository, then creates an empty `.tent/` with its own history. It prints `Initialized a Git repository in <root>` before `Created Tent` when it had to initialize one, and fails with `Tent needs Git; install Git, then run tent init <root>` when Git cannot be found. It never replaces an existing `.tent/`, edits project files or creates Nodes. It writes two files that keep the graph out of the project's Git and inside the host's search: `.tent/.gitignore` containing `*` and entries for the history database and its sidecar files, and `.tent/.ignore`, which un-ignores everything under `.tent/` except the history database and its sidecar files for search tools that read ignore files. Deleting `.tent/` leaves the project working: builds, tests and project documents never depend on it.

## 2. The graph

`.tent/` is an Open Knowledge Format v0.3 bundle: every Markdown file in it opens with frontmatter that has a `type`, and all of it can be read without Tent.

The graph is written for the user to read. The graph Skill tells Agents what each type of Node is and how a Node is written. A user who wants the graph to look another way writes it in `~/.tent/graph.md`; Agents read that file when it exists, and it wins over the Skill.

### Nodes

A Node is a directory holding one Markdown file, `<name>/<name>.md`. A Node whose directory is inside another Node's directory is that Node's child. The directory's name is the Node's name; it must be a valid file name on Windows, macOS and Linux. `tent node create` names the file after the directory; when a later rename leaves the two different, the directory's name counts. `id` is `node-` and six characters, given when the Node is created and never changed. Everything refers to a Node by its id, so the reference holds whatever the Node's name and place become. Files that are not Markdown may sit in a Node's directory beside its file, such as a PDF or an image the user gave; the body links to them by file name, and they move with the Node. Tent does not read them or keep their versions.

`type` is exactly `goal`, `prompt` or `output`:

- A `goal` is a result the user wants the project to reach and keep; it still holds when the work for it is done. Goals are the skeleton of the graph: the top level of `.tent/` holds one goal, the purpose of the project, and every other Node is under it. Only a goal has children.
- A `prompt` is an input to the work on a goal: an instruction, a decision, a rule, a reference, source material or a plan. It sits under the goal it is for and applies to all work under that goal.
- An `output` is what the work on the goal it sits under has produced, as it is now: a part of the workspace, a result, a finding or a known problem.

The three types cover a project completely: anything recorded about it is a result to reach, an input to the work or something the work produced.

Each type has one source, and a Node is corrected against it: a goal against what the user wants now, a prompt against what was actually supplied, an output against the workspace. A goal with no output anywhere under it has produced nothing yet; nothing else in Tent marks progress.

A Node's frontmatter holds `id`, `type` and, when the Node is about files, `files` (§3). The body opens with a paragraph that says what the Node holds; wherever Tent lists the Node it shows that opening, its line breaks turned to spaces and cut at 200 characters. Any other frontmatter field is left alone and changes nothing. A Node that is no longer wanted is deleted; its versions stay in history.

Tent stores no order: wherever it lists the Nodes under a goal, prompts come first, then goals, then outputs, each in the order they were created.

A Node refers to another with a Markdown link whose target is the id, as `[Sign-in](node-k2m9qa)`. Tent never rewrites a link, and an id written outside a link is plain text.

### Files

`tent node create <name> --type <type> --parent <node-id>` makes a Node, and is the only way to make one: it gives the id and writes the file with its `--body` and each `--file`. It never replaces a file that is already there. `--id` fixes the id, so a retry cannot make a duplicate. Without `--parent` it makes the top goal, and fails when there is one. This file is the only graph file Tent ever writes.

Everything after creation is done to the files with the host's own tools: editing the body and frontmatter, renaming a Node by renaming its directory, moving it by moving its directory, deleting it by deleting its directory. Tent has no command for these and nothing to keep in step when they happen: links hold ids, and the files a Node is about are named from the Workspace root (§3).

A Markdown file under `.tent/` that is not a valid Node — no id, an id another Node already has, an unknown type, a second Markdown file in one Node's directory, a Node under a prompt or an output, a second Node at the top level — is left untouched and reported by Stop (§5) and `tent check` (§9). It supplies no coverage until it is fixed.

### History

Every Tent command that reads the graph, and the Stop hook, first records what changed since Tent last looked: each Node that was created, edited, moved, renamed or deleted becomes one event in `.tent/history.sqlite`, with the exact bytes before and after. A document with the same id at a new path is a move. An event has an id, a time and the ids it touched; history does not know which session made a change. Edits between two looks are one event, so an intermediate state is not kept. The Start hook does not read the graph and records nothing. The project's own Git is never written.

`node history <node-id>` pages a Node's versions across moves and renames. `node history <node-id> --version <v>` prints that version's complete bytes, including after the Node was deleted.

Recording an event is one database transaction: it reads the latest versions and appends the new ones together, so two sessions recording at once leave one line of history, and an interrupted one leaves nothing. No write needs several graph files to change together, so Tent keeps no lock over the graph, no journal and no recovery step. Damaged history fails explicitly. Caches under `.tent/temp/` only make reads faster: deleting them changes no result.

## 3. What a Node covers

`files` lists the files, directories, file-name prefixes and Markdown sections a Node is about. Paths start at the Workspace root, in the document and at the CLI alike, with `/` as the separator: `src/auth/`, not `../../src/auth/`. A Node therefore keeps its files when it moves. A trailing `/` marks a directory. `path.md#Heading` names one Markdown section, from that heading to the next heading of the same or a higher level; an `.mdx` file has sections the same way.

A Node covers the files its `files` match. For each file the most specific entry wins: an exact file or a section that actually changed first, then the nearest directory or prefix; equally specific matches all remain. Directory members come from the project's Git, so ignored files are never covered. Coverage does not depend on `type`, though in a mapped project the covering Nodes are the outputs (§6). Files inside `.tent/` cannot be covered.

## 4. Reading the graph

Tent hands out pointers, never copied bodies: a name, a type, an absolute path and the opening of the body. Agents read the files themselves. There are three ways in.

**From a file.** `tent load <path>...` lists the Nodes covering those files, then the goals they are under, nearest first, each followed by the prompts directly under it. A covering Node that is a goal is the first of them.

```text
These Tent Nodes cover <path>[, <path>…]:
- <name> (<type>): <absolute path> — <opening>

Above them, nearest first:
- <name> (<type>): <absolute path> — <opening>
```

With no covering Node it prints `No Tent Node covers <path>[, <path>…].` and then the top goal and its prompts under the same `Above` heading. A path outside the Workspace fails with `<path> is outside the Workspace at <root>.`

**From a Node.** `tent load <node-id>` lists that Node, what is directly under it, and what is above it in the same order as for a file.

```text
<name> (<type>): <absolute path> — <opening>

Under it:
- <name> (<type>): <absolute path> — <opening>

Above it, nearest first:
- <name> (<type>): <absolute path> — <opening>
```

**From a word.** Node files are plain Markdown under `.tent/`; the host's own search finds names, ids and text in them when it is given `.tent/` as its path. A search from the Workspace root skips `.tent/`, as it skips every directory whose name starts with a dot.

A Node with an empty body drops ` — <opening>`. A block with nothing in it is left out. A Node reached twice is listed once. Invalid Nodes are left out. The same state produces identical bytes.

## 5. Hooks

Tent speaks at the two ends of a session's work. Both plugins register the same two events; the host shell translates each event's input and output envelope, and Core decides what is said.

### Start

When a session starts in a Workspace, and again after the host compacts or resumes it, Tent adds this to the session's context without starting a turn:

```text
This project keeps its context in Tent, a graph of Markdown Nodes under <root>/.tent/: a goal is a result the user wants the project to reach and keep, a prompt is an input to the work on a goal, an output is what that work has produced.
Top goal: <name>: <absolute path>
When the user says what they want or settles a decision, write it into the graph before the turn ends.
```

For the session's first Start in a Workspace, Tent also keeps when it began and in which checkout.

Start reads only the top level of `.tent/`. With no Node yet, the second line is `No Nodes yet.` Outside a Workspace it adds nothing.

### Stop

At the end of a turn Tent records what the turn did and speaks only when a Tent file has a problem. Otherwise it says nothing, so the turn ends where the Agent ended it.

1. **Find what changed.** In each checkout the session worked in, compare it with its snapshot from the previous Stop, or, in a checkout where no turn has ended yet, with the snapshot its first session took when it started: paths the turn changed in commits, together with uncommitted paths, by content. HEAD's log says how HEAD moved in between, and what a turn only brought in does not count: a fast-forward, a checkout, a merge Git made by itself, or a rebase, cherry-pick or pull of commits Git could apply by itself. A commit made or amended here counts, as do the paths a reset or a rebase takes back and, in a merge or a replayed commit, every conflicted path and every path that differs from Git's own result. What Git's records cannot tell from the turn's own work counts too: files left uncommitted by a merge, cherry-pick or stash, and the files of a squash merge once committed. Where the log is missing or does not lead from the old HEAD to the new one, every path changed between the two counts. Files inside `.tent/` never count as project changes.

   The checkouts a session worked in are the one it started in, the one it is in at this Stop, and each other worktree of their repositories that no session has started in and whose HEAD has moved since this session began. Each checkout has its own snapshot and only its own changes count in it, so nothing is recorded twice. A checkout that has no snapshot, reached after the session started elsewhere, counts what HEAD did there since the session began and the uncommitted files written since. Work in a checkout the host never names and HEAD does not move in, such as uncommitted edits in another project made from outside it, is not seen.
2. **Record the graph.** Changes to Nodes since Tent last looked go into history (§2). A document's problems are reported once, and again only after it changes.
3. **Record the turn.** When files or the graph changed, each such checkout keeps the turn in the history of its Workspace: its time, the checkout, the session (§7) with the host's title for it at that moment, each changed path with the Nodes that cover it (§3), the graph events no turn has taken yet, and the last thing the Agent said to the user when the host hands that to the hook. An event belongs to one turn, and a change to the session whose Stop first sees it. A Stop the host marks as following a previous Stop adds to the same turn and keeps that turn's last message when it has one, so what the Agent told the user is not replaced by what it said after Tent spoke. A turn that changed nothing leaves no record.
4. **Emit the notice** when a document has a problem:

```text
These Tent files have problems:
- <absolute path>: <problem>
```

On a repository of 7,570 files, Stop adds at most 600 ms when few files changed and two seconds when all did, and Start adds at most 100 ms. Each figure is the median of eleven adjacent alternating pairs of a hook run and a bare `node` start, measured on each host.

## 6. Mapping a project

`tent scan --draft <file>` reads an existing project and writes a draft of its parts, with the evidence beside it in a file ending `.report.json`. A part is a group of files that are worked on together; each becomes an `output` whose `files` cover them. Parts follow the project's directories. The project first splits along its top-level directories. After that the largest part holding more than twenty files an Agent would read splits along its subdirectories that hold five such files or more, then along file-name prefixes that three or more files share, and what is left stays with the directory; tests, generated and vendored files, lockfiles and binary assets do not count toward that size. Prose with no such prefixes splits along files that change together in history. Splitting goes on, largest part first, until every part holds twenty such files or fewer or no further split keeps the map within two hundred parts; a split that would pass two hundred is skipped and its part stays whole. A part with no evidence to split it stays whole and is named in the receipt. History is the commits that change fifty files or fewer; a commit with no parent in the visible history is a snapshot of the project and counts as no change. The scan reads file names and Git history only: it runs no model and no project code, and parses no source.

The Agent then writes what the scan cannot know: the top goal, from the project's own documents; the goals the parts serve, each part placed under the goal whose work produced it; and the prompts those documents and the history give. `tent node create --draft <file>` saves every entry whose body has been written and leaves the rest in the draft, so an interrupted mapping continues where it stopped; saving the last entry deletes the draft and its report.

In a Workspace that already has Nodes, `tent scan` creates no draft. It reports tracked files no Node covers, and outputs holding more than twenty such files whose split would keep the map within two hundred outputs, together with how they could split; an output keeps an intended size with a line `allow:part.oversized` in its body. Clean output is silent with exit 0; findings exit 1. `--json` has every fact.

## 7. Sessions

A session is one conversation in a host: a Claude Code session, a Codex thread or a DeepSeek Harness session. Tent knows a session by its host and its id, and shows it by the host's own title for it. Switching sessions is the user's own act; Tent has no names of its own for sessions and nothing an Agent does to get one.

Tent reaches sessions through cross-agent, a separate project that lists the sessions on the computer and sends a message into one of them, waking it when it is idle. Each plugin carries its own build of cross-agent, as `cross-agent.mjs` beside the CLI, and runs that one. The `bot` Skill gives Agents the same two commands, so one session can message another.

The Stop hook asks cross-agent for the title of the session it runs in and keeps it with the turn; a session cross-agent cannot name is kept without a title.

The sessions of a Workspace are the sessions that made a turn in it, newest turn first. A session that works in several checkouts or Workspaces makes a turn in each (§5), wherever it started. While the page is open it lists the sessions working in the Workspace root or below it through cross-agent every five seconds. A session listed there takes its name from the list; one that is not keeps the title kept with its last turn that has one. A session is running when it is in a turn, or when it is a Claude Code session whose process runs.

The user can remove a session from the list. It is kept out, with the time it was removed, in `.tent/sessions.json`, and comes back when it makes a turn after that time.

Every delivery goes to one session: a comment or a request to explain a turn (§8). Tent hands it to cross-agent as from `Tent`, with no reply line, and keeps whether it was delivered. One cross-agent could not deliver keeps why: no such session, Claude Code not installed or not signed in, no DeepSeek Harness running, the session cannot receive messages now, Tent stopped before sending, no session to send it to, or another reason in cross-agent's own words. The page names the reason in its own words and shows cross-agent's text only for another reason, when the pointer rests on it. A delivery that failed is never passed on by itself; the user can send it again, to the same session or another.

## 8. The page

`tent view` serves a page that shows the graph to the user, prints its address and opens it in the browser; `--no-open` only prints it. The server listens on the loopback interface, and every address carries a token. The port and the token are chosen the first time and kept for the Workspace, so the page's address stays the same from one run to the next and can be bookmarked; when the port is taken, another is used and printed. It runs until it is interrupted.

`tent view --output <new-file>` writes the page with the graph as it stands into one HTML file that opens in a browser on its own; the page's `Save as file` button saves the same file from the browser. The file shows what the page shows at that moment: the Nodes with their text, the turns and the sessions. Writing a comment, asking for an explanation and opening a file are done on the served page.

The page shows one thing, the tree of §2, at one moment. The moment is now unless the user moves it: every event in history is a moment the page can show, rebuilt from the versions recorded up to it. While the page is open the server watches `.tent/`, records each change as it happens and sends it to the page, so the tree follows the work as it is done.

While the page is open, a Node whose files have just changed shows it for a few seconds. Who changed them appears when the turn ends, with the turn.

The page is given what an Agent is given: each Node's id, type, name, parent, opening and files. It marks a goal that has no output anywhere under it. A body, an earlier version or a file kept beside a Node is fetched when the user opens it, and the page can search the text of every Node. A file is shown by the browser's own viewer when the browser has one; otherwise the page offers to open it with the system's program for it. Tent converts nothing.

The page lists the sessions of the Workspace (§7), each with whether it is running and its latest turn. At the top right each session is a small face in its colour, with its eyes open while it runs and shut while it does not; nothing else about the face follows its state. Resting the pointer on a face shows the session's title, its host and whether it is running, and the face's menu removes the session from the list. The page does not change the graph.

The user changes the graph by leaving a comment and writing what they want. A comment is on a Node as a whole, on several Nodes selected together, on a passage of a Node's text, or on a file the Node shows: one kept beside it or one it names in `files`. When the page shows the file itself, the comment can mark a place in it. A comment is the one thing Tent puts in front of an Agent unasked, in full, and each is written like this:

```text
On <name> (<type>): <absolute path>
> <the selected passage, each line after ">">
<the user's words>
```

A comment on several Nodes the user selected together lists them:

```text
On these Nodes:
- <name> (<type>): <absolute path>
- <name> (<type>): <absolute path>
<the user's words>
```

When the selection includes something the user drew, the comment carries a picture of that part of the page, the tree with the drawing over it. It names the Nodes selected, or, when only drawings are selected, the Node nearest to each:

```text
On these Nodes:
- <name> (<type>): <absolute path>
> <absolute path of the picture>: this part of the page, with what the user drew
<the user's words>
```

With one Node the first line is `On <name> (<type>): <absolute path>`. The picture is a PNG of at most 1568 pixels on its longer side, drawn in the light theme at a size where every name in it reads. It is kept under `.tent/temp/` and deleted a day after its comment is delivered.

The user can also paste pictures into a comment. Each is kept like the picture above and has its own line before the user's words: `> <absolute path of the picture>: a picture the user attached`.

When a comment's selection includes a picture the user put on the page, the comment carries that picture too. It is kept like the pictures above and has its own line after the picture of the page: `> <absolute path of the picture>: a picture the user put on the page`.

A comment on a file has the file in place of the passage, with the place the user marked:

```text
> <absolute path of the file>
> <absolute path of the PDF>, page <n>
> <absolute path of the image>: the point <x>% across, <y>% down
> <absolute path of the picture>: the image around that point, with the point marked
> <absolute path of the image>: the area <left>%–<right>% across, <top>%–<bottom>% down
> <absolute path of the picture>: that area
> <absolute path of the video>: at <h:mm:ss>
> <absolute path of the picture>: the frame at that time
> <absolute path of the audio>: at <h:mm:ss>
> <absolute path of the text file>, lines <first>–<last>:
> <the selected lines, each after ">">
```

A point is where the user clicked on an image and an area is what they dragged, in whole percent of the image's width from its left edge and of its height from its top edge. A time is where the video or audio stood when the comment was written. A single selected line reads `line <n>:`. A page is the number the user gave for a PDF. For an area, a point or a moment of a video, the comment also carries a picture of it, cut from the file by the page.

Each comment has one recipient session, chosen when it is written: by default the session whose latest turn changed one of its Nodes, else the session of the latest turn. The user writes any number of comments and sends them together. Tent sends one package to each recipient, its comments in the order they were written:

```text
The user left these comments on the graph:

<comment>

<comment>

Do what each asks: correct the Node or the work, and tell the user what you did.
```

The pictures a package's comments carry go with it as files. Each comment names the session it goes to, which the user can change while writing it, and Submit sends all the comments written. On its Node the page shows each comment as being sent to its session, as delivered to it, or as not delivered with the reason and the choice to send it again or to another session. A delivered comment stays until the user has seen it: it goes when the user closes its Node, or when the page opens again after showing it delivered. One whose Node changed after it arrived shows as handled, with the changes since. Comments live under `.tent/temp/` and are not part of the graph or its history; a delivered comment and its pictures are deleted a day later, and one left being sent when the page stopped counts as not delivered.

The page shows each turn Stop recorded (§5): when it ended, which session made it, what the Agent last said, and on the tree the Nodes that cover the files it changed and the Nodes it changed. The user can ask about a turn. The request goes to the session that made the turn, or to another the user picks, as a delivery of its own (§7), and reads:

```text
The user asks what this turn did: <turn id>, <time>
- <path>
- and <n> more
Explain it to them with `tent explain <turn id> --message -`: Markdown on stdin, each Node you mention linked as [name](node-id).
```

It lists at most twenty paths; the `and <n> more` line appears only when there are more. The explanation is kept with the turn, and explaining again replaces it; the page shows it in the turn's card with the Nodes it links marked.

An Agent asks the user to look at Nodes with `tent show <node-id>...`, for what its turn leaves them: a decision to make, a result to check. Tent learns from cross-agent which session runs the command and keeps one set of Nodes per session, with when it was shown, beside the turns; they are not part of the graph or its history. Showing again replaces the session's set, and `tent show` with no ids clears it. An id that names no Node stops the command with nothing changed, and so does a session cross-agent cannot name. A session the user removed after it showed shows nothing.

At the present, a shown Node carries the face of each session showing it, after its name, side by side, newest first, at most three and then how many more; the same faces lead its card. Resting the pointer on a face outlines every Node of that session's set in its colour, fades the other faces and says which session wants the user to look at how many Nodes, and when. Clicking the face lights the set. Opening a session in the list of sessions fades the other sessions' faces. Looking at a Node leaves its faces; only the session's next `tent show` changes them. A face a session has just shown arrives with a short pop.

Under the tree lies a timeline of what happened to the Nodes. Time runs left to right with long pauses drawn short: the space between two moments grows with the square root of the time between them, and no pause takes more than six hours' space. Each point is one Node added, changed or removed, in the colour of the session that did it, grey when no session is known: solid when added or changed, with a small mark when added, and an outline when removed. A Node changes when its body changes or when project files its `files` cover change; moving it under another parent or renaming it is not a change by itself. Within one stretch of work, broken at pauses, a Node has at most one point, showing what the stretch left: a Node added and then changed shows as added, a Node changed several times shows how many times, and a Node added and removed again does not show. A turn that touched ten Nodes or more is one point instead, named after the most important of them with how many others it touched. The most important is an addition before a removal before a change; among additions a goal comes before a prompt before an output; among changes the Node changed more often comes first, then goal, prompt, output. Under the points run the dates, with a mark where the user last looked. The wheel moves the timeline along; the wheel with Ctrl, or a pinch, zooms it, at most until the two closest points that differ in time stand a face apart. While it is zoomed in, an overview under it holds the whole history with a frame the user drags to choose the stretch shown or drags by an edge to widen or narrow it; a faint cone joins the frame to the ends of the timeline, how far it is zoomed shows under Now, and a double-click on the overview shows the whole history again. Resting the pointer on the timeline away from a point marks that moment and says that a click goes back to it. Files no Node covers and the turns themselves are not on the timeline.

Where points would sit too close to tell apart, they gather into one larger point that grows with how many it holds. Points join in order of how close they sit, so zooming out only gathers groups further and never splits one to regroup it, and zooming in undoes the same steps. While the user zooms, the points of a pair slide toward each other or apart with the zoom; when the zoom stops, each pair settles fully together or fully apart. A gathered point takes the colour of the session with the most changes in it, the latest of them on a tie, grey only when no session made any; it is an outline when it holds only removals and solid otherwise. Resting the pointer on a point shows at once its Node, the Node's type, whether it was added, changed and how many times, or removed, its session and when, and outlines the Node on the tree in the session's colour without moving the canvas. On a gathered point it shows its sessions, up to three of its Nodes with additions first, then removals, then changes, how many more there are, and how many changes it holds from when to when, and outlines all its Nodes. When the page opens with points too close to tell apart, the timeline zooms in until they stand apart and rests on the present.

A point grows with the room around it: within about 9 pixels of its neighbours it is a dot about 8 pixels across, and as the room opens to about 24 pixels it grows into its session's face, about 14 pixels across, its eyes appearing as it grows and open while the session runs. A removed point grows into the head's outline with its eyes. A gathered point whose points all come from one session grows into that session's face the same way, with how many points it holds. A point with no session and a gathered point of several sessions stay dots.

Zoomed out until names are too small to read, every goal keeps its name and the prompts and outputs under it are left out, counted beside it as `+N`; a Node that is lit, selected or shown with a face keeps its name in place. The tree keeps its layout, so what is left out leaves its space.

Clicking a point opens its card out of the point, above it and joined to it by a line, and the card follows the point while the timeline moves: the session and when, what the Agent last said in the turn the point stands for (the one that added the Node, last changed it or removed it), folded to a few lines until opened, and the Node with whether it was added, changed and how many times, or removed. The Node leads to it on the tree while it is still there. A point for a whole turn lists the Nodes it touched, each with its change, open when there are six or fewer. Opening the card lights its Nodes on the tree, and the tree moves without zooming so the card does not cover them. The card can ask the turn's session to explain the turn; the request then shows as being sent to its session, as delivered to it, or as not delivered with the reason and the choice to send it again or to another session. When the explanation comes, the card plays it part by part. Clicking the point again closes the card. Clicking a point that holds others zooms the timeline in until they stand apart; when they cannot, as with points of the same moment, it opens a card that lists them, each leading to its own card. Opening a session in the list of sessions fades the other sessions' points.

Under the toolbar the page says what it shows besides the present tree, each with the one button that ends it: what is lit and why, whether a type, a search, Nodes the user picked, comments, an opened point, a turn or what a session showed; and an earlier moment, which End also leaves. Comments written and not yet submitted wait beside the sessions at the top right, with the button that submits them.

The tree is laid out automatically. By dragging, the user can change the order of the goals under a goal and the side of the top goal a branch grows on; the layout arranges everything else around that choice. The order and the side say nothing about the graph. The user can also draw and write on the canvas around the tree. The order, the sides, the drawings and the writing are kept in `.tent/canvas.json`, which is not part of the graph or its history. An Agent sees a drawing only in the picture a comment carries.

The user can put pictures on the page, pasted or dropped onto it. A picture lies under the user's strokes and words, so it can be drawn on. Its file is kept under `.tent/canvas/`.

## 9. Everything else

`tent check` reports documents that are not valid Nodes (§2), ids that no Node has, and `files` entries that match nothing. It exits 1 when there is anything to report. It checks that things exist, not whether they are still right.

`tent export --output <new-directory>` records pending changes, then copies the graph with its history to a new directory. Caches, comments and other working files are left out.

One build makes the Codex, Claude Code and DeepSeek Harness packages from the same CLI, cross-agent, three Skills, references and this specification; each host gets a thin shell for its manifest, hook definitions and launcher. `init` sets Tent up and maps a project, `graph` reads the graph before a change and records what work settled, and `bot` messages another session; a host shows them under the plugin's name, as `tent:init`. The plugin runs from its installed path, keeps no graph data in the plugin cache and configures no MCP server.

`tent --version` prints the version, commit and build time; `tent version --json` adds `dirty` and `runtimePath`.
