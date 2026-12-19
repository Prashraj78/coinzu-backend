# POST /api/admin/acquisition/sources

Onboards a traffic source: its type, the events it is paid for and the postback URL Coinzu will call.

## Overview

| Item | Value |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/admin/acquisition/sources` |
| **Auth** | Bearer **Rewardtym** admin access token required. |
| **Role** | admin |
| **Rate limit** | default (120/min) |

## Request

### Headers

| Header | Required | Value |
|---|---|---|
| `Content-Type` | yes | `application/json` |
| `Authorization` | yes | `Bearer <admin_access_token>` |

### Path / query params

None.

### Body

| Field | Type | Required | Rules | Description |
|---|---|---|---|---|
| `name` | string | yes | ≤120 | Display name. |
| `slug` | string | yes | `^[a-z0-9-]{2,60}$`, unique | Install referrer `cz_src` value. |
| `type` | string | no | `s2s` \| `mmp` | Default `s2s`. |
| `media_source` | string | no | ≤120, unique | AppsFlyer media source (`mmp`). |
| `postback_url_template` | string | no* | ≤2000 | *Required when `type` is `s2s`. |
| `postback_method` | string | no | `get` \| `post` | Default `get`. |
| `events` | object | no | keys from the event list; `payout_usd` 0–1000, 2 decimals | `{ "<event>": { "enabled": bool, "payout_usd": number } }`. |
| `daily_cap_usd` | number \| null | no | ≥0, 2 decimals | Omit or `null` for no cap. |
| `is_active` | boolean | no | | Default `true`. |
| `notes` | string \| null | no | ≤2000 | |

```json
{
  "name": "RewardTym",
  "slug": "rewardtym",
  "type": "s2s",
  "postback_url_template": "https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id={click_id}&goal={event}&payout={payout}&status=approved",
  "events": { "kyc_verified": { "enabled": true, "payout_usd": 0.8 }, "first_offer": { "enabled": true, "payout_usd": 0.5 } },
  "daily_cap_usd": 50
}
```

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `cz_traffic_source_id` | string (uuid) | Source id. |
| `name` | string | Display name. |
| `slug` | string | URL-safe id carried in the install referrer as `cz_src`. |
| `type` | string | `s2s` or `mmp`. |
| `media_source` | string \| null | AppsFlyer `media_source` this row owns (`mmp`). |
| `postback_url_template` | string \| null | Partner URL with `{click_id}` `{event}` `{payout}` `{user_id}` `{event_id}` `{status}` `{c1}`..`{c5}` macros. |
| `postback_method` | string | `get` or `post`. |
| `events` | object | Per-event `{ enabled, payout_usd }`. A missing key is tracked but never sent. |
| `daily_cap_usd` | number \| null | Ceiling on payouts sent per UTC day. `null` = no cap. |
| `is_active` | boolean | Inactive sources still attribute installs (flagged `SOURCE_INACTIVE`) but never receive postbacks. |
| `notes` | string \| null | Free text for the admin. |
| `created_at` / `updated_at` | string (date-time) | UTC. |

```json
{
  "success": true,
  "data": {
    "cz_traffic_source_id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f",
    "name": "RewardTym",
    "slug": "rewardtym",
    "type": "s2s",
    "media_source": null,
    "postback_url_template": "https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id={click_id}&goal={event}&payout={payout}&status=approved",
    "postback_method": "get",
    "events": {
      "kyc_verified": { "enabled": true, "payout_usd": 0.8 },
      "first_offer": { "enabled": true, "payout_usd": 0.5 }
    },
    "daily_cap_usd": 50,
    "is_active": true,
    "notes": null,
    "created_at": "2026-12-19T06:00:00.000Z",
    "updated_at": "2026-12-19T06:00:00.000Z"
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
| 400 | `CZDCOMM001` | Please check the details you entered and try again. | Validation failed, or `events` holds an unknown key / payout outside 0–1000. | `ValidationFailedIcon` |
| 400 | `CZDATTR004` | A postback URL is required for a server-to-server source. | `type` is `s2s` and `postback_url_template` is empty. | `NotConfiguredIcon` |
| 409 | `CZDATTR002` | That source identifier is already in use. Please choose another. | Another source has this `slug`. | `DuplicateOptionIcon` |
| 409 | `CZDATTR003` | That media source is already assigned to another traffic source. | Another source owns this `media_source`. | `DuplicateOptionIcon` |
| 401 | `CZDAUTH005` | Please sign in to continue. | Authorization header missing. | `SignInRequiredIcon` |
| 401 | `CZDAUTH003` | Your session has expired. Please sign in again. | Access token expired. | `SessionExpiredIcon` |
| 401 | `CZDAUTH004` | Your session is no longer valid. Please sign in again. | Access token could not be verified. | `SessionInvalidIcon` |
| 403 | `CZDAUTH007` | You do not have permission to do that. | Token `product_access` claim is neither `both` nor `coinzu`, or — on a token issued before that claim existed — the `role` claim is not listed in `ADMIN_ROLES`. | `PermissionDeniedIcon` |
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
| `type` | `s2s`, `mmp` | `s2s`: click id rides the Play install referrer and Coinzu calls the partner URL. `mmp`: AppsFlyer attributes the install and forwards the postback. |
| `postback_method` | `get`, `post` | `post` sends the macro values as a JSON body as well as filling the URL. |
| `event` | `install`, `signup`, `email_verified`, `kyc_verified`, `first_offer`, `offers_5`, `offers_10`, `offers_25`, `first_redeem`, `first_withdrawal`, `second_withdrawal`, `referral_1`, `referral_5`, `streak_7`, `streak_30` | Lifecycle events, in funnel order. |

## Example

```bash
curl -X POST $BASE/admin/acquisition/sources \
  -H 'Authorization: Bearer $ADMIN_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{ "name": "RewardTym", "slug": "rewardtym", "type": "s2s", "postback_url_template": "https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id={click_id}&goal={event}&payout={payout}&status=approved", "events": { "kyc_verified": { "enabled": true, "payout_usd": 0.8 } } }'
```

## Notes

- Macros in `postback_url_template` are URL-encoded when filled. `{status}` is always `approved` today; a reversal flow is not implemented.
- An `mmp` source needs `media_source`; Coinzu then sends in-app events to AppsFlyer (`APPSFLYER_DEV_KEY` must be set) and the partner's postback is configured in the AppsFlyer dashboard. A `postback_url_template` on an `mmp` source is used only when the user has no `appsflyer_id`.
- After creating, call `GET /api/admin/acquisition/sources/:id/links` for the tracking link to hand the partner.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
- Admin access uses the **Rewardtym admin token**. There is no Coinzu admin account or Coinzu admin sign-in. The token must carry `type: "admin"` and a `product_access` claim of `both` or `coinzu` — Rewardtym decides per admin account which products they may open. A token issued before that claim existed falls back to the older rule: its `role` claim must be listed in the `ADMIN_ROLES` env var. It is verified with the shared `JWT_AUTH_TOKEN` secret and never looked up in the database.
