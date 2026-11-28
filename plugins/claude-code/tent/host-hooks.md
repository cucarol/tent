# Claude Code Hooks

| When | Do | Read |
| --- | --- | --- |
| Install or update | The user installs Tent with `/plugin`; its Hooks turn on with it | `/hooks`: Tent's SessionStart and Stop |
| Verify Start | Start a new session in the Workspace and ask what it was told about Tent | The line starting `This project keeps its context in Tent` |
| Verify Stop | Change a file a Node covers during a real turn, then in another turn set a Node's `type` to `bogus` | The first turn ends with nothing from Tent; the second with one continuation starting `These Tent files have problems:` |
