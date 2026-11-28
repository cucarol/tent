# Map an existing project

A mapped project is a tree of goals with the project's parts under them: someone reading it top-down sees what the project is for, what each thing in it is for, and where that thing lives. Tent finds the parts from the files. You write the goals from the project's own documents. Save as you go, so a session that stops early leaves a map the next one continues.

1. Run `tent scan --draft tent-draft.json`. It writes the parts to that file as entries and the evidence beside it in `tent-draft.report.json`, and prints a short receipt. A part is a group of files worked on together, usually a directory; each entry is an `output` with a `ref`, `files` covering them and an empty body. The report is JSON Lines, one line per part with its files, tests, history and the parts it changes with; search it for a part's `ref` rather than reading it whole. A Workspace that already has Nodes gets no draft: go to the last paragraph.
2. Read the documents the receipt lists, first the one that says what the project is, such as a README, a brief or an outline, then guidance and design notes. Add the top goal to the draft and save it as step 5 says before going on.
3. Add the goals. Read what the project says it does and offers, and what its history shows people working toward, and write each as a goal under the top goal: one result the project is for, named in a few words its users or maintainers would say. Give a goal sub-goals when more than about eight goals would sit directly under it. Add them in the order a reader should meet them: Tent lists Nodes in the order they were created.
4. Take one goal at a time. Read the parts that serve it, each with its line in the report and its recent history (`git log --oneline -- <path>`), and write their entries with your own editing tools.
5. Run `tent node create --draft tent-draft.json`. It saves every entry whose body is written and whose parent is saved or in the same run, removes them from the file and points the remaining entries at the new ids. Go back to step 4 for the next goal. Saving the last entry deletes the draft and its report.
6. Run `tent scan` and settle what it reports until it is silent.
7. Show the user the tree: each goal with the opening of its body, indented under its parent, and the parts under it with their file counts.

A session that finds `tent-draft.json` continues from it: the entries left in it are still to write.

To fill gaps in an existing map, run `tent scan`, and put the files it reports as uncovered under the goal whose work produced them, as a new output or by widening one that is there.

## Writing the entries

An entry has `ref`, `name`, `type`, `parent`, `files` and `body`. `parent` and links name another entry as `@ref`, or a saved Node by its id.

- **Top goal**: why the project exists and what it promises the people it is for, from the document that says so. List that document in its `files`. It has no `parent`.
- **Goals**: the body says what is wanted and how one would know it is there. A goal needs no `files`.
- **Parts**: set each part's `parent` to the goal whose work produced it. A part that serves several goals goes under the one it mainly serves, and the others link to it. Replace a path-like name such as `src flask` with what the project calls that part, in the language the user works in; keep its `ref`. The body says what the part is now and what the rest of the project relies on it for. Do not list its files. Join parts that are the same kind of thing, such as a project's templates or its example apps, into one entry whose `files` lists them all, and end its body with the line `allow:part.oversized` so it stays one part. Split a part the receipt calls large along the units the project uses, such as chapters, scenes or sub-packages, by adding entries; a part that is one section of a longer file lists that section in its `files`, such as `docs/script.md#Scene 2`.
- **Prompts**: under each goal, the inputs to the work there that the parts themselves do not state. A decision with its reason. A rule that work keeps, including one no single file states: who releases what is acquired, what a failure leaves behind, what saved data still relies on. A way of working with several steps, such as cutting a release. A reference or source material the work draws on, named in `files` with what it is for. Take each from the documents, comments or commit history, and link the source; link one section of a long document as `path#Heading`. Keep a rule as wide as its source: a test backs the cases it checks, not every case like them. Hang a prompt on the lowest goal it applies to; one that holds across the project goes under the top goal.
- **Known problems**: something the documents say is broken or missing is an `output` under the goal it falls short of.
- **Openings**: open every body with one paragraph, as the graph Skill's table says for its type. It is what a later session chooses by.

Paths start at the Workspace root. Tests beside their code stay in that code's part; a separate test tree is one part under the goal its tests guard, or under the top goal when they guard everything. Images, audio, video and fonts stay with their folder's part.
