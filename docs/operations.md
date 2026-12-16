# Operations

## Deployment and access

Docker Compose on Linux amd64/arm64 is the 1.0 target. The source Compose file
builds the image; `compose.image.yml` uses the owner's published `WISP_IMAGE` tag.
Use one Compose file consistently for all operational commands below (add
`-f compose.image.yml` when running a published image).

Wisp has no built-in authentication. The host port is loopback-only by default.
For other clients, put HTTPS and your own authentication proxy in front of it.
Write requests from a browser on another site are rejected by the `Origin` and
`Sec-Fetch-Site` checks. If your proxy rewrites the `Host` header, also forward
the original one as `X-Forwarded-Host`, otherwise same-origin requests may be
rejected as cross-site.
Keep `/api/events` SSE connections streaming and allow up to 10 MiB plus multipart
overhead for image requests. The image-upload operation allows 90 seconds.

A proxy running on the host reaches `127.0.0.1:8080`. A proxy in Docker should
share a network with Wisp and reach `wisp:8080`. In that arrangement remove the
host `ports` mapping and attach your existing proxy network in your deployment's
Compose override. Do not assume a container can reach another container through
its own `127.0.0.1`.

The data directory must be writable by PUID/PGID. Wisp runs without root, with a
read-only container root filesystem and `/tmp` in tmpfs. Do not add an automatic
restart policy based solely on `/health`: it returns 503 during pairing or a
WhatsApp disconnection, which is not necessarily a crashed HTTP process.

## Upgrade

1. Stop Wisp and take a complete backup as below.
2. Keep that backup outside the data directory.
3. For source builds: replace the application source, preserving `.env` and `data/`,
   then run `docker compose up -d --build`.
4. For a published image: change `WISP_IMAGE` to an exact release tag, then run
   `docker compose -f compose.image.yml pull` and
   `docker compose -f compose.image.yml up -d`.
5. Check startup logs and open the app. Confirm a stored chat/media item remains
   available and a new incoming message arrives.
6. Reopen Wisp on each device so the service worker and push subscription refresh.

Never run two instances against the same SQLite/session directory. Do not delete
or reset databases to make an upgrade error disappear.

The storage schema is independent of the app version. This release keeps schema
150, so an existing 0.15–0.17 database of that schema can open unchanged. Earlier
incompatible development schemas have no promised migration. If you choose a
fresh installation, point Compose at a new empty data directory and retain the
old complete directory as backup; expect to pair again. No automatic pre-1.0
conversion or destructive reset is performed.

## Consistent filesystem backup

Run from the directory containing Compose and `data/`. Ensure enough disk space.

```sh
(
  set -e
  umask 077
  mkdir -p backups
  docker compose stop wisp
  tar -czf "backups/wisp-$(date +%Y%m%d-%H%M%S).tar.gz" data
  docker compose start wisp
)
```

If the backup command fails, Wisp remains stopped; resolve the backup failure
before upgrading, or explicitly start the old version again.

The archive must include `wisp.db*`, `whatsmeow.db*` and `media/`. SQLite WAL/SHM
files, if present, belong with their database. The backup contains private
messages, linked-device credentials and push keys; keep it protected.

## Restore or roll back

Stop Wisp. Preserve the current data directory under another name before
extracting a backup; restore the entire snapshot, not one database in isolation.
Use the application version that matches that backup, verify ownership for
PUID/PGID, and start Wisp again. For example, with a chosen backup filename:

```sh
docker compose stop wisp
mv data "data-before-restore-$(date +%Y%m%d-%H%M%S)"
tar -xzf backups/CHOSEN-BACKUP.tar.gz
# Select the image/source version belonging to this snapshot, then start it.
```

Re-linking may still be necessary if WhatsApp revoked the restored device session.
Push subscriptions can need re-enabling when the restored keys differ from those
on a browser. A rollback after a future schema migration requires the matching
full backup; older application versions must not rewrite a newer schema.

## Diagnostics

```sh
docker compose logs --tail=200 wisp
```

The owner controls log retention. The provided Compose file rotates stdout/stderr
at 10 MiB per file, three files. There is no diagnostic table or additional UI.

