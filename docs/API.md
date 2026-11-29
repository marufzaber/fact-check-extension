# API contract: extension ↔ server

The two SWEs build against this file in parallel. Changing it needs agreement from **SWE One and SWE Two**, with a note to **Connoisseur**, in the same PR as the code change. Criterion numbers (#n) refer to SPEC.md §4.

## Basics

- Base URL: the server's HTTPS address, entered in extension settings (no trailing slash).
- Every request sends `Authorization: Bearer <access key>`. A missing or wrong key → `401 {"error":{"code":"unauthorized",...}}`, and no Claude Code run starts (#25).
- Ten wrong keys from one IP address within 60 s → `429 {"error":{"code":"rate_limited",...}}` for every request from that address for 10 minutes, even with the right key (#41).
- JSON bodies are UTF-8 with `Content-Type: application/json`.
- Every error body has this shape:

```json
{ "error": { "code": "text_too_long", "message": "Human-readable English sentence", "resetsAt": "2026-11-28T18:00:00Z" } }
```
`resetsAt` appears only on `plan_limit`, and only when known.

## Endpoints

### `GET /health`
Used by **Test connection** (#24).
- `200 {"ok":true,"claude":"ready"}`: the server works and Claude Code is signed in.
- `200 {"ok":true,"claude":"signed_out"}`: the server works, but Claude Code's sign-in needs renewing (#31).
- `401`: wrong key.

### `POST /checks`
Starts a check. Body:

```json
{
  "kind": "text",                       // "text" | "image"
  "text": "The selected text…",         // kind=text: 15–5000 Unicode code points after trimming ([...text.trim()].length)
  "image": {                            // kind=image only
    "mediaType": "image/png",           // image/png | image/jpeg | image/webp | image/gif
    "dataBase64": "iVBORw0…"            // decoded size ≤ 5 MB
  },
  "pageUrl": "https://www.facebook.com/…",       // scheme + host + path only (no query, fragment or userinfo); emails → [email]; "" when unknown
  "pageTitle": "Facebook",                       // emails → [email]; "" when unknown
  "checkedAt": "2026-11-28T14:03:00+06:00" // the user's local time, ISO 8601
}
```

- The server re-applies the `pageUrl` and `pageTitle` cleaning, and accepts `""`, non-http(s) addresses (a `file:` page is sent as `file:///…/<file name>` only, never its folders, which can hold the computer's user name; any other non-http(s) address, such as `data:`, `blob:`, `javascript:`, `about:` or `chrome-extension:`, is sent as its scheme only, e.g. `data:`) and long addresses. It cuts `pageUrl` to 2,048 characters and `pageTitle` to 300 instead of refusing them, so a valid selection never fails because of its page. The prompt tells Claude that the page address and title are context only: never search for them word for word.
- `202 {"checkId":"c_01J…"}`
- `400` codes: `invalid_input`, `text_too_short`, `text_too_long`, `image_too_large`, `image_unsupported`. The server checks limits again, even though the extension checks them first (#4–6).
- `429 too_many_running`: 3 checks are already running (#33).

### `GET /checks/:id/events`
A Server-Sent Events stream (`text/event-stream`). **The extension must read it with `fetch()` plus a stream reader, not `EventSource`**, because `EventSource` can't send the `Authorization` header.

A heartbeat comment (`: ping`) is sent every 15 s. Each new subscriber first gets every event already sent for that check, in order, then the live ones. If the check has already ended, the stream replays everything, including the final `result` or `error`, and closes. Events:

```
event: progress
data: {"step":"finding_claims","detail":"Finding claims"}

event: progress
data: {"step":"searching","detail":"Padma Bridge length"}

event: progress
data: {"step":"reading","detail":"en.wikipedia.org"}

event: progress
data: {"step":"writing","detail":"Writing verdict"}

event: result
data: { …Result, see below… }

event: error
data: {"code":"plan_limit","message":"…","resetsAt":"…"}
```

- `step` is one of `finding_claims`, `searching`, `reading`, `writing`.
- Exactly one `result` or one `error` ends the stream. The server then closes it.
- Stream error codes: `timeout` (over 120 s, #23), `plan_limit` (#30), `claude_signed_out` (#31), `bad_model_output` (after one automatic retry, #32), `cancelled` (#21), `internal`.
- An unknown or expired id → `404 not_found`. The server forgets a check 10 minutes after it ends. Nothing is kept on disk.

### `POST /checks/:id/cancel`
- `204`. The server kills that Claude Code run within 3 s, and the stream ends with `error` `cancelled` (#21).
- Cancelling a check that already ended is also `204` and does nothing.

## Result

```json
{
  "overall": {
    "verdict": "partly_correct",
    "confidence": "medium",
    "explanation": "2–4 sentences in English."
  },
  "claimsFound": 8,
  "claims": [
    {
      "summary": "The Padma Bridge is 6.15 km long",
      "verdict": "correct",
      "confidence": "high",
      "reason": "One line in English.",
      "notCheckableType": null,
      "sourceIds": ["s1", "s2"]
    },
    {
      "summary": "The author visited Dhaka yesterday",
      "verdict": "not_checkable",
      "confidence": "high",
      "reason": "A personal claim with no public record.",
      "notCheckableType": "personal",
      "sourceIds": []
    }
  ],
  "sources": [
    {
      "id": "s1",
      "url": "https://…",
      "siteName": "Wikipedia",
      "title": "Padma Bridge",
      "publishedAt": "2022-06-25",
      "stance": "supports"
    }
  ]
}
```

| Field | Values |
|---|---|
| `verdict` | `correct` ✅ · `incorrect` ❌ · `partly_correct` ⚠️ · `cant_verify_yet` ❔ · `not_checkable` 💬 |
| `confidence` | `high` · `medium` · `low` |
| `notCheckableType` | `personal` · `opinion` · `satire` · `prediction`; set only when `verdict` = `not_checkable`, otherwise `null` |
| `stance` | `supports` · `contradicts` · `context` |
| `publishedAt` | `YYYY-MM-DD`, or `null` when unknown |

**Rules the server enforces before sending a result:**
1. `claims` holds 1–5 items, and `claimsFound` ≥ `claims.length`. If the model returns more than 5 claims, keep the first 5 and set `claimsFound` to at least the number returned. Don't retry. The panel shows "Checked 5 of N claims" when `claimsFound` > 5 (#10).
2. All user-facing text is English (#11). `overall.explanation` has at most 4 sentences: a longer one keeps its first 4, with no retry (#8; sentences as split by `server/src/sentences.ts`).
3. Every `sources[].url` appears in that run's tool log (search results or fetched pages). Two URLs match when they're equal after lower-casing the host and ignoring one leading `www.`; the source then shows the URL from the tool log. Others are removed. A `correct`/`incorrect` claim left with no `sourceIds` becomes `cant_verify_yet` (#16).
4. A claim whose sources include both `supports` and `contradicts` can't be `correct` or `incorrect`. If the model says it is, change it to `partly_correct` (#17).
5. Every `sourceIds` entry refers to an existing source. Sources no claim uses are removed.
6. A `not_checkable` claim has `sourceIds: []`.
7. **The server sets the overall verdict from the claims.** It doesn't trust the model's overall verdict. The rules run in the order 3, 4, then 7. Then, looking only at the checkable claims (all except `not_checkable`): the first matching row wins.

   | Checkable claims | Overall verdict |
   |---|---|
   | none (every claim is 💬) | `not_checkable` |
   | any `partly_correct`, or both `correct` and `incorrect` | `partly_correct` |
   | at least one `incorrect`, no `correct` or `partly_correct` (others may be `cant_verify_yet`) | `incorrect` |
   | all `correct` | `correct` |
   | otherwise: `correct` mixed with `cant_verify_yet`, or all `cant_verify_yet` | `cant_verify_yet` |

   The model's `overall.explanation` and `overall.confidence` are kept. If the server's overall verdict differs from the model's, the confidence becomes at most `medium` (#9, #16, #17).

**Closing the stream cancels the check.** If the client disconnects from `GET /checks/:id/events` before the result, the server cancels that check as if `POST /checks/:id/cancel` had been called (#22). A check with no stream connected within 30 s of `POST /checks` is cancelled too.
