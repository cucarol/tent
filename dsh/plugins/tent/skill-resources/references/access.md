# Run the CLI

`tent` stands for the CLI bundled with these Skills:

```text
node "<this Skill's directory>/../../skill-resources/scripts/tent.mjs" <command> <arguments>
```

- Run it in the Workspace, the folder that holds `.tent/`, or add `--workspace <root>`.
- Pass multi-line text through stdin with `-`, as in `--body -`.
- In Git Bash, set `MSYS_NO_PATHCONV=1`, so that Git Bash passes an argument that starts with `/` as it is.
- `tent <group> --help` lists exact arguments.
