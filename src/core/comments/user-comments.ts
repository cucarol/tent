import * as z from "zod/v4";
import { isNodeId } from "../base/id.js";
import type { Turn } from "../return/turn-record.js";

const file = z.string().min(1);
const percent = z.int().min(0).max(100);
const line = z.int().min(1);
const commentPlace = z.union([
  z.strictObject({ file }),
  z.strictObject({ file, page: z.int().positive() }),
  z.strictObject({ file, x: percent, y: percent }),
  z
    .strictObject({ file, left: percent, right: percent, top: percent, bottom: percent })
    .refine(({ left, right, top, bottom }) => left < right && top < bottom),
  z.strictObject({ file, at: z.int().min(0) }),
  z.strictObject({ file, first: line, last: line }).refine(({ first, last }) => first <= last),
]);

export type CommentInput = {
  text: string;
} & (
  | { node: string; nodes?: never; quote: string | null; place?: z.infer<typeof commentPlace> }
  | { node?: never; nodes: string[]; quote: null; place: null }
);
export type PendingComment = CommentInput & { id: string };
export type UserComment = PendingComment & {
  time: string;
  filePath?: string;
  picturePath?: string;
  placePicturePath?: string;
  canvasPicturePaths?: string[];
  attachmentPaths?: string[];
};
export type TurnRequestInput = { turn: string; text: string };
export type TurnRequest = TurnRequestInput & { id: string; time: string };

export function requestTurnExplanation({ id, time, files }: Turn): TurnRequestInput {
  const lines = [
    `The user asks what this turn did: ${id}, ${time}`,
    ...files.slice(0, 20).map(({ path }) => "- " + path),
  ];
  if (files.length > 20) lines.push(`- and ${files.length - 20} more`);
  lines.push(
    `Explain it to them with \`tent explain ${id} --message -\`: Markdown on stdin, each Node you mention linked as [name](node-id).`,
  );
  return { turn: id, text: lines.join("\n") };
}

export function parseCommentInput(value: unknown): CommentInput | undefined {
  if (!value || typeof value !== "object") return;
  const { node, nodes, quote = null, text, place } = value as Partial<CommentInput>;
  if ((quote !== null && typeof quote !== "string") || typeof text !== "string" || !text.trim())
    return;
  if (nodes !== undefined) {
    if (
      node !== undefined ||
      quote !== null ||
      place != null ||
      !Array.isArray(nodes) ||
      nodes.length < 2 ||
      !nodes.every((id) => typeof id === "string" && isNodeId(id)) ||
      new Set(nodes).size !== nodes.length
    )
      return;
    return { nodes, quote, text, place: null };
  }
  if (typeof node !== "string" || !isNodeId(node)) return;
  if (place == null) return { node, quote, text };
  const parsed = commentPlace.safeParse(place);
  if (!parsed.success) return;
  if ("first" in parsed.data !== (quote !== null)) return;
  return { node, quote, text, place: parsed.data };
}

export function pendingComment({
  time: _time,
  filePath: _filePath,
  picturePath: _picturePath,
  placePicturePath: _placePicturePath,
  canvasPicturePaths: _canvasPicturePaths,
  attachmentPaths: _attachmentPaths,
  ...comment
}: UserComment): PendingComment {
  return comment;
}

export function commentNodeIds(comment: CommentInput): readonly string[] {
  return comment.nodes ?? [comment.node];
}

export type CommentTarget = { name: string; type: string; path: string };

export function formatUserComment(
  comment: UserComment,
  targets: ReadonlyMap<string, CommentTarget>,
): string {
  const describe = (id: string) => {
    const { name, type, path } = targets.get(id)!;
    return `${name} (${type}): ${path}`;
  };
  const lines = comment.nodes
    ? ["On these Nodes:", ...comment.nodes.map((id) => "- " + describe(id))]
    : ["On " + describe(comment.node)];
  const { place, filePath, picturePath, placePicturePath, canvasPicturePaths, attachmentPaths } =
    comment;
  if (place && filePath) {
    lines.push("> " + filePath + placeDescription(place));
    if (placePicturePath) {
      const description =
        "left" in place
          ? "that area"
          : "x" in place
            ? "the image around that point, with the point marked"
            : "the frame at that time";
      lines.push(`> ${placePicturePath}: ${description}`);
    }
  }
  if (picturePath) lines.push(`> ${picturePath}: this part of the page, with what the user drew`);
  for (const picture of canvasPicturePaths ?? [])
    lines.push(`> ${picture}: a picture the user put on the page`);
  if (comment.quote !== null)
    lines.push(...comment.quote.split(/\r\n|\n|\r/).map((line) => "> " + line));
  for (const attachment of attachmentPaths ?? [])
    lines.push(`> ${attachment}: a picture the user attached`);
  lines.push(comment.text);
  return lines.join("\n");
}

function placeDescription(place: NonNullable<CommentInput["place"]>): string {
  if ("page" in place) return `, page ${place.page}`;
  if ("x" in place) return `: the point ${place.x}% across, ${place.y}% down`;
  if ("left" in place)
    return `: the area ${place.left}%–${place.right}% across, ${place.top}%–${place.bottom}% down`;
  if ("at" in place) {
    const hours = Math.floor(place.at / 3600);
    const minutes = String(Math.floor(place.at / 60) % 60).padStart(2, "0");
    const seconds = String(place.at % 60).padStart(2, "0");
    return `: at ${hours}:${minutes}:${seconds}`;
  }
  if ("first" in place)
    return place.first === place.last
      ? `, line ${place.first}:`
      : `, lines ${place.first}–${place.last}:`;
  return "";
}

export function formatCommentsBlock(comments: string[]): string {
  return comments.length
    ? [
        "The user left these comments on the graph:",
        ...comments,
        "Do what each asks: correct the Node or the work, and tell the user what you did.",
      ].join("\n\n")
    : "";
}
