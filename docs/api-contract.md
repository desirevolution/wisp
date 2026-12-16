# Wisp interfaces — 1.0

The HTTP/SSE endpoints below serve the embedded frontend. They are internal
interfaces rather than a stable public REST API. The documented MQTT message
payload and deployment options are the integration contract for 1.0.

Endpoints used by the embedded frontend:

- `GET /health`
- `GET /api/status`
- `GET|POST /api/config`
- `GET /api/chats`
- `GET /api/chats/:id/messages?limit=&beforeTs=&beforeId=`
- `GET /api/chats/:id/messages/:messageId/context`
- `POST /api/chats/:id/send`
- `POST /api/chats/:id/send-image`
- `GET /api/chats/:id/media`
- `GET /api/chats/:id/links`
- `GET /api/search`
- `GET /api/media/:id`
- `POST /api/media/message/:messageId/retry`
- `GET /api/events` (SSE)
- `POST /api/whatsapp/reconnect`
- `POST /api/whatsapp/logout`
- `GET /api/push/public-key`
- `POST|DELETE /api/push/subscribe`

Runtime user preferences are persisted in `wisp.db`. Deployment paths, limits,
mirror-only mode and MQTT remain CLI/environment policy.
`POST` endpoints reject requests whose `Origin` does not match the request host
(or `X-Forwarded-Host` when set) or whose `Sec-Fetch-Site` is `cross-site`;
tools without these headers are unaffected. Responses from `GET /api/media/:id`
carry `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`,
so contact-supplied media can never execute script on the Wisp origin.

MQTT message payload:

```json
{
  "chatName": "Family",
  "senderName": "Max",
  "isGroup": true,
  "text": "Image",
  "body": "",
  "type": "image",
  "hasMedia": true,
  "messageId": "3EB0EXAMPLE",
  "chatId": "family@g.us",
  "timestamp": 1792692000
}
```

Messages are published on `<topicPrefix>/message` with QoS 1, not retained.
`type` uses Wisp's message kinds (`chat`, `image`, `video`, `audio`, `ptt`,
`document`, `sticker`; `gif` is also recognized by the fallback formatter).
`hasMedia` indicates a media attachment, not a completed download.
`messageId` and `chatId` identify the message and chat; `timestamp` is the original
message timestamp in Unix seconds. Use the IDs to recognize possible QoS 1 retries.

`body` is the unmodified stored message text/caption (or a document filename when
that is the stored body). `text` retains that exact value when nonblank. Otherwise
it contains an English fallback: `Image`, `Video`, `Audio`, `Voice message`,
`Document`, `Sticker`, `GIF`, or `Message`. Thus a captionless image no longer
produces an empty `text`; consumers needing the original empty caption should
read `body`. Node-RED can use `type` for localized wording or media-specific routing.

