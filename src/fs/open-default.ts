import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function openDefault(target: string): Promise<void> {
  if (process.platform === "win32") {
    const literal = "'" + target.replaceAll("'", "''") + "'";
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$start = [System.Diagnostics.ProcessStartInfo]::new(" + literal + ")",
      "$start.UseShellExecute = $true",
      "[System.Diagnostics.Process]::Start($start) | Out-Null",
    ].join("\n");
    await run(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { windowsHide: true },
    );
    return;
  }
  await run(process.platform === "darwin" ? "open" : "xdg-open", [target]);
}
