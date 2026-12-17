import type { LiveMessage, MessageRow, ServerEvents } from '../lib/api-types.ts';
import { compareMessages } from './message-order.ts';
import { Store } from './store.ts';

type Message = (LiveMessage | MessageRow) &
  Partial<Pick<MessageRow, 'media_status' | 'media_id' | 'filename' | 'mime_type'>>;
type Changes = {
  edit?: ServerEvents['edit'];
  reaction?: ServerEvents['reaction'];
  deleted?: boolean;
  media?: ServerEvents['media'];
};
const key = (chat: string, id: string) => JSON.stringify([chat, id]);
const ttl = 15 * 60 * 1000;

// A timeline is the per-chat subscription boundary. Only the map owns rows.
class Timeline extends Store {
  readonly byId = new Map<string, Message>();
  hasOlder = false;
  latest = false;
  boundary: string | undefined;
  uncertain = false;
  inactiveAt: number | null = null;
  #sorted: Message[] | undefined;
  get rows(): readonly Message[] {
    this.#sorted ??= Array.from(this.byId.values()).sort(compareMessages);
    return this.#sorted;
  }
  changed() {
    this.#sorted = undefined;
    this.notify();
  }
  // Only prune rows present when the request started. Live arrivals may be newer.
  rebuild(rows: readonly Message[], baseline: readonly string[]) {
    const keep = new Set(rows.map((row) => row.id));
    for (const id of baseline) if (!keep.has(id)) this.byId.delete(id);
    this.hasOlder = true;
    this.changed();
  }

  trim(limit: number) {
    if (this.byId.size <= limit) return;
    for (const row of this.rows.slice(0, -limit)) this.byId.delete(row.id);
    this.hasOlder = true;
    this.changed();
  }
}

function apply(m: Message, changes: Changes): Message {
  let next = m;
  const { edit, reaction, deleted, media } = changes;
  if (edit?.edited_at && edit.edit_version > (m.edit_version ?? 0)) {
    next = {
      ...next,
      edited: true,
      body: edit.body,
      edited_at: edit.edited_at,
      edit_version: edit.edit_version,
      edit_history: edit.edit_history ?? [],
      edit_original_available: edit.original_available,
    };
  }
  if (reaction && reaction.version >= (m.reaction_version ?? 0)) {
    next = { ...next, reaction_version: reaction.version, reactions: reaction.reactions ?? [] };
  }
  if (deleted && !next.deleted) next = { ...next, deleted: true };
  if (media) {
    const data = media.media;
    next = {
      ...next,
      media_id: data?.ID || next.media_id || m.id,
      media_status: data?.Status || media.status || 'ready',
      mime_type: data?.MimeType?.String || next.mime_type || null,
      filename: data?.Filename?.String || next.filename || null,
    };
  }
  return next;
}

function combine(old: Message | undefined, row: Message): Message {
  if (!old) return row;
  let next: Message = { ...old, ...row };
  if (old.deleted) next.deleted = true;
  if (old.edited && (old.edit_version ?? 0) >= (row.edit_version ?? 0)) {
    next = {
      ...next,
      body: old.body ?? '',
      edited: true,
      edited_at: old.edited_at,
      edit_version: old.edit_version,
      edit_history: old.edit_history,
      edit_original_available: old.edit_original_available,
    };
  }
  if ((old.reaction_version ?? 0) > (row.reaction_version ?? 0)) {
    next.reactions = old.reactions;
    next.reaction_version = old.reaction_version;
  }
  if (old.media_status === 'ready' && row.media_status !== 'ready') {
    next = {
      ...next,
      media_status: 'ready',
      media_id: old.media_id ?? old.id,
      filename: old.filename ?? null,
      mime_type: old.mime_type ?? null,
    };
  }
  if (old.reply && next.reply && old.reply.message_id === next.reply.message_id) {
    next.reply = {
      ...next.reply,
      deleted: old.reply.deleted || next.reply.deleted,
      original_edited: old.reply.original_edited || next.reply.original_edited,
    };
  }
  return next;
}

export class MessageStore {
  #cache = new Map<string, Timeline>();
  #early = new Map<string, Changes>();
  #seen = new Set<string>();
  #now: () => number;
  constructor(now = Date.now) {
    this.#now = now;
  }

