# GET /api/admin/dashboard/app-errors

Unexpected errors users' apps received in a date range: a count per error code and the newest 100 rows. Powers the App errors section of the admin Dashboard.

## Overview

| | |
|---|---|
| **Method** | `GET` |
| **Path** | `/api/admin/dashboard/app-errors` |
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
| `date_from` | string (`YYYY-MM-DD`) | no | First UTC day included. Defaults to 6 days before `date_end`. |
| `date_end` | string (`YYYY-MM-DD`) | no | Last UTC day included. Defaults to today. |
| `cz_error_code` | string | no | Only this code, e.g. `CZDUSER011`. |

### Body

None.

```json
{ }
```

## Response

### Success — `200`

| Field | Type | Description |
|---|---|---|
| `range` | object | `date_from`, `date_end` (UTC days used). |
| `summary.total` | integer | Errors in the range. |
| `summary.users` | integer | Distinct signed-in users affected. |
| `summary.server_errors` | integer | Errors with status 500 or above (our bugs or an outage). |
| `summary.signed_out` | integer | Errors on requests without a user (sign-up, sign-in). |
| `summary.codes` | integer | Distinct error codes. |
| `daily[]` | array | One row per UTC day in the range, zero-filled: `day` (`YYYY-MM-DD`), `count`, `users`. |
| `by_code[]` | array | One row per code, most frequent first. |
| `by_code[].meaning` | string | What the code means, from `CzErrorMap` `description`. |
| `by_code[].status_code` | integer | Highest HTTP status seen for it. |
| `by_code[].last_path` | string | Request path of the latest occurrence. |
| `by_code[].cz_error_code` | string | The code. |
| `by_code[].message` | string | What the app showed the user. |
| `by_code[].count` | integer | Times it happened. |
| `by_code[].users` | integer | Distinct signed-in users who got it. |
| `by_code[].last_at` | string (date-time) | Latest occurrence. |
| `recent[]` | array | Newest 100 rows. |
| `recent[].cz_app_error_id` | string | Row id. |
| `recent[].cz_error_code` / `message` | string | Code and the message shown. |
| `recent[].status_code` | integer | HTTP status returned. |
| `recent[].method` / `path` | string | Request, without the query string. |
| `recent[].description` | string \| null | `cz_error_description` returned (validation details land here). |
| `recent[].platform` | string \| null | `X-Device-Type` header: `android`, `ios` or `web`. |
| `recent[].created_at` | string (date-time) | When. |
| `recent[].cz_user_id` / `email` / `name` | string \| null | The user, `null` when signed out. |

```json
{
  "success": true,
  "data": {
    "range": { "date_from": "2026-12-11", "date_end": "2026-12-17" },
    "summary": { "total": 1, "users": 1, "server_errors": 0, "signed_out": 0, "codes": 1 },
    "daily": [{ "day": "2026-12-17", "count": 1, "users": 1 }],
    "by_code": [
      {
        "cz_error_code": "CZDUSER011",
        "message": "This device is already registered with another account.",
        "meaning": "…",
        "count": 1,
        "users": 1,
        "status_code": 409,
        "last_at": "2026-12-17T14:48:14.711Z",
        "last_path": "/api/users/me/device"
      }
    ],
    "recent": [
      {
        "cz_app_error_id": "3",
        "cz_error_code": "CZDUSER011",
        "message": "This device is already registered with another account.",
        "status_code": 409,
        "method": "POST",
        "path": "/api/users/me/device",
        "description": "…",
        "platform": "android",
        "created_at": "2026-12-17T14:48:14.711Z",
        "cz_user_id": "5bbf12c7-…",
        "email": "player@example.com",
        "name": "Player"
      }
    ]
  }
}
```

### Errors

| Status | Code | When |
|---|---|---|
| `400` | `CZDCOMM001` | A date is not `YYYY-MM-DD`. |
| `401` | `CZDAUTH004` | Missing or invalid admin token. |
| `403` | `CZDAUTH007` | Not an admin. |

## Notes

- `HttpExceptionFilter` writes a row to `app_errors` for every error response except: admin requests, partner callbacks (postbacks, webhooks), `/api/health`, and codes in `CzExpectedErrorCodes` (wrong password, expired token, below minimum withdrawal, not enough coins, already claimed, no face detected and other normal outcomes of what the user did).
- Nothing touches the database on the request path: rows are queued in memory and written in one multi-row `INSERT` every 5 s (at most 2,000 queued; a burst beyond that is dropped). A failed write is logged, never surfaced.
- Rows older than 90 days are deleted every 6 hours.
- Every query here is a range scan on `app_errors (created_at)` or `(cz_error_code, created_at)`.
