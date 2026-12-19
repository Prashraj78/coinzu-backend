# GET /api/admin/acquisition/overview

The Acquisition page: per-source funnel (installs → sign-ups → email verified → KYC → first offer → first redeem → day-7 streak), retention, quality signals, coins paid, payouts sent and a daily install trend, for a date range of install dates.

## Overview

| Item | Value |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/admin/acquisition/overview` |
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
| `date_from` | string (yyyy-MM-dd) | no | First install day included (UTC). Default: 29 days before `date_end`. |
| `date_end` | string (yyyy-MM-dd) | no | Last install day included (UTC). Default: today. |
| `source_id` | string | no | One source's uuid, or `organic` for users with no source. |

### Body

None.

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `range.date_from` / `range.date_end` | string | Effective range. |
| `range.days` | integer | Days in range. |
| `totals.*` | number | Sum over `sources[]` of every count below plus `payout_sent_usd`. |
| `sources[].source_id` | string | Source uuid, or `organic`. |
| `sources[].name` / `slug` / `type` / `is_active` | | Source identity (`Organic` / `organic` / `null` / `true` for the organic row). |
| `sources[].installs` | integer | Attribution rows created in range. |
| `sources[].signups` | integer | Of those, accounts created (a `signup` event exists). |
| `sources[].email_verified` / `kyc_verified` / `kyc_rejected` | integer | Current user state. |
| `sources[].first_offer` / `first_redeem` / `streak_7` | integer | Users with that event recorded. |
| `sources[].d1_retained` / `d7_retained` | integer | Users active at least 1 / 7 days after install. |
| `sources[].blocked` | integer | Users no longer `active`. |
| `sources[].flagged` | integer | Attributions with any flag. |
| `sources[].emulator` / `rooted` / `vpn` / `high_risk` | integer | Users with a device showing that signal (`risk_score ≥ 70` for `high_risk`). |
| `sources[].median_install_to_kyc_s` | integer \| null | Median seconds from install to KYC pass. Under ~60 is a scripted-traffic tell. |
| `sources[].coins_paid` | integer | Coins earned by these users, all sources. |
| `sources[].payout_sent_usd` | number | Sum of `sent` postback payouts. |
| `sources[].postbacks_sent` / `postbacks_failed` | integer | Postback outcomes. |
| `sources[].cost_per_kyc_usd` | number \| null | `payout_sent_usd / kyc_verified`. |
| `trend.series[]` | `{ id, name }` | One per source present in range (`organic` included). |
| `trend.rows[]` | object | One per day: `day`, then `<id>` = installs and `<id>:kyc` = KYC passes for each series id. |
| `events` | string[] | The event list, in funnel order. |

```json
{
  "success": true,
  "data": {
    "range": { "date_from": "2026-11-20", "date_end": "2026-12-19", "days": 30 },
    "totals": { "installs": 1240, "signups": 1198, "email_verified": 900, "kyc_verified": 412, "kyc_rejected": 61, "first_offer": 377, "first_redeem": 88, "streak_7": 140, "d1_retained": 610, "d7_retained": 290, "blocked": 14, "flagged": 9, "emulator": 6, "rooted": 3, "vpn": 22, "high_risk": 11, "coins_paid": 2180000, "postbacks_sent": 640, "postbacks_failed": 4, "payout_sent_usd": 512.4 },
    "sources": [
      { "source_id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f", "name": "RewardTym", "slug": "rewardtym", "type": "s2s", "is_active": true, "installs": 820, "signups": 801, "email_verified": 640, "kyc_verified": 300, "kyc_rejected": 40, "first_offer": 280, "first_redeem": 70, "streak_7": 110, "d1_retained": 420, "d7_retained": 210, "blocked": 9, "flagged": 6, "emulator": 4, "rooted": 2, "vpn": 15, "high_risk": 8, "median_install_to_kyc_s": 5400, "coins_paid": 1600000, "payout_sent_usd": 380, "postbacks_sent": 580, "postbacks_failed": 4, "cost_per_kyc_usd": 1.27 },
      { "source_id": "organic", "name": "Organic", "slug": "organic", "type": null, "is_active": true, "installs": 420, "signups": 397, "email_verified": 260, "kyc_verified": 112, "kyc_rejected": 21, "first_offer": 97, "first_redeem": 18, "streak_7": 30, "d1_retained": 190, "d7_retained": 80, "blocked": 5, "flagged": 3, "emulator": 2, "rooted": 1, "vpn": 7, "high_risk": 3, "median_install_to_kyc_s": 9800, "coins_paid": 580000, "payout_sent_usd": 0, "postbacks_sent": 0, "postbacks_failed": 0, "cost_per_kyc_usd": null }
    ],
    "trend": {
      "series": [ { "id": "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f", "name": "RewardTym" }, { "id": "organic", "name": "Organic" } ],
      "rows": [ { "day": "2026-11-20", "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f": 20, "6f1f1a3e-2f0b-4c0b-9b1d-6b3f1c2d4e5f:kyc": 7, "organic": 12, "organic:kyc": 3 } ]
    },
    "events": ["install", "signup", "email_verified", "kyc_verified", "first_offer", "offers_5", "offers_10", "offers_25", "first_redeem", "first_withdrawal", "second_withdrawal", "referral_1", "referral_5", "streak_7", "streak_30"]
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
| `type` | `s2s`, `mmp` | `s2s`: click id rides the Play install referrer and Coinzu calls the partner URL. `mmp`: AppsFlyer attributes the install and forwards the postback. |
| `event` | `install`, `signup`, `email_verified`, `kyc_verified`, `first_offer`, `offers_5`, `offers_10`, `offers_25`, `first_redeem`, `first_withdrawal`, `second_withdrawal`, `referral_1`, `referral_5`, `streak_7`, `streak_30` | Lifecycle events, in funnel order. |

## Example

```bash
curl "$BASE/admin/acquisition/overview?date_from=2026-11-20&date_end=2026-12-19" \
  -H 'Authorization: Bearer $ADMIN_TOKEN'
```

## Notes

- Every count is over users whose attribution row was created in range (install date), not over events in range, so a cohort's later KYC passes still land in its install week.
- Users who signed up before attribution shipped have no row and are not counted anywhere.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
- Admin access uses the **Rewardtym admin token**. There is no Coinzu admin account or Coinzu admin sign-in. The token must carry `type: "admin"` and a `product_access` claim of `both` or `coinzu` — Rewardtym decides per admin account which products they may open. A token issued before that claim existed falls back to the older rule: its `role` claim must be listed in the `ADMIN_ROLES` env var. It is verified with the shared `JWT_AUTH_TOKEN` secret and never looked up in the database.
