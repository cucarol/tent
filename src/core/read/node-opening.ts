export function nodeOpening(body: string): string {
  const paragraph = body
    .trimStart()
    .split(/\r?\n[^\S\r\n]*\r?\n/, 1)[0]!
    .trimEnd()
    .replace(/\r?\n/g, " ");
  const characters = [...paragraph];
  return characters.length > 200 ? characters.slice(0, 200).join("") + "…" : paragraph;
}
