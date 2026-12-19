# GET /api/admin/acquisition/events

The outbound postback log: every lifecycle event recorded per user with what was sent to the source and how it answered. Newest first, paginated, filterable.

## Overview

| Item | Value |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/admin/acquisition/events` |
| **Auth** | Bearer **Rewardtym** admin access token required. |
| **Role** | admin |
| **Rate limit** | default (120/min) |

## Request

### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | yes | `Bearer <admin_access_token>` |

### Path / query params

| Name | Type | Required | Description |
|---|---|---|---|
| `page` | integer | no | 1-based. Default `1`. |
| `limit` | integer | no | Rows per page, max 100. Default `20`. |
| `source_id` | string | no | Source uuid, or `organic`. |
| `event` | string | no | One event name. |
| `status` | string | no | One status. |
| `cz_user_id` | string (uuid) | no | One user. |
| `date_from` / `date_end` | string (yyyy-MM-dd) | no | Created on/after and on/before (UTC). |

### Body

None.

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `data[].cz_attribution_event_id` | string (uuid) | Row id. |
| `data[].cz_user_id` | string (uuid) | User. |
| `data[].user` | `{ cz_user_id, email, name }` | User summary. |
| `data[].source` | `{ cz_traffic_source_id, name, slug, type }` \| null | `null` = organic. |
| `data[].event` | string | Event name. |
| `data[].payout_usd` | number | Payout attached when recorded. |
| `data[].destination` | string | `partner_url`, `appsflyer`, `none`. |
| `data[].status` | string | `pending`, `sent`, `failed`, `skipped`. |
| `data[].attempts` | integer | Send attempts so far. Cron retries up to 5. |
| `data[].request_url` | string \| null | Final URL called (macros filled). |
| `data[].response_code` | integer \| null | Partner HTTP status; `null` on network error. |
| `data[].response_body` | string \| null | First 500 chars of the response, or the skip reason. |
| `data[].sent_at` | string (date-time) \| null | When the partner accepted it. |
| `data[].created_at` / `updated_at` | string (date-time) | UTC. |
| `total` | integer | Matching rows. |
| `last_7_days` | object | `{ <status>: count }` over the last 7 days, unfiltered, for the header tiles. |

```json
{
  "success": true,
  "data": {
    "data": [
      {
        "cz_attribution_event_id": "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
        "cz_user_id": "10e4f3a3-087b-4a0c-b6cf-a1da9ca2fdd5",
        "user": { "cz_user_id": "10e4f3a3-087b-4a0c-b6cf-a1da9ca2fdd5", "email": "sam@example.com", "name": "Sam" },
        "source": { "cz_traffic_source_id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f", "name": "RewardTym", "slug": "rewardtym", "type": "s2s" },
        "event": "kyc_verified",
        "payout_usd": 0.8,
        "destination": "partner_url",
        "status": "sent",
        "attempts": 1,
        "request_url": "https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id=abc123&goal=kyc_verified&payout=0.80&status=approved",
        "response_code": 200,
        "response_body": "{\"success\":true}",
        "sent_at": "2026-12-19T11:02:10.000Z",
        "created_at": "2026-12-19T11:02:09.000Z",
        "updated_at": "2026-12-19T11:02:10.000Z"
      }
    ],
    "total": 1,
    "last_7_days": { "sent": 640, "failed": 4, "skipped": 2100 }
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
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
| `event` | `install`, `signup`, `email_verified`, `kyc_verified`, `first_offer`, `offers_5`, `offers_10`, `offers_25`, `first_redeem`, `first_withdrawal`, `second_withdrawal`, `referral_1`, `referral_5`, `streak_7`, `streak_30` | Lifecycle events, in funnel order. |
| `status` | `pending`, `sent`, `failed`, `skipped` | `skipped` rows are tracked for the funnel only (organic, event disabled, source inactive, flagged, daily cap). |
| `destination` | `partner_url`, `appsflyer`, `none` | Where the postback goes. |

## Example

```bash
curl "$BASE/admin/acquisition/events?status=failed&page=1&limit=20" \
  -H 'Authorization: Bearer $ADMIN_TOKEN'
```

## Notes

- Skip reasons in `response_body`: `No source (organic)`, `Event not enabled for this source`, `Source inactive`, `Attribution flagged: …`, `User not active`, `Daily cap reached`, `No postback URL`, `AppsFlyer not configured`.
- `failed` rows are retried by the `attribution_postback_retry` job with 10 min / 30 min / 2 h / 12 h backoff, five attempts in all.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
- Admin access uses the **Rewardtym admin token**. There is no Coinzu admin account or Coinzu admin sign-in. The token must carry `type: "admin"` and a `product_access` claim of `both` or `coinzu` — Rewardtym decides per admin account which products they may open. A token issued before that claim existed falls back to the older rule: its `role` claim must be listed in the `ADMIN_ROLES` env var. It is verified with the shared `JWT_AUTH_TOKEN` secret and never looked up in the database.
