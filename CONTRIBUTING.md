# Contributing

Thanks for helping improve Tent.

## Where things go

| Path | Holds |
| --- | --- |
| `src/core/` | The rules: what Tent decides and says |
| `src/fs/` | Files, Git and history on disk |
| `src/cli/` | The CLI, a thin entry point to Core |
| `skills/` | The Skills Agents read |
| `plugins/` | Each host's shell: manifest, hook definitions and launcher |
| `test/` | Unit and contract tests |
| `docs/` | The specification and the install guide |

A change to what Tent does changes `docs/SPEC.md` with it, and comes with tests of what a user or an Agent can see. Start a change to the graph format, the hooks or a plugin manifest as an issue.

## Develop

```bash
npm ci
npm run typecheck
npm run test:fast
```

`scripts/run-tests.ts` finds every `test/**/*.test.ts` and runs it in one of three sets:

| Script | Runs |
| --- | --- |
| `npm run test:fast` | Unit and contract tests, for the daily loop |
| `npm run test:integration` | Tests of real Git, subprocesses and packaging, listed in `scripts/run-tests.ts` |
| `npm test` | Both |

`npm run check` is the release gate: formatting, types, the build, every test and the OKF links. A new test file runs in the fast set. Add it to the integration list when it drives real Git, a process or a package. For a narrow change, run the tests it touches. `node --import tsx scripts/run-tests.ts fast --list` lists a set without running it.

`npm run build` makes `cli.mjs`, which Git ignores. `npm run plugin:build` makes a complete plugin directory for each host and never overwrites one that exists. Set the version only in `package.json`; the build writes it into each manifest. The OKF checks run offline against `docs/upstream/okf-SPEC.md`.

## Style

`npm run format` formats source, tests and scripts with Prettier at 100 columns; `npm run format:check` checks them. File names are kebab-case.

Write a comment only where the code cannot show why it is the way it is. What a feature does belongs in `docs/SPEC.md` and the page's Help.

A pull request says what changed in Tent's behaviour and which tests show it.

Commit messages follow Conventional Commits, as `feat(scope): what changed`, and say what changed and why for a reader outside the project.
