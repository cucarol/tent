
/**
 * @typedef {import("./tree.js").Meta} Meta
 * @typedef {{id?: string, before?: Meta | null, after?: Meta | null}} Change
 * @typedef {{id: string, time: string, changes: Change[]}} HistoryEvent
 * @typedef {"created" | "edited" | "moved" | "renamed" | "deleted"} Kind
 */

export class History {
  /** @param {HistoryEvent[]} events */
  constructor(events) {
    /** @type {HistoryEvent[]} */
    this.events = [];
    /** @type {Map<string, number[]>} */
    this.touches = new Map();
    /** @type {Set<string>} */
    this.ids = new Set();
    for (const event of events) this.push(event);
  }

  /** @param {HistoryEvent} event */
  push(event) {
    if (this.ids.has(event.id)) return false;
    this.ids.add(event.id);
    const index = this.events.push(event) - 1;
    for (const change of event.changes ?? []) {
      if (!change.id) continue;
      const list = this.touches.get(change.id) ?? [];
      list.push(index);
      this.touches.set(change.id, list);
    }
    return true;
  }

  get last() {
    return this.events.length - 1;
  }

  /** @param {string} id */
  indexOf(id) {
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].id === id) return i;
    return -1;
  }

  /** @param {number} index @returns {Meta[]} */
  metasAt(index) {
    /** @type {Map<string, Meta>} */
    const metas = new Map();
    for (let i = 0; i <= index && i < this.events.length; i++)
      for (const change of this.events[i].changes ?? []) {
        if (!change.id) continue;
        if (change.after) metas.set(change.id, change.after);
        else metas.delete(change.id);
      }
    return [...metas.values()];
  }

  /** @param {string} id */
  versionsOf(id) {
    const out = [];
    for (const index of this.touches.get(id) ?? []) {
      const event = this.events[index];
      const change = event.changes.find((c) => c.id === id);
      if (change) out.push({ index, event, change, kind: kindOf(change) });
    }
    return out.reverse();
  }

  changedBetween(/** @type {number} */ from, /** @type {number} */ to = this.last) {
    /** @type {Map<string, {kind: Kind, index: number}>} */
    const out = new Map();
    for (let i = Math.max(0, from + 1); i <= to; i++)
      for (const change of this.events[i].changes ?? []) {
        if (!change.id) continue;
        const kind = kindOf(change);
        out.set(change.id, { kind: out.get(change.id)?.kind === "created" && change.after ? "created" : kind, index: i });
      }
    return out;
  }
}

/** @param {Change} change @returns {Kind} */
export function kindOf({ before, after }) {
  if (!before) return "created";
  if (!after) return "deleted";
  if (before.parent !== after.parent) return "moved";
  if (before.name !== after.name) return "renamed";
  return "edited";
}

/** @param {HistoryEvent} event */
export function tally(event) {
  const n = { created: 0, changed: 0, deleted: 0 };
  for (const change of event.changes ?? []) {
    if (!change.id) continue;
    if (!change.before) n.created++;
    else if (!change.after) n.deleted++;
    else n.changed++;
  }
  return n;
}
