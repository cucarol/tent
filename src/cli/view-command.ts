import path from "node:path";
import * as fs from "node:fs/promises";
import { parseArgs } from "node:util";
import { CommandDiagnostic } from "../core/base/validation-message.js";
import { openDefault } from "../fs/open-default.js";
import { viewFile } from "../fs/view-files.js";
import { serveView } from "./view-server.js";
import { renderViewSnapshot } from "./view-snapshot.js";
import { CROSS_AGENT_MISSING, locateCrossAgent } from "../fs/cross-agent.js";
import { resolveWorkspacePaths, workspaceRootInCheckout } from "./workspace-path.js";

export async function runViewCommand(args: string[], packageRoot: string) {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: "boolean", short: "h" },
      workspace: { type: "string" },
      assets: { type: "string" },
      "no-open": { type: "boolean" },
      output: { type: "string" },
    },
  });
  if (values.help) {
    console.log(`Usage: tent view [--no-open]

Serves the page that shows the graph, prints its address and opens it; --no-open only prints it. Runs until it is stopped.
tent view --output <new-file>  Write the page with the graph as it stands into one HTML file
--workspace <path> picks the Workspace.`);
    return;
  }
  if (values.output !== undefined && values["no-open"])
    throw new CommandDiagnostic("--output writes a file and exits; drop --no-open.");
  const roots = await resolveWorkspacePaths({ workspace: values.workspace });
  const snapshotTemplate = path.join(packageRoot, "view-snapshot.html");
  if (values.output !== undefined) {
    const filename = path.resolve(roots.workspaceRoot, values.output);
    const handle = await fs.open(filename, "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST")
        throw new CommandDiagnostic(`${filename} is already there. Name a new file.`);
      throw error;
    });
    try {
      const { html, nodes, turns } = await renderViewSnapshot(roots, snapshotTemplate);
      await handle.writeFile(html, "utf8");
      await handle.close();
      console.log(
        `Wrote ${filename}: ${nodes} Nodes, ${turns} turns. It opens in a browser on its own.`,
      );
    } catch (error) {
      await handle.close().catch(() => undefined);
      await fs.unlink(filename).catch(() => undefined);
      throw error;
    }
    return;
  }
  const assets =
    values.assets === undefined ? path.join(packageRoot, "web") : path.resolve(values.assets);
  if (!(await viewFile(assets, "index.html"))) throw new Error("No index.html in " + assets);
  const reportError = (error: unknown) =>
    console.error(error instanceof Error ? error.message : String(error));
  const checkoutWorkspaceRoot = await workspaceRootInCheckout(
    roots.workspaceRoot,
    values.workspace ?? process.cwd(),
  );
  const view = await serveView({
    ...roots,
    checkoutWorkspaceRoot,
    assets,
    snapshotTemplate,
    reportError,
  });
  const stop = () => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    void view.close().catch((error) => {
      reportError(error);
      process.exitCode = 1;
    });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log(view.address);
  if (!locateCrossAgent()) console.log(CROSS_AGENT_MISSING);
  if (!values["no-open"]) await openDefault(view.address).catch(reportError);
}
