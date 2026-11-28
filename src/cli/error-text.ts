import {
  CommandDiagnostic,
  shellWord,
  validationIssueText,
} from "../core/base/validation-message.js";

export type ErrorContext = {
  workspace?: string;
};

export function unknownCommandError(command: string, sub: string, commands: readonly string[]) {
  return new CommandDiagnostic(
    `Unknown command: ${command} ${sub}\nCommands: ${commands.join(" ")}`,
    { args: [...command.split(" "), "--help"] },
  );
}

export function cliErrorText(error: unknown, command: string, context: ErrorContext = {}): string {
  if (error instanceof CommandDiagnostic) {
    const { message, next } = error;
    if (!next) return message;
    if (typeof next === "string") return `${message}\nNext: ${next}`;
    const args = [...next.args];
    if (next.inWorkspace && context.workspace) args.push("--workspace", context.workspace);
    return `${message}\nNext: ${next.before ?? ""}${args.map(shellWord).join(" ")}${next.after ?? ""}`;
  }
  const issues = validationIssueText(error);
  const message =
    issues !== undefined
      ? `${command}: ${issues}`
      : error instanceof Error
        ? error.message
        : String(error);
  const next = [...command.split(" ").slice(0, 3), "--help"];
  if (context.workspace) next.push("--workspace", context.workspace);
  return [message, `Next: ${next.map(shellWord).join(" ")}`].join("\n");
}
