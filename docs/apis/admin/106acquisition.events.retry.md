# POST /api/admin/acquisition/events/:id/retry

Re-sends one failed postback immediately, bypassing the daily cap and attribution flags (the admin has looked at it).

## Overview

| Item | Value |
|---|---|
| **Method** | `POST` |
| **Path** | `/api/admin/acquisition/events/:id/retry` |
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
| `id` | string (uuid) | yes | `cz_attribution_event_id`. |

### Body

None.

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| (row) | object | The updated event row, same shape as one `data[]` item of `GET /api/admin/acquisition/events` minus `user` and with `source` as the raw `source_id`. |

```json
{
  "success": true,
  "data": {
    "cz_attribution_event_id": "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
    "cz_user_id": "10e4f3a3-087b-4a0c-b6cf-a1da9ca2fdd5",
    "source_id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f",
    "event": "kyc_verified",
    "payout_usd": "0.80",
    "destination": "partner_url",
    "status": "sent",
    "attempts": 2,
    "request_url": "https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id=abc123&goal=kyc_verified&payout=0.80&status=approved",
    "response_code": 200,
    "response_body": "{\"success\":true}",
    "sent_at": "2026-12-19T11:30:00.000Z",
    "created_at": "2026-12-19T11:02:09.000Z",
    "updated_at": "2026-12-19T11:30:00.000Z"
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
| 404 | `CZDATTR005` | We could not find that postback. | No event row with this id. | `ProviderNotFoundIcon` |
| 409 | `CZDATTR006` | Only a failed postback can be retried. | Row status is not `failed`. | `RewardAlreadyClaimedIcon` |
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
curl -X POST $BASE/admin/acquisition/events/<id>/retry \
  -H 'Authorization: Bearer $ADMIN_TOKEN'
```

## Notes

- Still refused when the source is inactive, the event is disabled on the source, or the user is not `active` — those end as `skipped`.
- Counts as an attempt; a retry that fails again goes back to `failed` and stays eligible for the cron until five attempts.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
- Admin access uses the **Rewardtym admin token**. There is no Coinzu admin account or Coinzu admin sign-in. The token must carry `type: "admin"` and a `product_access` claim of `both` or `coinzu` — Rewardtym decides per admin account which products they may open. A token issued before that claim existed falls back to the older rule: its `role` claim must be listed in the `ADMIN_ROLES` env var. It is verified with the shared `JWT_AUTH_TOKEN` secret and never looked up in the database.
