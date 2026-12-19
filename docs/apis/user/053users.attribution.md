# POST /api/users/me/attribution

Reports where this install came from: the `cz_src` / `cz_click` pair read from the Play install referrer, or AppsFlyer conversion data. The app calls it once per install as soon as either is known (it may also send the same object as `device.attribution` on register / Google / Telegram sign-in or `POST /api/users/me/device`). Idempotent: the first report that names a source wins; later reports only fill blanks.

## Overview

| Item | Value |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/users/me/attribution` |
| **Auth** | Bearer access token required. |
| **Role** | any signed-in user |
| **Rate limit** | default (120/min) |

## Request

### Headers

| Header | Required | Value |
|---|---|---|
| `Content-Type` | yes | `application/json` |
| `Authorization` | yes | `Bearer <access_token>` |

### Path / query params

None.

### Body

| Field | Type | Required | Rules | Description |
|---|---|---|---|---|
| `source_slug` | string | no | ≤60 | `cz_src` from the Play referrer (s2s sources such as `rewardtym`). |
| `click_id` | string | no | ≤255 | `cz_click` from the Play referrer, or AppsFlyer `af_sub1`. |
| `appsflyer_id` | string | no | ≤64 | AppsFlyer device id. Needed for `mmp` sources so events can be sent to AppsFlyer. |
| `media_source` | string | no | ≤120 | AppsFlyer `media_source`. `organic`, `none` or absent = organic. |
| `campaign` / `adset` / `ad` | string | no | ≤255 | AppsFlyer campaign hierarchy. |
| `install_time` | string (date-time) | no | ISO-8601 | As the SDK or referrer API reports it. |
| `raw` | object | no | | Full referrer / conversion payload, kept for debugging. |
| `params` | object | no | keys `c1`..`c5`, values ≤100 | Partner pass-through values from the tracking link (`cz_c1`..`cz_c5` in the Play referrer). Stored once, echoed as `{c1}`..`{c5}` in every postback. |

```json
{ "source_slug": "rewardtym", "click_id": "abc123", "raw": { "referrer": "cz_src=rewardtym&cz_click=abc123" } }
```

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `cz_user_attribution_id` | string (uuid) | Row id. |
| `cz_user_id` | string (uuid) | The caller. |
| `source_id` | string (uuid) \| null | Matched traffic source. `null` = organic. |
| `click_id` / `appsflyer_id` / `media_source` / `campaign` / `adset` / `ad` | string \| null | As reported. |
| `platform` | string \| null | `android`, `ios` or `web`. |
| `install_time` | string (date-time) \| null | UTC. |
| `flags` | string[] | `CLICK_ID_REUSED`, `SOURCE_INACTIVE`, `SOURCE_UNKNOWN`. |
| `raw` | object | Merged raw payloads. |
| `params` | object \| null | `c1`..`c5` as first reported. |
| `created_at` / `updated_at` | string (date-time) | UTC. |

```json
{
  "success": true,
  "data": {
    "cz_user_attribution_id": "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
    "cz_user_id": "10e4f3a3-087b-4a0c-b6cf-a1da9ca2fdd5",
    "source_id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f",
    "click_id": "abc123",
    "appsflyer_id": null,
    "media_source": null,
    "campaign": null,
    "adset": null,
    "ad": null,
    "platform": "android",
    "install_time": null,
    "flags": [],
    "raw": { "referrer": "cz_src=rewardtym&cz_click=abc123" },
    "created_at": "2026-12-19T10:00:00.000Z",
    "updated_at": "2026-12-19T10:00:00.000Z"
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
| 401 | `CZDAUTH005` | Please sign in to continue. | Authorization header missing. | `SignInRequiredIcon` |
| 401 | `CZDAUTH003` | Your session has expired. Please sign in again. | Access token expired. | `SessionExpiredIcon` |
| 401 | `CZDAUTH004` | Your session is no longer valid. Please sign in again. | Access token could not be verified. | `SessionInvalidIcon` |
| 400 | `CZDCOMM001` | Please check the details you entered and try again. | A field failed validation or an unknown field was sent. | `ValidationFailedIcon` |
| 429 | `CZDCOMM005` | Too many requests. Please slow down and try again. | Rate limit exceeded. | `RateLimitedIcon` |
| 500 | `CZDCOMM002` | Something went wrong. Please try again. | Unhandled server error. | `ServerErrorIcon` |

```json
{
  "success": false,
  "cz_error_code": "CZDAUTH005",
  "cz_error_message": "Please sign in to continue.",
  "cz_error_description": "Authorization header is missing.",
  "cz_error_icon": "SignInRequiredIcon",
  "statusCode": 401,
  "timestamp": "2026-12-19T07:43:04.183Z"
}
```

## Enum values

| Field | Allowed values | Notes |
|---|---|---|
| `platform` | `android`, `ios`, `web` | Resolved from the `X-Device-Type` header or User-Agent. |
| `flags[]` | `CLICK_ID_REUSED`, `SOURCE_INACTIVE`, `SOURCE_UNKNOWN` | Set on the attribution; a flagged attribution never triggers a paid postback. |

## Example

```bash
curl -X POST $BASE/users/me/attribution \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer $TOKEN' \
  -d '{ "source_slug": "rewardtym", "click_id": "abc123" }'
```

## Notes

- The first call creates the user's attribution row and records the `install` event; the account creation path records `signup`. Later lifecycle events (`email_verified`, `kyc_verified`, `first_offer`, `first_redeem`, `streak_7`) are recorded server-side and sent to the source according to its event config — the app never reports those.
- A `click_id` already used by another user on the same source flags the row `CLICK_ID_REUSED`; flagged attributions are counted in the funnel but never trigger a paid postback.
- Send the Play referrer pair even when the AppsFlyer SDK is active: the server merges both.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
