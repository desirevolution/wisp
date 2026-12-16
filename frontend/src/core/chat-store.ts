import type { ChatState, ChatSummary, LiveMessage } from '../lib/api-types.ts';
import { unreadCount } from './chat-state.js';
import { compareMessages } from './message-order.ts';
import { Store } from './store.ts';

type ChatName = Pick<ChatSummary, 'id' | 'name' | 'type'> & Partial<ChatSummary>;

export class ChatStore extends Store {
  chats: ChatSummary[] = [];
  readonly chatStates = new Map<string, ChatState>();
  readonly knownChats = new Map<string, ChatName>();
  readonly unread = new Map<string, number>();

  replace(rows: ChatSummary[] | null) {
    this.chats = Array.isArray(rows) ? rows : [];
    for (const chat of this.chats) this.knownChats.set(chat.id, chat);
    this.notify();
  }

  remember(option: ChatName) {
    this.knownChats.set(option.id, option);
    this.notify();
  }

  get visibleChats() {
    return this.chats.filter((c) => !this.chatStates.get(c.id)?.closed);
  }

  applyState(next: ChatState) {
    if (!next?.chat_id || !Number.isSafeInteger(next.version)) return false;
    const id = next.chat_id;
    const previous = this.chatStates.get(id);
    if (previous && previous.version >= next.version) return false;
    this.chatStates.set(id, next);
    if (next.closed || Number.isSafeInteger(next.unread_sequence)) {
      const count = unreadCount(next);
      if (count) this.unread.set(id, count);
      else this.unread.delete(id);
    }
    this.notify();
    return true;
  }

  // Local counters only apply before the server provides a read sequence.
  localUnread(id: string, increment = false) {
    const pref = this.chatStates.get(id);
    if (Number.isSafeInteger(pref?.unread_sequence) || pref?.closed) return;
    if (increment) this.unread.set(id, (this.unread.get(id) ?? 0) + 1);
    else if (!this.unread.delete(id)) return;
    this.notify();
  }

  editPreview(id: string, messageId: string, body: string) {
    const chat = this.chats.find((c) => c.id === id);
    if (!chat || chat.last_message_id !== messageId || chat.last_body === body) return;
    chat.last_body = body;
    this.notify();
  }

  preview(message: LiveMessage) {
    const chat = this.chats.find((c) => c.id === message.chat_id);
    if (!chat) return false;
    if (
      chat.last_message_id === message.id ||
      compareMessages(
        { id: chat.last_message_id ?? '', timestamp: chat.last_message_at ?? 0 },
        message,
      ) > 0
    )
      return true;
    chat.last_message_id = message.id;
    chat.last_message_at = message.timestamp;
    chat.last_body = message.body;
    chat.last_type = message.type;
    chat.last_from_me = message.from_me;
    chat.last_sender_name = message.sender_name;
    this.chats.sort((a, b) => (b.last_message_at ?? 0) - (a.last_message_at ?? 0));
    this.notify();
    return true;
  }
}