Events use the initial live metadata and do not wait for a download. They contain
no binary content or media download URLs. Existing chat/sender fields, captioned
messages, plain text and topic/QoS remain compatible. Outgoing and muted messages
remain excluded; offline handling is described in [operations](operations.md#mqtt-connection-and-delivery-diagnostics).

The gallery endpoints only expose media that is already `ready` and locally
available. Historical media downloads are lazy and may emit media updates over
SSE.

## Replies and reactions

`POST /api/chats/:id/send` accepts `{"text":"Reply text","reply_to":"message-id"}`.
Omit `reply_to` for a normal text message. Targets must belong to that chat.
Message rows and live message events include optional `reply` with `message_id`,
`chat_id`, `sender_id`, `sender_name`, `from_me`, `body` and `type`.
Original protobuf and transport metadata remain private server-side fields.

- `GET /api/chats/:id/messages/:messageId/reactions` returns the current state.
- `POST /api/chats/:id/messages/:messageId/reactions` accepts `{"emoji":"👍"}`.
  Empty string removes your reaction. Only the shared composer subset is accepted
  for creation/replacement. A successful response follows the provider acknowledgement.
- `GET /api/chats/:id/reactions?message_id=a&message_id=b` returns states for up to
  200 targets, used to reconcile after reconnect.

Reaction states contain `chat_id`, `message_id`, `version`, and `reactions`.
Each reaction exposes actor ID/name, ownership, emoji and millisecond timestamp.
Message rows expose `reactions` and `reaction_version`. The dedicated SSE event
`reaction` carries a full state snapshot. Clients ignore lower versions and replace
rather than append state; removals therefore work without a separate client event.
Reactions do not emit ordinary message events, push or MQTT notifications.
Mirror-only mode rejects send operations. Invalid actions return 400, policy
rejection 403, and provider send failures 502. The existing message-context endpoint
is local-only; missing originals return 404.

## Deletions (0.15.2)

Message rows and quote objects expose `deleted` (boolean). Retained body/raw/media
are preserved. `GET /api/chats/:id/deletions` lists known deletion markers for the
chat; the `deletion` SSE event carries `chat_id`, `message_id` and `timestamp`.
Clients mark originals and quote references, reconcile after reconnect, and never
interpret this event as an incoming message. Reply/reaction sending to a deleted
target is rejected. Missing original rows have type `deleted` until recovered.

## Received edits (0.16.0)

Message rows expose `edited`, `edited_at` (milliseconds), `edit_version`,
`edit_history`, and `edit_original_available`. Each historical snapshot contains
`body`, `type`, `timestamp_ms`, and `original` (the first stored baseline).
Raw edit payloads and mention metadata remain private. The latest text is in `body`;
message ID, send timestamp and media identity do not change.

`GET /api/chats/:id/edits?message_id=a&message_id=b` returns up to 200 states.
Each state contains `chat_id`, `message_id`, `body`, `edited_at`, `edit_version`,
`edit_history`, and `original_available`. The SSE event `edit` carries the same state.
An unknown target may have an edit state before its original row arrives; clients
should not invent a new message from that event. Revisions grow when a previously
unseen edit or original baseline is retained, including late older edits.

Clients ignore lower revisions, update cached bodies and previews without reordering
chats, and reconcile loaded messages plus quote target IDs after reconnect. No send,
unread, push, MQTT or follow-new-chat behavior is triggered by an edit event.
Quote `original_edited` flags a received edit later than the parent reply's timestamp;
quote `body` remains the received snapshot. Incoming edits are supported for text and
image/video/document captions; no API for creating edits is introduced.

## Image sending

`POST /api/chats/:id/send-image` accepts multipart `image` (one PNG/JPEG), optional
`caption` and optional `reply_to`. Limits: 10 MiB and 20 megapixels, caption up to
4,000 characters. Actual bytes are validated; filenames/MIME declarations are not
trusted. Returns `{ "ok": true, "id": "..." }` after provider acknowledgement.
Mirror-only mode returns 403; invalid images/actions return 400, excessive request
size 413 and upstream failures 502. The successful image is persisted/cached and
published through the normal own-message/media events.

`GET /api/status` includes the running `version` for technical diagnosis. This is
not proof of WhatsApp connectivity; `/health` returns 503 until WhatsApp is
connected and the database is healthy.

## Media layout dimensions

Message rows (including context/search results where applicable) and live `message`
events expose optional positive `media_width` and `media_height` values from the
original WhatsApp image, video or sticker metadata. Retained descriptors also
support previously stored messages without changing the database schema.
Missing or invalid metadata leaves the fields absent. Raw descriptors and keys
remain private; the API does not fetch image bytes to determine layout.

## Runtime version and release updates

`GET /api/status` exposes the build's `version` and cached `update` state:
`current`, optional `latest`/`url`/`checkedAt`/`error`, and `available`/`comparable`.
`checkedAt` is Unix milliseconds for the latest completed check attempt.
The response is not cached by the browser. A new `update` SSE event carries the
same cached state when the backend check completes. Reading status or opening
Settings does not trigger a GitHub request. Development versions are not
comparable to stable releases. On errors, retain the last known release while
showing that the latest check was unavailable.


## Wisp chat visibility and mute state

- `GET /api/chats` excludes closed conversations and includes `mute_until` on
  each visible chat. `GET /api/search` excludes closed chats and their messages.
- `GET /api/chat-options?q=...` returns stored chats (including closed ones) and
  locally synchronized WhatsApp contacts, filtered by name or ID. Each option
  has `id`, `name`, `type`, `closed`, `mute_until`, and `contact`. This endpoint
  does not request the device address-book permission or create WhatsApp groups.
- `POST /api/chats/{id}/state` accepts `{"action":"close"}`,
  `{"action":"open"}`, or `{"action":"mute","mute_for":"8h"}`.
  Supported durations: `8h`, `1w`, `forever`, `off` (unmute).
  Opening accepts an existing Wisp chat or a contact known to the linked account.
- A successful action returns and broadcasts a `chat-state` SSE object:
  `chat_id`, `closed`, `mute_until`, `draft_revision`, `version`.
  Deadlines use Unix seconds; `-1` means indefinite and `0` unmuted. Each close
  increments `draft_revision`; all changes monotonically increment `version`.
- `GET /api/status` includes `chat_states`, the current saved states, so clients
  can invalidate stale offline drafts and recover from disconnected SSE streams.
  Clients ignore older state versions and clear local drafts only when the
  server's draft revision is newer than their acknowledged revision.
- Internal `message` SSE events include `silent: true` if the chat was muted
  when the live message was published. UI synchronization continues. Push/MQTT
  must suppress these messages even if a queue outlives the mute deadline.

These settings are stored under reserved `chat-state:` keys in the existing
`app_config` table. Schema 150 is retained; no database reset is needed.


## Optimistic sending and retries

Text and image send endpoints accept optional `X-Wisp-Message-ID` (`3EB0` plus
18 uppercase hex digits). The client uses that ID for its pending row and reuses
it for an explicit retry. A matching stored outgoing message is returned without
a second transport send; conflicting reuse is rejected. Requests without the
header remain compatible. `{ok:true,id}` means WhatsApp acknowledged the send,
not that the recipient received or read it. See [outbox.md](outbox.md).


## WhatsApp read synchronization

`GET /api/config` includes `readMode`: `wisp` (default), `devices`, or `receipts`.
`POST /api/config` accepts the same enum; invalid values return 400. The setting
is shared by all Wisp clients; a `config` SSE event refreshes connected settings.
`POST /api/chats/:id/read` accepts `through_sequence` plus optional
`last_message_id`, the latest confirmed loaded timeline boundary. The ID must
belong to the chat and cannot reference a newer unread sequence than the supplied
snapshot; invalid boundaries return 400 without changing read state. The boundary
may be your own message. With a new explicit boundary, device sync is queued even
when the Wisp unread count is already zero or history has no unread index. Without
a boundary the legacy sequence-only behavior remains supported. New incoming
receipts use the observed unread range and the most recent known incoming message
at or before the boundary; whole-chat app-state uses the exact boundary and its
actual sender/FromMe metadata. Outgoing messages never get sender read receipts.
The endpoint returns Wisp state immediately, without waiting for WhatsApp. A 200
response acknowledges Wisp state, not successful WhatsApp delivery. Failed jobs
are persisted for retry; changing modes cancels pending jobs from the old mode.
Pending and confirmed explicit boundaries suppress duplicate sends across tabs
and restarts. A remote mark-as-unread invalidates the stored confirmation and
emits `read-reset` with `{"chat_id":"…"}`. This event clears only the local
deduplication entry. It does not generate a read request by itself.
Incoming own-device reads publish `unread` events and never queue receipts again.
Closing a chat and loading the overview do not send WhatsApp read receipts.


The timeline and message-context responses may include a `location` object with
`latitude`, `longitude`, optional `name` and `address`, and a `live` boolean.
A live location represents the first point Wisp received for that message.
Use `GET /api/search?q=...&chat=...` to limit message results to one chat.

## R2 P5 account binding and recovery

While connected, `GET /api/status` exposes an opaque 64-character lowercase hex
identifier in `whatsapp.account`. The SSE connection payload uses the same
field. The identifier is an HMAC of the WhatsApp user ID under a random key in
the installation database. It can change if the database is replaced.

For text sends, image sends and reactions the embedded client must supply
`X-Wisp-Account` with that exact identifier. The server checks it immediately
before dispatch and rejects an unknown or mismatched account with HTTP 409.
Read acknowledgements from the browser also carry the header. This check
prevents an old tab from sending against a different account. Authentication
remains the responsibility of the reverse proxy. Deploy the client and server
together and refresh any old open tabs.

A history page may contain fewer rows than requested. Continue with the first
row's `beforeTs` and `beforeId`. With `localOnly=1`, an empty page indicates
the local boundary. A remote history request without a usable local page
returns HTTP 503 for temporary unavailability or HTTP 504 for a timeout.
If the SSE queue overflows, the browser reconnects and pages backwards from
the newest messages until it confirms overlap with a previous REST snapshot.
