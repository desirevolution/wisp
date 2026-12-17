// Wire types only. SQL-backed REST rows differ from live WhatsApp events.
export interface Config {
  sendEnabled: boolean;
  mirrorOnly: boolean;
  followNewMessages: boolean;
  readMode: 'wisp' | 'devices' | 'receipts';
}
export interface Connection {
  state: string;
  // Installation-specific HMAC of the linked ID. Null until verified.
  account: string | null;
  qr: string | null;
  error: string | null;
  errorCode: string | null;
  syncing?: boolean;
  syncPhase?: string;
  initialBootstrap?: boolean;
}
export interface ChatState {
  chat_id: string;
  closed: boolean;
  mute_until: number;
  draft_revision: number;
  unread_sequence: number;
  read_sequence: number;
  last_incoming_id: string;
  first_unread_id: string;
  version: number;
}
export interface ChatSummary {
  is_self?: boolean;
  self_phone?: string;
  id: string;
  name: string | null;
  type: string;
  last_body: string | null;
  last_type: string | null;
  last_message_at: number | null;
  last_message_id: string | null;
  last_sender_name: string | null;
  last_from_me: number | null;
  mute_until: number;
}
export interface Reaction {
  chat_id: string;
  message_id: string;
  actor_id: string;
  actor_name: string;
  from_me: boolean;
  emoji: string;
  timestamp_ms: number;
}
interface MessageVersion {
  body: string;
  type: string;
  timestamp_ms: number;
  original: boolean;
}
interface MessageFields {
  id: string;
  chat_id: string;
  type: string;
  timestamp: number;
  sender_id: string | null;
  sender_name: string | null;
  // Numeric flags on messages, booleans on quotes and reactions.
  from_me: number;
  has_media: number;
  media_width?: number;
  media_height?: number;
  edited: boolean;
  edited_at: number;
  edit_version: number;
  edit_original_available: boolean;
  edit_history: MessageVersion[] | null;
  deleted: boolean;
  reaction_version: number;
  reactions: Reaction[] | null;
  location?: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
    live: boolean;
  };
  reply?: {
    message_id: string;
    chat_id: string;
    sender_id: string;
    sender_name: string;
    body: string;
    type: string;
    from_me: boolean;
    original_edited: boolean;
    deleted: boolean;
    media_id?: string;
  } | null;
}
export interface LiveMessage extends MessageFields {
  body: string;
  whatsapp_id?: string;
  silent?: boolean;
}
export interface MessageRow extends MessageFields {
  body: string | null;
  whatsapp_id: string | null;
  created_at: number;
  media_id: string | null;
  media_status: string | null;
  media_deferred?: boolean;
  media_mime: string | null;
  media_filename: string | null;
  mime_type: string | null;
  filename: string | null;
}
// The current Go handler serializes an empty timeline as null.
export type MessagePage = MessageRow[] | null;
interface UpdateState {
  current: string;
  latest?: string;
  url?: string;
  checkedAt?: number;
  available: boolean;
  comparable: boolean;
  error?: string;
}
export interface Status {
  version: string;
  whatsapp: Connection;
  update: UpdateState | null;
  chat_states: ChatState[];
  send: { enabled: boolean };
  push: { test_enabled: boolean; available: boolean; subscriptions: number };
}
export interface ServerEvents {
  connection: Connection;
  message: LiveMessage;
  media: {
    chatId: string;
    messageId: string;
    status?: string;
    media?: {
      ID: string;
      Status: string;
      MimeType?: { String: string };
      Filename?: { String: string };
    };
  };
  metadata: { reason?: string; chatId?: string; chat?: string; imported?: number };
  reaction: { chat_id: string; message_id: string; version: number; reactions: Reaction[] | null };
  deletion: { chat_id: string; message_id: string };
  edit: {
    chat_id: string;
    message_id: string;
    body: string;
    type: string;
    edited_at: number;
    edit_version: number;
    edit_history: MessageVersion[] | null;
    original_available: boolean;
  };
  update: UpdateState;
  'chat-state': ChatState;
  unread: ChatState;
  'read-reset': { chat_id: string };
  config: Config;
}
