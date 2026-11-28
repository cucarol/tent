export type TurnFile = { path: string; nodes: string[] };

export type TurnObservation = {
  checkout: string;
  host: string;
  session: string | null;
  title: string | null;
  followsStop: boolean;
  files: TurnFile[];
  lastMessage?: string;
};

export type Turn = {
  id: string;
  time: string;
  checkout: string;
  host: string | null;
  session: string | null;
  title: string | null;
  files: TurnFile[];
  events: string[];
};

export type TurnDetail = Turn & { lastMessage: string | null; explanation: string | null };
export type TurnSummary = Turn & { hasExplanation: boolean };

export function turnSessionKey(turn: Pick<Turn, "host" | "session">): string | null {
  return turn.host && turn.session ? turn.host + ":" + turn.session : null;
}

export function mergeTurnFiles(before: TurnFile[], after: TurnFile[]): TurnFile[] {
  const files = new Map(before.map(({ path, nodes }) => [path, new Set(nodes)]));
  for (const { path, nodes } of after) {
    const covering = files.get(path) ?? new Set<string>();
    for (const id of nodes) covering.add(id);
    files.set(path, covering);
  }
  return [...files].map(([path, covering]) => ({ path, nodes: [...covering] }));
}
