# Third-party notices

The Tent npm package ships the direct CLI. Its third-party runtime dependencies are installed separately by npm and include their own license files.

| Package | Version | License | Current use |
| --- | --- | --- | --- |
| `mdast-util-from-markdown` | See package-lock.json | MIT | Markdown parsing |
| `yaml` | See package-lock.json | ISC | YAML frontmatter |
| `zod` | See package-lock.json | MIT | Data validation |
| `marked` | 15 | [MIT](https://github.com/markedjs/marked/blob/v15.0.12/LICENSE.md) | Browser Markdown rendering |
| `DOMPurify` | 3.4 | [MPL-2.0 OR Apache-2.0](https://github.com/cure53/DOMPurify/blob/3.4.0/LICENSE) | Browser HTML sanitization |

The standalone Agent plugin bundles its runtime dependencies and generates their complete license notices during `npm run plugin:build`.

## Open Knowledge Format specification

`docs/upstream/okf-SPEC.md` is a copy of the Open Knowledge Format specification, `SPEC.md` in [open-knowledge-format/open-knowledge-format](https://github.com/open-knowledge-format/open-knowledge-format). Its text is unmodified; Tent adds only the leading comment that records the source, upstream commit and fetch date. The specification is licensed under the Apache License, Version 2.0, reproduced from upstream `LICENSE.md` in `docs/upstream/okf-LICENSE.md`. Upstream publishes no NOTICE file. The repository’s `scripts/okf-check.mjs` reads the pinned OKF version from the copy.
