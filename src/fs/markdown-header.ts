import * as fs from "node:fs/promises";

export async function readMarkdownHeader(filename: string): Promise<string> {
  const handle = await fs.open(filename, "r");
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const chunk = Buffer.alloc(4096);
  const opening = /^(\uFEFF)?---[\t ]*(\r?\n)/;
  const fence = /^---[\t ]*(?:\r?\n|$)/gm;
  let raw = "";
  let openingEnd = -1;
  let searchFrom = 0;
  try {
    while (true) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      const eof = bytesRead === 0;
      raw += decoder.decode(chunk.subarray(0, bytesRead), { stream: !eof });

      if (openingEnd < 0) {
        const match = opening.exec(raw);
        if (match) {
          openingEnd = match[0].length;
          searchFrom = openingEnd;
        } else if (eof || !/^(?:\uFEFF)?(?:-{0,2}|---[\t ]*\r?)$/.test(raw)) {
          return "";
        } else {
          continue;
        }
      }

      fence.lastIndex = searchFrom;
      const closing = fence.exec(raw);
      if (closing) {
        const end = closing.index + closing[0].length;
        // A match at the buffer edge may be a partial CRLF or fence line.
        if (
          eof ||
          closing[0].endsWith("\n") ||
          (end < raw.length && !(raw[end] === "\r" && end === raw.length - 1))
        ) {
          return raw.slice(0, end);
        }
        searchFrom = closing.index;
      } else {
        // Recheck the unfinished line after the next chunk, including a split fence.
        searchFrom =
          Math.max(
            raw.lastIndexOf("\n"),
            raw.lastIndexOf("\r"),
            raw.lastIndexOf("\u2028"),
            raw.lastIndexOf("\u2029"),
            openingEnd - 1,
          ) + 1;
      }
      if (eof) return raw;
    }
  } finally {
    await handle.close();
  }
}
