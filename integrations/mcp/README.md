# PersonalHub MCP adapter (read-only)

A small [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI agent (for example Hermes, Claude Desktop, or Claude Code) **read** PersonalHub planning data through PersonalHub's versioned REST API.

- Talks only to `https://<your-host>/api/v1` with a bearer token. It never connects to PostgreSQL.
- Has no write tools. Its HTTP client can only send `GET`.
- Exposes only `get_today` and `get_upcoming` unless you opt in to more.
- Reads its URL and token from environment variables. Nothing is hardcoded.

It runs as a local stdio process started by the MCP client. It is a separate package and is not part of the PersonalHub web image.

## Tools

| Tool                  | Group (`PERSONALHUB_MCP_TOOLS`) | API call                                |
| --------------------- | ------------------------------- | --------------------------------------- |
| `get_today`           | `today` (default)               | `GET /api/v1/today`                     |
| `get_upcoming`        | `upcoming` (default)            | `GET /api/v1/upcoming`                  |
| `search_tasks`        | `tasks`                         | `GET /api/v1/tasks?q=&status=&…&limit=` |
| `get_task`            | `tasks`                         | `GET /api/v1/tasks/:id`                 |
| `list_projects`       | `projects`                      | `GET /api/v1/projects`                  |
| `get_project`         | `projects`                      | `GET /api/v1/projects/:id`              |
| `get_recent_activity` | `activity`                      | `GET /api/v1/activity`                  |

`today` and `upcoming` work against the API that is in production today. The `tasks` (paginated search and task detail with project), `projects`, and `activity` groups need the read-only API expansion (`/api/v1/projects`, `/api/v1/activity`, task pagination) to be deployed first; until then those tools return errors.

All tools are annotated `readOnlyHint: true`. Responses are validated, and only the fields listed in `src/schemas.ts` are passed to the agent. Fields such as UI links are dropped, and task search results omit descriptions.

## Install

Requires Node.js 20 or newer.

```bash
cd integrations/mcp
npm ci
npm run build
```

The entry point is `integrations/mcp/dist/index.js`.

## Create a token

In PersonalHub, open **Settings → API tokens** and create a token with only the **read** scope and an expiry (the default is 90 days). Copy it once. Do not reuse the Quickshell read/write token.

## Configure

| Variable                             | Required | Meaning                                                                                                 |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------- |
| `PERSONALHUB_API_URL`                | yes      | PersonalHub origin or its `/api/v1` base. HTTPS is required except for `localhost`.                     |
| `PERSONALHUB_API_TOKEN`              | yes      | A `phv1.…` token with the `read` scope.                                                                 |
| `PERSONALHUB_MCP_TOOLS`              | no       | Comma-separated groups: `today`, `upcoming`, `tasks`, `projects`, `activity`. Default `today,upcoming`. |
| `PERSONALHUB_API_TIMEOUT_MS`         | no       | Deadline for the whole request, including reading the body, 1000–60000. Default 10000.                  |
| `PERSONALHUB_API_MAX_RESPONSE_BYTES` | no       | Largest response body accepted, 65536–16777216. Default 2097152 (2 MiB).                                |

Keep the token out of files that are committed or synced. Most MCP clients take an `env` block; prefer one that reads from your shell environment or a secrets manager over pasting the value into a shared config file.

Example MCP client entry (placeholders only):

```json
{
  "mcpServers": {
    "personalhub": {
      "command": "node",
      "args": ["/absolute/path/to/PersonalHub/integrations/mcp/dist/index.js"],
      "env": {
        "PERSONALHUB_API_URL": "https://personalhub.example.com",
        "PERSONALHUB_API_TOKEN": "<read-only token>",
        "PERSONALHUB_MCP_TOOLS": "today,upcoming"
      }
    }
  }
}
```

For Hermes or any other agent that already has its own adapter, compare tool names and outputs before switching; this adapter does not configure or replace anything on your machine.

## Errors

Tool failures are returned as MCP tool errors with a short code and message, for example `UNAUTHORIZED: PersonalHub rejected the API token…`. Codes: `UNAUTHORIZED`, `INSUFFICIENT_SCOPE`, `NOT_FOUND`, `VALIDATION_ERROR`, `UNAVAILABLE`, `TIMEOUT`, `NETWORK_ERROR`, `INVALID_RESPONSE`. Messages never include the token, raw response bodies, or network internals. The adapter refuses HTTP redirects so the token cannot be forwarded to another host. Response bodies are read as a stream and the download is cancelled as soon as it exceeds `PERSONALHUB_API_MAX_RESPONSE_BYTES`; a missing or wrong `Content-Length` header cannot bypass the limit. Diagnostics are written to stderr; stdout is reserved for the MCP protocol.

`PERSONALHUB_API_TIMEOUT_MS` is one deadline for the request and the whole response body. A server that sends headers and then stalls returns `TIMEOUT`, and the download is cancelled. A connection that drops part-way through the body returns `NETWORK_ERROR`.

Validation errors use the adapter's own text. The API's message and field descriptions are never forwarded, because they are not under the adapter's control and would reach the agent as instructions. The adapter reads only the names of the rejected parameters and reports those on a fixed list (`query`, `status`, `priority`, `projectId`, `entity`, `since`, `limit`, `cursor`) with its own description from `validationFieldDescriptions` in `src/client.ts`. Other names are dropped, and if none are known the error is a generic `VALIDATION_ERROR: PersonalHub rejected the request.`

## Develop

```bash
npm test          # vitest, mocked fetch and synthetic data only
npm run typecheck
npm run build
```

Tests never contact a real PersonalHub instance. GitHub CI runs install, tests, typecheck and build for this package in `.github/workflows/mcp-adapter.yml`.
