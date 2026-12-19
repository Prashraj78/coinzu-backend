# GET /api/admin/acquisition/sources/:id/links

Everything to hand a partner: the tracking link, the Play Store URL with the referrer pre-filled, the referrer shape, the postback macros, and the AppsFlyer OneLink parameters for an `mmp` source.

## Overview

| Item | Value |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/admin/acquisition/sources/:id/links` |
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
| `id` | string (uuid) | yes | `cz_traffic_source_id`. |

### Body

None.

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `tracking_url` | string | `INSTALL_LANDING_URL?src=<slug>&click={CLICK_ID}&c1={C1}…&c5={C5}`. The partner replaces `{CLICK_ID}` with their click id; `c1`..`c5` are optional pass-through values (≤100 chars each) and unfilled ones are dropped. |
| `play_store_url` | string | Direct Play Store URL with `referrer=cz_src=<slug>&cz_click={CLICK_ID}` encoded. For partners who want to skip the landing. |
| `referrer_template` | string | `cz_src=<slug>&cz_click={CLICK_ID}`. |
| `postback_macros` | string[] | Macros accepted in `postback_url_template`. `{c1}`..`{c5}` echo the tracking-link values, empty when absent. |
| `appsflyer.configured` | boolean | Whether `APPSFLYER_DEV_KEY` is set on the server. |
| `appsflyer.media_source` | string \| null | This source's media source. |
| `appsflyer.onelink_params` | string \| null | `pid=<media_source>&c={CAMPAIGN}&af_sub1={CLICK_ID}` for `mmp` sources. |
| `events[]` | `{ event, enabled, payout_usd }` | Every event with this source's config, in funnel order. |

```json
{
  "success": true,
  "data": {
    "tracking_url": "https://coinzu.online/get?src=rewardtym&click={CLICK_ID}&c1={C1}&c2={C2}&c3={C3}&c4={C4}&c5={C5}",
    "play_store_url": "https://play.google.com/store/apps/details?id=com.coinzu.app&referrer=cz_src%3Drewardtym%26cz_click%3D%7BCLICK_ID%7D",
    "referrer_template": "cz_src=rewardtym&cz_click={CLICK_ID}",
    "postback_macros": ["{click_id}", "{event}", "{payout}", "{user_id}", "{event_id}", "{status}", "{c1}", "{c2}", "{c3}", "{c4}", "{c5}"],
    "appsflyer": { "configured": false, "media_source": null, "onelink_params": null },
    "events": [
      { "event": "install", "enabled": false, "payout_usd": 0 },
      { "event": "signup", "enabled": false, "payout_usd": 0 },
      { "event": "email_verified", "enabled": false, "payout_usd": 0 },
      { "event": "kyc_verified", "enabled": true, "payout_usd": 0.8 },
      { "event": "first_offer", "enabled": true, "payout_usd": 0.5 },
      { "event": "first_redeem", "enabled": false, "payout_usd": 0 },
      { "event": "streak_7", "enabled": false, "payout_usd": 0 }
    ]
  }
}
```

### Errors

| Status | `cz_error_code` | `cz_error_message` | Cause | Icon |
|---|---|---|---|---|
| 404 | `CZDATTR001` | We could not find that traffic source. | No source with this id. | `ProviderNotFoundIcon` |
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

## Example

```bash
curl $BASE/admin/acquisition/sources/<id>/links \
  -H 'Authorization: Bearer $ADMIN_TOKEN'
```

## Notes

- `{CLICK_ID}` and `{CAMPAIGN}` in these strings are the **partner's** macros to fill; `{click_id}` etc. in `postback_macros` are **ours**, filled when Coinzu calls the partner.
- The landing (`INSTALL_LANDING_URL`) 302s Android to the Play Store with the referrer; iOS has no install referrer, so iOS attribution needs an `mmp` source.
- All dates and times are UTC, ISO-8601 with a `Z` suffix. Send UTC, read UTC, convert only for display.
- Admin access uses the **Rewardtym admin token**. There is no Coinzu admin account or Coinzu admin sign-in. The token must carry `type: "admin"` and a `product_access` claim of `both` or `coinzu` — Rewardtym decides per admin account which products they may open. A token issued before that claim existed falls back to the older rule: its `role` claim must be listed in the `ADMIN_ROLES` env var. It is verified with the shared `JWT_AUTH_TOKEN` secret and never looked up in the database.
