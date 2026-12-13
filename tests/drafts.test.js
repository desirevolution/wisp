import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../frontend/src/core/drafts.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
  };
}

// Two tabs load the storage snapshot at startup; neither may clobber the
// drafts the other tab saved afterwards.
test('drafts survive concurrent tabs', () => {
  const storage = fakeStorage();
  const tabA = createDrafts({ storage });
  const tabB = createDrafts({ storage });
  tabA.update('chat-a', { text: 'draft A' });
  tabB.update('chat-b', { text: 'draft B' });
  const final = JSON.parse(storage.getItem('wisp.drafts.v1'));
  assert.equal(final['chat-a'].text, 'draft A');
  assert.equal(final['chat-b'].text, 'draft B');
});

test('clearing a draft keeps other chats', () => {
  const storage = fakeStorage();
  const drafts = createDrafts({ storage });
  drafts.update('chat-a', { text: 'draft A' });
  drafts.update('chat-b', { text: 'draft B' });
  drafts.update('chat-a', { text: '' });
  const final = JSON.parse(storage.getItem('wisp.drafts.v1'));
  assert.equal(final['chat-a'], undefined);
  assert.equal(final['chat-b'].text, 'draft B');
});
