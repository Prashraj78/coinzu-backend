# GET /api/redeem/unlock

Says whether the signed-in user may order their first gift card, and how many offers they have completed toward it.

## Overview

| Item | Value |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/redeem/unlock` |
| **Auth** | Bearer access token required. |
| **Role** | any signed-in user |
| **Rate limit** | Global default: 120 requests per minute per IP. |

## Request

### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | yes | `Bearer <access_token>` |

### Path / query params

None.

### Body

None.

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `offers_required` | number | Approved offers needed before the first gift card (`gift_card_first_order_min_offers`). `0` means the rule is off. |
| `offers_completed` | number | Approved offers the user has completed. Reversed offers do not count. |
| `unlocked` | boolean | `true` when the user may order: they have enough offers, the rule is off, or they already have a pending or fulfilled gift card. |

```json
{
  "success": true,
  "data": {
    "offers_required": 1,
    "offers_completed": 0,
    "unlocked": false
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
| 401 | `CZDAUTH005` | Please sign in to continue. | Authorization header is missing. | `SignInRequiredIcon` |
| 401 | `CZDAUTH003` | Your session has expired. Please sign in again. | Access token has expired. | `SessionExpiredIcon` |
| 401 | `CZDAUTH004` | Your session is no longer valid. Please sign in again. | Access token could not be verified. | `SessionInvalidIcon` |
| 429 | `CZDCOMM005` | Too many requests. Please slow down and try again. | Rate limit exceeded. | `RateLimitedIcon` |
| 500 | `CZDCOMM002` | Something went wrong. Please try again. | Unhandled server error. | `ServerErrorIcon` |

```json
{
  "success": false,
  "cz_error_code": "CZDAUTH005",
  "cz_error_message": "Please sign in to continue.",
  "cz_error_description": "No Bearer token was provided in the Authorization header.",
  "cz_error_icon": "SignInRequiredIcon",
  "statusCode": 401,
  "timestamp": "2026-12-10T09:12:44.183Z"
}
```

## Enum values

None. This endpoint has no fields with a fixed set of values.

## Example

```bash
curl http://localhost:4000/api/redeem/unlock \
  -H 'Authorization: Bearer <access_token>'
```

## Notes

- An offer counts once it is credited to the wallet from any offer source (Coinzu offerwall partners or RewardTym offers). A later reversal removes it from the count.
- Only the first gift card is gated. Once a user has a pending or fulfilled order, `unlocked` stays `true` even if offers are reversed later.
- `POST /api/redeem/products/:id/order` enforces the same rule and refuses with `CZDRDM008`. Read this endpoint first so the app can show progress instead of an error.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