New push diagnostics use a short hash of the subscription endpoint as `device`.
The same endpoint has the same hash; it is not a hardware identifier and changes
when a subscription is replaced. `provider` contains only its host name.
`message` is a technical WhatsApp ID, not the message body. Endpoint paths,
subscription keys, VAPID secrets and payload text are not included in those logs.
Upstream libraries and older media diagnostics may still include technical IDs
or error details; review logs before sharing them and keep debug logging disabled.

`event=accepted` proves only push-provider acceptance. It does not prove browser
receipt or OS display. `expired` means the dead endpoint is removed. `failed`
shows HTTP status, attempt, duration and whether a network error occurred;
`retry_stopped` explains a provider rate-limit wait beyond the bounded retry window.

## Windows binary and the web root

The executable serves the embedded frontend; no adjacent frontend folder is
required. A fresh request should return HTTP 200 and HTML:

```powershell
curl.exe -i http://127.0.0.1:8080/
```

Older builds could fail embedded asset lookup on Windows by treating URL paths
as native filesystem paths, then redirect repeatedly to `./`. The current build
uses URL path rules on all operating systems and a non-redirecting SPA fallback.
An actual 304 response is conditional-cache validation; it differs from a 301/302
redirect with a Location header. Keep the full response headers when diagnosing
a remaining problem.

## MQTT connection and delivery diagnostics

`GET /api/health` includes a `mqtt` object. Its `connected` field reads the live
MQTT transport state rather than a cached callback flag. The endpoint's overall
HTTP health result still describes WhatsApp and SQLite; inspect `mqtt.connected`
separately when monitoring MQTT.

MQTT diagnostics expose:

| Field | Meaning |
| --- | --- |
| `enabled`, `connected`, `broker`, `topicPrefix` | Configuration and live connection state. |
| `published` | Publications acknowledged by the broker, including status updates. Not proof that a downstream subscriber processed them. |
| `publish_errors` | Publish failures or missing acknowledgments before the deadline. |
| `skipped_offline` | Eligible message events skipped because MQTT was offline. Muted and outgoing messages do not increase it. |
| `reconnect_attempts` | Reconnection attempts after a previously open connection was lost. |
| `last_connected_at`, `last_disconnected_at`, `last_published_at` | UTC timestamps in RFC 3339 format. |
| `last_error` | Most recent reported error; cleared on successful connection. |

Counters are in memory and reset when Wisp restarts. Message text is not logged.
Use container logs containing `[mqtt]`: `connect_attempt`, `connect_failed`,
`connected`, `connection_lost`, `published`, `publish_failed`, `message_skipped`
and `restart_stopped_client` identify connection and delivery stages. Configured
passwords are redacted from connection error messages.

Initial connection failures retry every five seconds. Following connection loss,
Paho reconnects with a maximum 30-second retry interval. Keepalive is 20 seconds,
ping timeout five seconds, and connect/write timeouts five seconds. QoS 1 publish
acknowledgments have a ten-second deadline. If a connected peer stops
acknowledging publications, Wisp disconnects that session; a five-second watchdog
recreates clients that have stopped reconnecting. A delayed callback from an old
connection cannot block publications on a live connection or change a replacement
client's state.

The internal MQTT event subscriptions buffer message bursts without the old
64-event drop limit. This is an in-memory buffer, not a durable MQTT outbox.
Events processed while MQTT is offline are counted and skipped, including during
startup. Already submitted QoS 1 messages may be retried by the MQTT library while
it reconnects, so downstream consumers should tolerate duplicate delivery.
Timeouts, client replacement and process restarts do not guarantee replay of
unconfirmed messages. Chat mute and closed-chat behavior remain unchanged.

Run `go test -race ./internal/mqttsvc` for local TCP broker protocol tests covering
startup without a broker, broker restart, a silent peer detected by keepalive,
missing PUBACK recovery, 200-message bursts, callback ordering and shutdown during
connection retries. These tests contact only loopback and send no real WhatsApp
messages or production MQTT events.


MQTT's per-client in-memory protocol store keeps encoded packet snapshots. Each
reconnect reader receives a separate packet, avoiding Paho's shared-pointer race
between setting the retransmit DUP flag and writing a packet. This remains an
in-memory store, not a persistent replay queue.


