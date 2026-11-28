import { parseArgs } from "node:util";
import { SqliteDocumentHistory } from "../fs/sqlite-history.js";
import { cliErrorText } from "./error-text.js";
import { resolveWorkspacePaths } from "./workspace-path.js";

const help = `Usage: tent explain <turn-id> --message - [--workspace <root>]

Keeps the Markdown on stdin as the explanation of that turn; the user reads it on the page beside the graph. Explaining a turn again replaces what was kept.`;

async function readStdin() {
  let markdown = "";
  if (!process.stdin.isTTY) {
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) markdown += chunk;
  }
  return markdown;
}

export async function runExplainCommand(args: string[], stdin?: string) {
  const success = (stdout: string) => ({ stdout: stdout + "\n", stderr: "", exitCode: 0 });
  const failure = (stderr: string) => ({ stdout: "", stderr: stderr + "\n", exitCode: 1 });
  let workspace: string | undefined;
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        workspace: { type: "string" },
        message: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    workspace = values.workspace;
    if (values.help) return success(help);
    if (positionals.length !== 1 || values.message !== "-") throw new Error(help);
    const [id] = positionals;
    const markdown = stdin ?? (await readStdin());
    if (!markdown.trim())
      return failure(
        "Nothing on stdin.\nNext: pipe the explanation in: tent explain <turn-id> --message -",
      );
    const { systemRoot } = await resolveWorkspacePaths({ workspace });
    const history = new SqliteDocumentHistory(systemRoot);
    try {
      if (!(await history.turns.explain(id!, markdown)))
        return failure(
          `No turn ${id}.\nNext: copy the id from the request, after "The user asks what this turn did:"`,
        );
      return success(`Explained ${id}.`);
    } finally {
      await history.close();
    }
  } catch (error) {
    return failure(cliErrorText(error, "tent explain", { workspace }));
  }
}
