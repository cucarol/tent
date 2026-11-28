import { parseFrontmatter } from "../base/frontmatter.js";
import { isNodeDocumentPath, isOperationalPath } from "../base/paths.js";
import { canonicalIdentityError } from "../store/tree.js";
import { validateNodeName } from "../store/scaffold.js";
import type { FsAdapter } from "../store/adapter.js";

type TopGoal = { id: string; name: string; file: string };
type Headers = Pick<FsAdapter, "listDir" | "readFrontmatter">;

/** Start has no need to walk the children of a goal or read their bodies. */
export async function topGoal(fs: Headers): Promise<TopGoal | undefined> {
  const directories = (await fs.listDir("")).filter(
    ({ name, isDir }) => isDir && !isOperationalPath(name),
  );
  const goals = (
    await Promise.all(
      directories.map(async ({ name }) => {
        const files = (await fs.listDir(name)).filter(
          (entry) => !entry.isDir && isNodeDocumentPath(name + "/" + entry.name),
        );
        if (files.length !== 1) return;
        const file = name + "/" + files[0]!.name;
        try {
          const { data } = parseFrontmatter(await fs.readFrontmatter(file));
          if (
            data.type !== "goal" ||
            canonicalIdentityError(data) ||
            validateNodeName(name) !== name
          )
            return;
          return { id: data.id as string, name, file };
        } catch {
          // Stop and tent check report the document problem.
          return;
        }
      }),
    )
  ).filter((goal) => goal !== undefined);
  return goals.length === 1 ? goals[0] : undefined;
}

export function formatStart(
  graphDirectory: string,
  root: { name: string; absolutePath: string } | undefined,
): string {
  return [
    "This project keeps its context in Tent, a graph of Markdown Nodes under " +
      graphDirectory +
      ": a goal is a result the user wants the project to reach and keep, a prompt is an input to the work on a goal, an output is what that work has produced.",
    root ? "Top goal: " + root.name + ": " + root.absolutePath : "No Nodes yet.",
    "When the user says what they want or settles a decision, write it into the graph before the turn ends, even when no file changed.",
  ].join("\n");
}
