# PersonalHub API

The versioned API at `https://personalhub.studexhub.com/api/v1` is the supported boundary for native and automated clients. External clients must never connect to PostgreSQL directly.

## Authentication and scopes

Every `/api/v1/*` request requires an API token in an HTTP header:

```text
Authorization: Bearer <FAKE_OR_LOCAL_TOKEN>
```

Browser session cookies are not accepted as API authentication. Tokens are created and revoked by the authenticated owner in Settings and are shown in plaintext only once. Use the minimum existing scopes:

- `read`: GET endpoints, including Today and Upcoming;
- `write`: capture, create, update, and completion endpoints.

The Quickshell client needs both `read` and `write`. These scopes do not grant owner bootstrap, browser-session, token-management, infrastructure, or direct database access.

Never put a token in a query string, source file, Git repository, log, or command example. Examples below use placeholders only.

## Response and error contract

Successful versioned responses use:

```json
{ "data": {} }
```

Failures use:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please correct the highlighted fields.",
    "fields": { "title": "Required" }
  }
}
```

`fields` is present only for field validation errors. Internal stack traces, Prisma errors, database details, credentials, and raw provider errors are never returned.

Status semantics:

- `200`: successful read or update;
- `201`: successful creation or capture;
- `400 INVALID_JSON`: malformed or empty JSON;
- `401 UNAUTHORIZED`: missing, malformed, unknown, expired, or revoked token;
- `403 INSUFFICIENT_SCOPE`: valid token without the required scope;
- `404 NOT_FOUND`: requested task or project does not exist;
- `413 PAYLOAD_TOO_LARGE`: a JSON-body endpoint receives more than 64 KiB;
- `415 UNSUPPORTED_MEDIA_TYPE`: a JSON-body endpoint receives a non-JSON media type;
- `422 VALIDATION_ERROR`: structurally or semantically invalid input;
- `500 INTERNAL_ERROR`: safe generic internal failure.

Every JSON `/api/v1` response, including errors, uses `Cache-Control: no-store` (the browser-only Google integration redirect routes are not part of this contract). A `401` also includes `WWW-Authenticate: Bearer realm="PersonalHub"`.

## External-client endpoints

### `GET /api/v1/today`

Requires `read`. Returns open planning items due today plus overdue items. Items can represent tasks, assignment deadlines, or project milestones.

```json
{
  "data": {
    "today": [
      {
        "id": "example-task-id",
        "entity": "task",
        "event": "due",
        "title": "Review notes",
        "date": "2026-09-28",
        "startDate": null,
        "status": "todo",
        "priority": "medium",
        "group": "Tasks",
        "href": "/tasks?edit=example-task-id",
        "closed": false,
        "overdue": false,
        "category": null
      }
    ],
    "overdue": []
  }
}
```

### `GET /api/v1/upcoming`

Requires `read`. Returns open planning items from tomorrow through seven days from today as a `data` array using the same planning-item shape.

### `POST /api/v1/capture`

Requires `write` and `Content-Type: application/json`. Creates a task with `todo` status and `medium` priority. Only `title` is required; `dueDate` is optional.

Request:

```json
{ "title": "Call dentist", "dueDate": "2026-10-02" }
```

Response:

```json
{
  "data": {
    "id": "example-created-id",
    "title": "Call dentist",
    "description": null,
    "status": "todo",
    "priority": "medium",
    "startDate": null,
    "dueDate": "2026-10-02",
    "completedAt": null,
    "projectId": null,
    "tags": []
  }
}
```

Unknown properties are rejected. Capture intentionally does not require a project, tag, description, or priority: capture first, organize later.

## Pagination contract

`GET /api/v1/tasks` (when `limit` or `cursor` is sent), `GET /api/v1/projects`, and `GET /api/v1/activity` share one contract:

- `limit` is 1–100. Each endpoint has its own default (tasks 50, projects 50, activity 20).
- `cursor` is the opaque `page.nextCursor` from the previous response. Do not construct or modify it.
- Each endpoint has a **maximum depth**, the number of items reachable across all pages: **10,000** for tasks and projects, **1,000** for activity. A page never extends past it, so the final page can be shorter than `limit`.
- `page.nextCursor` is `null` when there are no more items **or** the maximum depth has been reached. To see older activity, narrow the request with `since` or `entity` instead of paging further.
- A cursor is accepted only in the exact form the API issues: `o1.` followed by unpadded Base64URL of a positive whole number with no leading zeros, re-encoding to the identical string. Padded, re-encoded, whitespace-containing, standard-Base64, or otherwise noncanonical variants, a cursor for offset 0, and a cursor at or beyond the endpoint's maximum depth all return `422 VALIDATION_ERROR` with `fields.cursor`. Requests are never answered with a silently empty page.
- Cursors are not tied to an endpoint or to the filters of the request that issued them. A well-formed cursor reused with different filters is treated as a plain position. Keep the filters unchanged while paging.
- Pages are offset-based: a record created or deleted between requests can shift items by one position.

```json
{ "data": [], "page": { "limit": 25, "nextCursor": "o1.MjU" } }
```

## Task endpoints

| Method  | Route                        | Scope   | Purpose                                                    |
| ------- | ---------------------------- | ------- | ---------------------------------------------------------- |
| `GET`   | `/api/v1/tasks`              | `read`  | List and search tasks (see below).                         |
| `POST`  | `/api/v1/tasks`              | `write` | Create a task.                                             |
| `GET`   | `/api/v1/tasks/:id`          | `read`  | Get one task with timestamps and a minimal project object. |
| `PATCH` | `/api/v1/tasks/:id`          | `write` | Update one task.                                           |
| `POST`  | `/api/v1/tasks/:id/complete` | `write` | Mark one task complete idempotently.                       |

v3.1 does not require these endpoints from Quickshell.

### `GET /api/v1/tasks`

Optional query parameters (empty values are ignored, unknown parameters are rejected with `422`):

| Parameter   | Values                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------- |
| `status`    | `todo`, `doing`, `done`, `cancelled`                                                     |
| `priority`  | `low`, `medium`, `high`, `urgent`                                                        |
| `q`         | case-insensitive search in title and description, at most 300 characters                 |
| `tagId`     | tag ID (a malformed value returns `422`; before December 2026 it returned an empty list) |
| `projectId` | project ID                                                                               |
| `limit`     | 1–100; enables pagination (default page size 50 when only `cursor` is sent)              |
| `cursor`    | opaque `page.nextCursor` from the previous page                                          |

Order: due date ascending (no due date last), then newest created, then ID.

Without `limit` or `cursor` the response is the original unpaginated `data` array, kept for backward compatibility. New clients should always send `limit`. With pagination the body adds a `page` object:

```json
{
  "data": [{ "id": "example-task-id", "title": "Review notes", "...": "..." }],
  "page": { "limit": 25, "nextCursor": "o1.MjU" }
}
```

Pagination follows the shared [pagination contract](#pagination-contract); the task list's maximum depth is 10,000.

### `GET /api/v1/tasks/:id`

Returns the list fields plus `createdAt`, `updatedAt` (ISO 8601 UTC) and `project` (`{ "id", "title", "status" }` or `null`). Notes linked to the task are not returned.

## Project endpoints

Projects are read-only through the API. Responses never include the project's local filesystem path (`localPath`) or `lessonsLearned`.

### `GET /api/v1/projects`

Requires `read`. Always paginated (see [pagination contract](#pagination-contract); default `limit` 50, maximum depth 10,000). Filters: `status` (`planned`, `developing`, `active`, `paused`, `completed`, `archived`, `abandoned`), `type` (`software`, `infrastructure`, `networking`, `cloud`, `academic`, `event_ops`, `lab`, `documentation`, `other`), `priority`, and `q` (title and description search). Order: most recently updated first.

```json
{
  "data": [
    {
      "id": "example-project-id",
      "title": "Home lab",
      "status": "active",
      "type": "infrastructure",
      "priority": "medium",
      "closed": false,
      "startDate": "2026-11-01",
      "targetDate": "2026-12-20",
      "completedAt": null,
      "updatedAt": "2026-12-01T08:00:00.000Z",
      "progress": {
        "totalTasks": 5,
        "openTasks": 2,
        "doneTasks": 2,
        "cancelledTasks": 1,
        "overdueTasks": 1,
        "percentComplete": 50
      }
    }
  ],
  "page": { "limit": 50, "nextCursor": null }
}
```

`percentComplete` is `done / (total − cancelled)` rounded to a whole number, or `null` when the project has no non-cancelled tasks. `overdueTasks` counts open tasks whose due date is before today in `PERSONALHUB_TIME_ZONE`.

### `GET /api/v1/projects/:id`

Requires `read`. Returns the summary fields plus `createdAt`, `description`, `objective`, `currentProgress`, `nextAction`, `techStack`, `repositoryUrl`, and `liveUrl`. List the project's tasks with `GET /api/v1/tasks?projectId=:id&limit=100`.

## Activity history (reconstructed, not an audit log)

### `GET /api/v1/activity`

Requires `read`.

> **This is not an audit log.** PersonalHub has no audit or event table. The feed is rebuilt on each request from the `createdAt` and `completedAt` columns of tasks, projects, and assignments. It cannot show edits, status changes other than completion, reopenings, or deletions; deleting a record removes its past events; reopening a task removes its "completed" event; and because those columns can change, the feed is not tamper-evident. Do not use it for security, compliance, or accountability purposes. Notes are excluded because their titles are often private.

Every response states this in a `meta` object:

```json
{
  "data": [
    {
      "id": "task:example-task-id:completed",
      "type": "completed",
      "entity": "task",
      "entityId": "example-task-id",
      "title": "Review notes",
      "occurredAt": "2026-12-01T09:05:00.000Z"
    }
  ],
  "page": { "limit": 20, "nextCursor": null },
  "meta": {
    "history": "reconstructed",
    "auditLog": false,
    "derivedFrom": ["createdAt", "completedAt"],
    "eventTypes": ["created", "completed"]
  }
}
```

Parameters: `entity` (`task`, `project`, `assignment`), `since` (ISO 8601 date-time with offset, inclusive), `limit` (1–100, default 20), and `cursor`. Events are ordered newest first. Pagination follows the [pagination contract](#pagination-contract) with a maximum depth of 1,000 events; a cursor at or beyond 1,000 returns `422`.

## Date, time, null, and ordering semantics

Planning dates are calendar dates represented as real `YYYY-MM-DD` values, not client-local timestamps. PersonalHub classifies Today and Upcoming in `PERSONALHUB_TIME_ZONE`, currently `Asia/Kuala_Lumpur`. External clients should render the returned date and classification rather than reimplementing server planning rules.

Instants such as `completedAt` are ISO 8601 UTC strings. Optional relationships and absent planning values are explicit `null`, not omitted or empty strings. Planning lists are deterministic: date ascending, then title ascending.

## Native-client request example

The token below is a shell variable populated locally; it is not a literal token:

```bash
curl --fail-with-body --silent --show-error \
  --connect-timeout 3 --max-time 7 \
  -H "Authorization: Bearer $PERSONALHUB_API_TOKEN" \
  https://personalhub.studexhub.com/api/v1/today
```

Do not use verbose HTTP tracing while a real authorization header is present.

## Browser and network boundary

CORS is intentionally disabled. Quickshell performs native HTTPS requests and does not use the browser same-origin model. A future browser client on another origin requires a specific allowlist; permissive `*` CORS is not part of this contract.

`GET /api/health` is unversioned and public. It returns `{ "status": "ok" }` only when the database readiness query succeeds and exposes no database details.
