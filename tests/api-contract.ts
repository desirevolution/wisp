import type { ChatSummary, Config, MessagePage, ServerEvents } from '../frontend/src/lib/api-types';
import fixture from './fixtures/api-contract.json' with { type: 'json' };

// JSON imports widen string literals. Check the actual read mode before narrowing it.
const mode = fixture.config.readMode;
if (mode !== 'wisp' && mode !== 'devices' && mode !== 'receipts') throw Error('Unknown read mode');
export const contract = {
  ...fixture,
  config: { ...fixture.config, readMode: mode },
} satisfies Pick<ServerEvents, 'message' | 'connection' | 'unread' | 'reaction'> & {
  config: Config;
  chats: ChatSummary[];
  empty: MessagePage;
  messages: MessagePage;
};

// @ts-expect-error Message flags are integers even when reaction flags are boolean.
export const invalidFlag: ServerEvents['message']['from_me'] = false;
// @ts-expect-error Account is nullable but must be present in a connection frame.
export const incomplete: ServerEvents['connection'] = {
  state: 'connected',
  qr: null,
  error: null,
  errorCode: null,
};
