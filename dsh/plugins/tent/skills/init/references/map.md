# Map an existing project

A mapped project is a tree of goals with the project's parts under them. Read top-down, it shows what the project is for, what each thing in it is for, and where that thing lives. Tent finds the parts from the files, and you write the goals from the project's own documents. Save as you go, so that a session that stops early leaves a map the next one continues.

1. Run `tent scan --draft tent-draft.json`. It writes the parts to that file and prints a short receipt. A part is a group of files worked on together, usually a directory. Each entry is an `output` with a `ref`, the `files` it covers and an empty body. The evidence for each part, its files, tests, history and the parts it changes with, goes to `tent-draft.report.json`, one line per part; search it for a part's `ref`. A Workspace that already has Nodes gets no draft, so go to the last paragraph.
2. Read the documents the receipt lists. Start with the one that says what the project is, such as a README, a brief or an outline, then read the guidance and design notes. Add the top goal to the draft and save it as step 5 says.
3. Add the goals. Each is one result the project is for, taken from what the project says it does and what its history shows people working toward, and named in a few words its users would say. When more than about eight goals sit under one goal, group them under sub-goals. Add them in the order a reader should meet them, because Tent lists Nodes in the order they were created.
4. Take one goal at a time. Read the parts that serve it, each with its line in the report and its recent history (`git log --oneline -- <path>`), and write their entries with your own editing tools.
5. Run `tent node create --draft tent-draft.json`. It saves every entry whose body is written and whose parent is saved or in the same run, removes them from the draft and points the remaining entries at the new ids. Go back to step 4 for the next goal. Saving the last entry deletes the draft and its report.
6. Run `tent scan` and settle what it reports until it is silent.
7. Show the user the tree: each goal with the opening of its body, indented under its parent, and the parts under it with their file counts.

A session that finds `tent-draft.json` continues from it. The entries left in it are still to write.

To fill gaps in an existing map, run `tent scan`, and put the files it reports as uncovered under the goal whose work produced them, as a new output or by widening one that is there.

## Writing the entries

An entry has `ref`, `name`, `type`, `parent`, `files` and `body`. `parent` and links name another entry as `@ref`, or a saved Node by its id. Open every body with one paragraph, as the graph Skill says for its type.

- **Top goal**: why the project exists and what it promises the people it is for, from the document that says so. Its `files` lists that document, and it has no `parent`.
- **Goals**: what is wanted and how one would know it is there.
- **Parts**: the `parent` is the goal whose work produced the part. A part that serves several goals goes under the one it mainly serves, and the others link to it. Name it what the project calls it, in the language the user works in, and keep its `ref`. The body says what the part is now and what the rest of the project relies on it for.
- **Parts of one kind**, such as a project's templates or its example apps, become one entry whose `files` lists them all. End its body with the line `allow:part.oversized` so that it stays one part.
- **A large part**, as the receipt calls it, splits along the units the project uses, such as chapters, scenes or sub-packages, one entry each. A part that is one section of a longer file lists that section in its `files`, such as `docs/script.md#Scene 2`.
- **Prompts**: under each goal, what the work there follows that the parts themselves do not show. That is a decision with its reason, a rule kept across files, a way of working with several steps, or a reference or material the work draws on. Take each from the documents, comments or commit history and link its source, one section of a long document as `path#Heading`. Keep a rule as wide as its source: a test backs the cases it checks. Hang a prompt on the lowest goal it applies to.
- **Known problems**: something the documents say is broken or missing is an `output` under the goal it falls short of.

Paths start at the Workspace root. Tests beside their code belong to that code's part. A separate test tree is one part, under the goal its tests guard, or under the top goal when they guard everything. Images, audio, video and fonts belong to their folder's part.
