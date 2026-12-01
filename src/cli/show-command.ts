import { parseArgs } from "node:util";
import { showRequest } from "../core/return/shown.js";
import { crossAgent, type CrossAgent } from "../fs/cross-agent.js";
import { SqliteDocumentHistory } from "../fs/sqlite-history.js";
import { cliErrorText } from "./error-text.js";
import { resolveWorkspacePaths } from "./workspace-path.js";

const help = `Usage: tent show <node-id>... [--workspace <root>]

Puts your face on these Nodes on the user's page, to ask them to look. Showing again replaces what you showed before; tent show with no ids clears it.`;

export async function runShowCommand(args: string[], agent: CrossAgent = crossAgent()) {
  const success = (stdout: string) => ({ stdout: stdout + "\n", stderr: "", exitCode: 0 });
  const failure = (stderr: string) => ({ stdout: "", stderr: stderr + "\n", exitCode: 1 });
  let workspace: string | undefined;
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        workspace: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    workspace = values.workspace;
    if (values.help) return success(help);
    const { systemRoot } = await resolveWorkspacePaths({ workspace });
    const history = new SqliteDocumentHistory(systemRoot);
    try {
      let nodes: string[] = [];
      if (positionals.length) {
        const [{ NodeFs }, { loadNodeCatalog }] = await Promise.all([
          import("../fs/node-fs.js"),
          import("../core/graph/node-catalog.js"),
        ]);
        const { byId } = await loadNodeCatalog(new NodeFs(systemRoot, history));
        const request = showRequest(positionals, (id) => byId.has(id));
        if ("unknown" in request)
          return failure(
            `No Node ${request.unknown}.\nNext: copy the id from the id: line of the Node's file, or from a [name](id) link.`,
          );
        nodes = request.nodes;
      }
      const session = await agent.self();
      if (!session)
        return failure(
          "Can't tell which session is running this.\nNext: run tent show from inside an agent session.",
        );
      await history.turns.show(session.host, session.id, nodes, new Date().toISOString());
      return success(
        nodes.length
          ? `Showing ${nodes.length} ${nodes.length === 1 ? "Node" : "Nodes"} to the user.`
          : "Cleared what you showed.",
      );
    } finally {
      await history.close();
    }
  } catch (error) {
    return failure(cliErrorText(error, "tent show", { workspace }));
  }
}
