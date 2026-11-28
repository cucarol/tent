---
name: init
description: "Sets Tent up in a project: creates the graph, turns on its Hooks and maps an existing project into goals and parts. Use when asked to set up Tent for a project or to map it."
---

# Tent Init

Run `tent` as [access](../../skill-resources/references/access.md) shows.

| When | Do | Read |
| --- | --- | --- |
| Pick the Workspace | The folder the user names, else the project root; reuse an existing `.tent/` | — |
| Create the Tent | `tent init <root>`; it starts a Git repository when the folder is in none | `Created Tent` line |
| Turn on Hooks | Follow [Hooks](references/host-hooks.md) | `/hooks` |
| The project already has files | [Map it](references/map.md) | the tree you show the user at the end |
| The project is empty | `tent node create <name> --type goal --body -` with why the project exists | the Node's path |

After that the graph grows with the work: the graph Skill records each new goal, prompt and output.
