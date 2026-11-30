---
name: init
description: "Sets Tent up in a project: creates the graph, turns on its Hooks and maps an existing project into goals and parts. Use when asked to set up Tent for a project or to map it."
---

# Tent Init

Run `tent` as [access](../../skill-resources/references/access.md) shows.

| Step | Do |
| --- | --- |
| Pick the Workspace | Use the folder the user names, else the project root. Reuse an existing `.tent/` |
| Create the graph | `tent init <root>`. It starts a Git repository when the folder is in none |
| Turn on the Hooks | Follow [Hooks](references/host-hooks.md) |
| The project already has files | [Map it](references/map.md) |
| The project is empty | `tent node create <name> --type goal --body -`, with why the project exists |
