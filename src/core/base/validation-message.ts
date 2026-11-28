type NextCommand = {
  args: readonly string[];
  inWorkspace?: boolean;
  before?: string;
  after?: string;
};

export class CommandDiagnostic extends Error {
  constructor(
    message: string,
    readonly next?: string | NextCommand,
  ) {
    super(message);
  }
}

export function shellWord(value: string): string {
  if (/^[a-z0-9_./:\\-]+$/i.test(value) && (process.platform === "win32" || !value.includes("\\")))
    return value;
  return process.platform === "win32"
    ? `'${value.replaceAll("'", "''")}'`
    : `'${value.replaceAll("'", `'"'"'`)}'`;
}

export function validationIssueText(
  error: unknown,
  prefix: readonly string[] = [],
): string | undefined {
  if (!(error instanceof Error) || error.name !== "ZodError") return undefined;
  const issues = (error as { issues?: unknown }).issues;
  if (!Array.isArray(issues) || issues.length === 0) return undefined;
  return issues
    .map((issue: { path?: readonly PropertyKey[]; message?: string }) => {
      const field = issue.path?.length ? issuePath([...prefix, ...issue.path]) : "";
      const message = issue.message ?? "Invalid value";
      return field ? `${field}: ${message}` : message;
    })
    .join("; ");
}

function issuePath(path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (text, key) =>
      typeof key === "number" ? `${text}[${key}]` : text ? `${text}.${String(key)}` : String(key),
    "",
  );
}