  // Unopened chats have no timeline. Keep only IDs to suppress repeated
  // unread increments and mirror navigation even after a chat was evicted.
  firstLive(chat: string, id: string) {
    const k = key(chat, id);
    if (this.#seen.has(k)) return false;
    this.#seen.add(k);
    if (this.#seen.size > 500) {
      const oldest = this.#seen.values().next();
      if (!oldest.done) this.#seen.delete(oldest.value);
    }
    return true;
  }

  #expire() {
    const now = this.#now();
    for (const [id, t] of this.#cache)
      if (t.inactiveAt !== null && now - t.inactiveAt >= ttl) this.#cache.delete(id);
  }
  get(chat: string) {
    return this.#cache.get(chat);
  }
  open(chat: string, reset = false) {
    this.#expire();
    const prior = this.#cache.get(chat);
    const timeline = (!reset && prior) || new Timeline();
    timeline.inactiveAt = null;
    this.#cache.delete(chat);
    this.#cache.set(chat, timeline);
    for (const [id] of this.#cache) {
      if (this.#cache.size <= 10) break;
      this.#cache.delete(id);
    }
    return timeline;
  }
  invalidateInactive() {
    for (const [id, t] of this.#cache) if (t.inactiveAt !== null) this.#cache.delete(id);
  }
  leave(chat: string) {
    this.#expire();
    const t = this.get(chat);
    if (!t) return;
    // A search or quote context alone is not a current preview.
    if (!t.latest || t.uncertain || !t.byId.size) {
      this.#cache.delete(chat);
      return;
    }
    t.trim(50);
    t.inactiveAt = this.#now();
  }

  #quote(m: Message) {
    const q = m.reply;
    if (!q) return m;
    const chat = q.chat_id || m.chat_id;
    const original = this.get(chat)?.byId.get(q.message_id);
    const early = this.#early.get(key(chat, q.message_id));
    const deleted = q.deleted || original?.deleted || early?.deleted || false;
    const edited =
      q.original_edited ||
      Math.max(original?.edited_at ?? 0, early?.edit?.edited_at ?? 0) > m.timestamp * 1000;
    if (!deleted && !edited) return m;
    return { ...m, reply: { ...q, deleted, original_edited: edited } };
  }

  merge(chat: string, rows: readonly Message[]) {
    this.#expire();
    const t = this.get(chat);
    if (!t) return;
    const affected = new Set<string>();
    for (const row of rows) {
      if (row.chat_id !== chat || !row.id) continue;
      const k = key(chat, row.id);
      const pending = this.#early.get(k);
      let next = combine(t.byId.get(row.id), row);
      if (pending) {
        next = apply(next, pending);
        this.#early.delete(k);
      }
      t.byId.set(row.id, next);
      if (next.edited || next.deleted) affected.add(row.id);
    }
    for (const row of rows) {
      const current = t.byId.get(row.id);
      if (current?.reply) t.byId.set(row.id, this.#quote(current));
    }
    if (affected.size) this.#refreshQuotes(chat, affected);
    t.changed();
    if (t.inactiveAt !== null) t.trim(50);
  }

  #refreshQuotes(chat: string, ids: Set<string>) {
    for (const t of this.#cache.values()) {
      let changed = false;
      for (const m of t.byId.values()) {
        if (!m.reply || !ids.has(m.reply.message_id) || (m.reply.chat_id || m.chat_id) !== chat)
          continue;
        const next = this.#quote(m);
        if (next !== m) {
          t.byId.set(m.id, next);
          changed = true;
        }
      }
      if (changed) t.changed();
    }
  }

  change(chat: string, id: string, patch: Changes) {
    this.#expire();
    const t = this.get(chat);
    const old = t?.byId.get(id);
    if (t && old) {
      const updated = apply(old, patch);
      if (updated === old) return false;
      t.byId.set(id, updated);
      t.changed();
    } else {
      const k = key(chat, id);
      const prev = this.#early.get(k);
      if (patch.edit && prev?.edit && prev.edit.edit_version >= patch.edit.edit_version)
        return false;
      if (patch.reaction && prev?.reaction && prev.reaction.version > patch.reaction.version)
        return false;
      this.#early.delete(k);
      this.#early.set(k, { ...prev, ...patch });
      for (const first of this.#early.keys()) {
        if (this.#early.size <= 500) break;
        this.#early.delete(first);
      }
    }
    if (patch.edit || patch.deleted) this.#refreshQuotes(chat, new Set([id]));
    return true;
  }
}
