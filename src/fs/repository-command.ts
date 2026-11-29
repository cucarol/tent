import { execFile } from "node:child_process";

export async function repositoryCommand(
  root: string,
  args: string[],
  input?: string,
  variables?: Record<string, string>,
): Promise<string> {
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")),
    ),
    ...variables,
  };
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      [
        "--no-optional-locks",
        "--no-lazy-fetch",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-C",
        root,
        ...args,
      ],
      { env, windowsHide: true, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
      (error, stdout, stderr) =>
        error
          ? reject(
              Object.assign(new Error(stderr.trim() || error.message), {
                code: error.code,
                stdout,
              }),
            )
          : resolve(stdout),
    );
    if (input !== undefined) {
      child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin?.end(input);
    }
  });
}