## WhatsApp read synchronization diagnostics

If a native WhatsApp client still shows a chat as unread with **Sync my devices**,
update Wisp and reopen that chat in the visible app. Earlier versions skipped
native synchronization when Wisp's own unread count was already zero, for imported
history and for own-only chats. The read request now carries the latest confirmed
loaded message ID, preserving whether that boundary was sent by you. Deleted
message stubs can bound the chat update but do not receive sender read receipts.

Normal container logs report failures and recovery. The two routine events below use Go slog debug level and are silent by default.

- `event=read_acknowledged mode=devices ... explicit_boundary=true`: Wisp accepted
  the foreground chat's read snapshot, even when `through=0`.
- `event=sent`: the queued WhatsMeow operations completed. This is not a receipt
  proving that a particular native client has updated its badge.
- `event=send_failed`: the error identifies either the chat-read boundary patch
  or the read receipt. The job remains queued and is retried after reconnection
  or on the periodic worker tick.

Requests for an unchanged boundary are suppressed during ordinary rendering.
Reopening an unchanged chat reuses the successful boundary. A browser reload
may submit the same HTTP request again. SQLite suppresses another WhatsApp job
for the same chat, mode, WhatsApp message ID and sequence. A new own message can
advance the ID without changing the sequence. A remote unread action invalidates
the marker and tells connected clients to forget the matching browser entry.
Changing the mode or unlinking clears queued work and confirmed markers.
Updating the setting alone does not read background chats.
The `devices` mode sends only `read-self` receipts for incoming messages and a
whole-chat app-state patch; it does not send normal sender-visible read receipts
or change WhatsApp's account-wide privacy settings. Validate the native-client
result with the linked account; automated tests exercise Wisp and its mocked
WhatsMeow transport rather than a real WhatsApp account.

### Recovering a `regular_low` LTHash mismatch

A `409 conflict` followed by `failed to verify ... mismatching LTHash` means
WhatsMeow could not reconcile its verified app-state cache with WhatsApp. Chat
read markers use the shared `regular_low` collection, so this blocks multiple
chats independently of Wisp's local unread counters.

When device/read-receipt synchronization is enabled, Wisp now handles this using
the upstream [maintainer's recovery sequence](https://github.com/tulir/whatsmeow/issues/858):

1. Pause outgoing chat-read jobs and fetch a full, verified `regular_low` state
   with `FetchAppState`. Background `AppStateSyncError` events are queued onto the
   existing worker; their event handlers do not perform network operations while
   WhatsMeow may hold its own synchronization lock.
2. If a full sync still fails verification (or WhatsMeow already attempted one),
   send `BuildAppStateRecoveryRequest` to this account's own primary phone. This
   is a protocol snapshot request, not a chat message. Keep the primary phone
   online; opening WhatsApp on it may help it process the request.
3. Resume queued reads after `AppStateSyncComplete` confirms a verified snapshot.
   A delivery acknowledgment for the request alone does not resume them.

Recovery calls have a 45-second timeout. Network failures retry a full fetch after
30 seconds; failed peer requests retry after one minute. If no recovery response
arrives, a new bounded cycle may start after five minutes. Ordinary rendering and
multiple failing chat jobs do not generate repeated requests during the cooldown.
Switching to **Wisp only** cancels recovery scheduling. Pending read jobs survive
recoverable errors and retain their original read mode.

Logs distinguish `recovery_queued`, `full_resync_started`, `full_resync_complete`
(or `recovery_complete` from WhatsMeow's completion event), `peer_recovery_started`,
`peer_recovery_requested`, `recovery_complete` and `recovery_failed`.
`recovery_complete ... primary_snapshot=true` confirms a snapshot from the primary.
After recovery, check for recurring failures. Debug-level success logs do not prove
that a particular native client's unread badge has already refreshed.

Wisp does not disable MAC/hash verification or enable `SkipBrokenAppStatePatches`.
It does not call `BuildFatalAppStateExceptionNotification`, which would reset
app state and unlink devices. Wisp message history, drafts and linked-device
credentials are not deleted by this recovery implementation. If both safe steps
continue failing, retain the recovery logs for further diagnosis instead of
clearing either database.
