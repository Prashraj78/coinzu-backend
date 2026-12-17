# GET /api/admin/redeem/orders

App withdrawals: every gift card order (the app's only way to cash out), with its user and product, newest first, plus totals per status. Powers the App Withdrawals tab.

## Overview

| | |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/admin/redeem/orders` |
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
| `page` | integer | no | 1-based. Default 1. |
| `limit` | integer | no | Rows per page, max 100. Default 20. |
| `search` | string | no | User email or name, brand, or the vendor's order id (partial, case-insensitive). |
| `status` | string | no | `pending`, `fulfilled` or `failed`. Filters `data` and `total`; `summary` always covers every status. |
| `date_from` | string (`YYYY-MM-DD`) | no | First UTC day included. |
| `date_end` | string (`YYYY-MM-DD`) | no | Last UTC day included. |

### Body

None.

```json
{ }
```

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `data[]` | array | Orders on this page, newest first. Never includes the gift card code. |
| `data[].cz_gift_card_order_id` | string | Order id. |
| `data[].status` | string | `pending`, `fulfilled`, `failed`. |
| `data[].price_coins` / `usd` | number | Coins debited and their USD value at today's `coins_per_usd`. |
| `data[].provider_name` / `provider_order_id` | string \| null | Vendor and its order id. |
| `data[].failure_reason` | string \| null | Why a failed order failed (the coins were refunded). |
| `data[].created_at` / `fulfilled_at` | string (date-time) | Ordered and delivered. |
| `data[].product` | object | `brand`, `denomination`, `category`, `image_url` (null when the product was removed). |
| `data[].user` | object | `cz_user_id`, `name`, `email`, `avatar_url`, `country`, `signup_platform`, `signup_method`, `kyc_status`, `status`, `telegram_id`, `contact`. |
| `total` | integer | Orders matching the filters (all pages). |
| `summary.<status>` | object | `orders`, `coins`, `usd`, `users` for the same filters, ignoring `status`. |
| `coins_per_usd` | number | Rate used for `usd`. |

```json
{
  "success": true,
  "data": {
    "data": [
      {
        "cz_gift_card_order_id": "6f0c…",
        "status": "fulfilled",
        "price_coins": 1000,
        "usd": 1,
        "provider_name": "phaze",
        "provider_order_id": "PZ-1234",
        "failure_reason": null,
        "created_at": "2026-12-16T09:12:00.000Z",
        "fulfilled_at": "2026-12-16T09:12:04.000Z",
        "product": { "brand": "Razer Gold Global", "denomination": "$1", "category": "Gaming", "image_url": "https://…" },
        "user": {
          "cz_user_id": "5bbf12c7-…",
          "name": "Player",
          "email": "player@example.com",
          "avatar_url": null,
          "country": "IN",
          "signup_platform": "app",
          "signup_method": "google",
          "kyc_status": "verified",
          "status": "active",
          "telegram_id": null,
          "contact": null
        }
      }
    ],
    "total": 4,
    "summary": {
      "pending": { "orders": 0, "coins": 0, "usd": 0, "users": 0 },
      "fulfilled": { "orders": 4, "coins": 2400, "usd": 2.4, "users": 3 },
      "failed": { "orders": 0, "coins": 0, "usd": 0, "users": 0 }
    },
    "coins_per_usd": 1000
  }
}
```

### Errors

| Status | Code | When |
|---|---|---|
| `400` | `CZDCOMM001` | Bad `status`, date or paging value. |
| `401` | `CZDAUTH004` | Missing or invalid admin token. |
| `403` | `CZDAUTH007` | Not an admin. |

## Notes

- Two queries: the page (`gift_card_orders (created_at)` index with `LIMIT`) and the per-status totals.
- The web app pays out in USDT instead; those are on `GET /api/admin/withdrawals`.
