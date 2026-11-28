---
name: graph
description: "Reads and writes this project's Tent graph: the results the user wants, the inputs given to the work on them and what that work has produced. Use when the user says what they want or settles a decision, when work adds a lasting part of the project or makes a Node untrue, when handed a Node id, before a choice the user may already have limited, or when the user asks to see the graph."
---

# Tent graph

Tent keeps this project's context as a graph of Markdown Nodes in `.tent/`. The graph follows the structure every project has: the results it is for, the inputs its work is given, and what that work has produced. Every Node is one of the three:

| type | Holds | Corrected against |
| --- | --- | --- |
| `goal` | A result the user wants the project to reach and keep; it still holds when the work for it is done. Goals nest; the top one is the purpose of the project | What the user wants now |
| `prompt` | An input to the work on the goal it is under: an instruction, a decision, a rule, a reference, source material or a plan. It applies to all work under that goal | What was actually supplied |
| `output` | What the work on the goal it is under has produced, as it is now: a part of the workspace, a result, a finding or a known problem | The workspace |

To choose a type, ask what the Node states: a result to reach and keep is a goal, an input to the work is a prompt, something the work produced is an output. A piece of work divides the same way: the result it is for is a goal, its brief or plan is a prompt, and what it produces is an output.

Run `tent` as [access](../../skill-resources/references/access.md) shows.

## Reading

| You have | Do |
| --- | --- |
| Files whose purpose and prompts you need before a choice | `tent load <path>...` |
| A Node id, such as one named in a message | `tent load <node-id>` |
| The user asks to see the graph | `tent view` as a background command: it runs until stopped and prints the page's address |
| The user asks for the graph as a file to keep or send | `tent view --output <new-file>`: one HTML file that opens in a browser on its own |
| A word | Search with your own search tool, giving `.tent/` as the path: a search from the Workspace root skips it |

`tent load` lists pointers: name, type, path and the opening of the body. Open what the work needs with your own tools.

Where what you see or what the user says now differs from a Node, that wins, and you correct the Node before the turn ends.

## When to write

Write the graph in the session the user talks to. A subagent, or a session another Agent started, leaves the graph alone and reports what it did to the session that started it.

| When | Do |
| --- | --- |
| The user names a result they want | A `goal` under the goal it serves, in the turn they say it, whether or not a file changed |
| The user asks for a piece of work | A `goal` for the result it is for, when the graph has none; what they said about doing it is a `prompt` under that goal |
| The user says how to do it, decides something, or gives a reference or material | A `prompt` under the lowest goal it applies to. A file that belongs to the project stays there, named in `files`; one that is only context goes in the Node's directory, linked from the body by file name |
| You write something later work will start from, such as a plan or a brief | A `prompt` under the goal it is for |
| Work produced a lasting part of the project | One `output` under the goal it is for, covering the part's directory. Temporary files need none |
| A message from Tent with the user's comments on the graph | Do what each asks: correct the Node or the work, and tell the user what you did |
| Your work made something a Node says untrue | Correct that sentence |
| You changed a goal | Tell the user what changed and why: a goal changes only when what the user wants does |
| Work drifted from a goal the user still holds | Tell the user; the goal stays |
| A lesson about particular lines | A code comment beside them or a test, where whoever changes those lines will read it |
| None of these | Change nothing and say nothing about Tent |

A Node says what holds now. How the turn got there, hashes and test logs go in your reply; Tent's history keeps earlier versions.

## A Node file

A Node is one Markdown file at `.tent/<Goal>/…/<Name>/<Name>.md`, inside the directory of the goal it is under.

```markdown
---
id: node-abc123
type: prompt
files:
  - docs/login.md
---
Users sign in with email and a one-time code, agreed with the user on 2026-10-08 so that nobody keeps a password. See [Sign-in](node-k2m9qa).

Unverified: whether SSO skips the code.
```

| Field | Holds |
| --- | --- |
| `id` | Tent's id for the Node; never change it |
| `type` | `goal`, `prompt` or `output` |
| `files` | What the Node is about, when that is in the workspace: each entry a file, a directory ending in `/`, a file-name prefix such as `src/views*`, or one Markdown section as `path.md#Heading` |

Open the body with one paragraph; Tent shows it wherever it lists the Node:

| type | The opening states |
| --- | --- |
| `goal` | The result wanted, as a sentence that will be true of the project: `Users sign in without keeping a password` |
| `prompt` | The instruction, decision, rule, reference, material or plan itself; for a decision, who made it and when |
| `output` | What the thing is now and what relies on it |

Paths start at the Workspace root. Refer to another Node by its id, as `[Sign-in](node-k2m9qa)`.

## Changing the graph

| To | Do |
| --- | --- |
| Create | `tent node create <name> --type <type> --parent <node-id> [--file <path>]... --body -` |
| Edit | Edit the file |
| Rename | Rename the directory; rename the file inside it to match |
| Move | Move the directory into the directory of its new goal |
| Delete | Delete the directory |
| See earlier versions | `tent node history <node-id>`; add `--version <v>` to print one |
| Find problems | `tent check` |

Only a goal has Nodes under it. A new Node is always made with `tent node create`, which gives it its id.

## How to write

A Node holds one thing a later reader would look up by itself; link to another Node instead of retelling it. Name a Node in a few words the user would say, and write the body so the user can read it. When a file already holds the facts, the Node is one paragraph that points to it.
