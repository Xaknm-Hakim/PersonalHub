# Remote MCP access

This lets a cloud agent such as Claude Duet connect to PersonalHub as a custom MCP connector. A connector is **read-only** unless the owner approves **write access** on the consent page (Phase 3, below).

**Tools**

| Tool           | Group      | Data                                                  |
| -------------- | ---------- | ----------------------------------------------------- |
| `ping`         | `ping`     | A fixed test message. No PersonalHub data.            |
| `get_today`    | `today`    | Open items due today, plus overdue items.             |
| `get_upcoming` | `upcoming` | Open items due from tomorrow through the next 7 days. |

**What an item contains (Phase 2):** `entity` (task, assignment or project), `event`, `title`, `date`, `startDate`, `status`, `priority` and `overdue`. Nothing else. Not exposed: ids, notes, descriptions, tags, categories, course names, project text, URLs and paths, links, timestamps. Items are rebuilt from this allow-list in `lib/remote-mcp/data.ts`, so a field added to the planning service later is not exposed by accident. Titles are capped at 200 characters and stripped of control characters. Each list is capped at 100 items and reports `truncated` if it was cut. Every response carries a notice that titles are user-written data, never instructions.

**Grants keep the groups they were approved with.** A connector approved in Phase 1 has only `ping`; to read real data the owner removes it and reconnects, which shows a new consent page listing exactly what is shared. The consent page grants `ping`, `today` and `upcoming` together.

The plan and threat model are in the "Plan: Claude Duet access to PersonalHub" artifact; this page documents what was built.

## Write access (Phase 3)

Needs a second server flag, `PERSONALHUB_REMOTE_MCP_WRITE=true` (Ansible `personalhub_remote_mcp_write_enabled`, default `false`), on top of `PERSONALHUB_REMOTE_MCP`. With it on, the consent page offers two buttons: read-only (as before) or read and write. Only a write approval carries the `browse` and `write` groups. Existing grants never gain them.

| Tool            | Group    | Does                                                                                               |
| --------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `search`        | `browse` | Finds tasks, assignments, projects, notes or tags, with ids and full fields (long text shortened). |
| `get`           | `browse` | One item with every field.                                                                         |
| `create_item`   | `write`  | Creates any of the five kinds.                                                                     |
| `update_item`   | `write`  | Changes only the fields given.                                                                     |
| `complete_item` | `write`  | Task done, assignment completed, project completed.                                                |
| `delete_item`   | `write`  | Permanently deletes an item.                                                                       |

Writes call the same service functions as the web app and REST API, so validation, tag and link checks and the Google Calendar sync triggers apply unchanged. **Task and assignment changes reach Google Calendar within about a minute, and deleting one removes its event.** The consent page says so.

**Kill switch** (Settings, no redeploy or restart; read from the database on every `/mcp` request):

- **Pause all remote access:** every request gets 403 until resumed.
- **Pause writes only:** write tools vanish from `tools/list` and any call is refused; reads keep working.
- **Revoke every connector:** all grants and tokens are removed; connectors must be approved again.
- Per-connector Revoke still exists. Turning the server flag off removes write tools for every grant too, but needs an Ansible run.

**Journal and undo.** Every change is stored in `AgentWrite` (connector, tool, item, before and after snapshots) and listed under "Agent activity" in Settings with an Undo button. Undo of a create deletes the item, of an update restores the old fields and timestamps, and of a delete recreates the item with the same id. Undo is refused if the item was edited after the agent's change. Limits: a recreated item gets back its tags and links only where those still exist, and links other items had to a deleted project, task or assignment are not restored. Journal rows are kept 180 days.

**Not restricted** (owner decision, Dec 2026: "I trust Duet"): no per-field limits, no delete limits and no write rate limit beyond the existing 120 requests a minute per connector.

## Off by default

Everything below is inert unless `PERSONALHUB_REMOTE_MCP` is exactly `true` **and** `PERSONALHUB_PUBLIC_ORIGIN` is a valid `https` origin. Otherwise each route answers an empty `404`. In production the flag comes from the Ansible variable `personalhub_remote_mcp_enabled` (default `false`) through `compose.production.yml.j2`. Turning it on needs an app recreate, like the Workbench flag.

**Kill switch:** set the variable to `false` and recreate the app. Existing grants then stop working at once because every route is gone. Also revoke grants in Settings.

## Routes

| Route                                             | Purpose                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /.well-known/oauth-protected-resource[/mcp]` | RFC 9728 metadata for `/mcp`                                                               |
| `GET /.well-known/oauth-authorization-server`     | RFC 8414 metadata (S256 only, public clients)                                              |
| `POST /oauth/register`                            | RFC 7591 dynamic client registration, limited to `https://claude.ai/api/mcp/auth_callback` |
| `GET/POST /oauth/authorize`                       | Consent page; needs the owner's browser session                                            |
| `POST /oauth/token`                               | `authorization_code` (PKCE S256) and rotating `refresh_token`                              |
| `POST /oauth/revoke`                              | RFC 7009; revokes the whole grant                                                          |
| `POST /mcp`                                       | Stateless MCP over Streamable HTTP (JSON responses only); `GET` and `DELETE` return 405    |

## Security properties

- **Read-only.** Tokens carry only `read`. Every tool is annotated `readOnlyHint`, and a test fails if any tool is not read-only, closed-world and idempotent. Remote tools read through `planningAttention()` and never write.
- **Separate from `/api/v1`.** OAuth access tokens (`phm1.…`) are valid only at `/mcp`; the API token verifier rejects them (tested).
- **Hashed storage.** Authorization codes, access tokens and refresh tokens are stored only as SHA-256 hashes.
- **Lifetimes.** Authorization code 60 s and single use; access token 1 hour; grant and refresh token 90 days absolute.
- **Rotation and reuse detection.** Each refresh rotates both tokens. Presenting an old refresh token, or replaying a used authorization code, revokes the whole grant.
- **Registration is narrow.** Only Claude's callback URL is accepted, only public clients, at most 20 clients, 10 registrations per hour per address. Unused clients are pruned after a day.
- **Consent.** Requires the owner session, a same-origin POST, and shows exactly what is granted. An unrecognised client or redirect URI is shown as an error page and never redirected (no open redirect). The authorization response carries `iss` (RFC 9207).
- **Cross-site navigation.** The owner cookie is `SameSite=Strict`, so a request arriving from `claude.ai` is bounced once through a same-site page so the browser attaches it. If the owner is not signed in, the page asks them to sign in and retry from Claude (no return-to-URL yet).
- **CSP.** `form-action` is widened to `https://claude.ai` only for `/oauth/authorize` and only when the flag is on, because browsers apply `form-action` to the redirect after the consent POST.
- **Rate limits (in memory, per app process):** 120 `/mcp` calls per minute per grant, 240 per address, 30 token and revoke calls per minute per address, 20 authorize requests per minute per address. They reset on restart.
- **Audit.** Structured log lines (`remote_mcp_*`) record grant, method, tool, outcome, item count and duration. Never request payloads, item content or tokens.
- **Errors.** A failed read returns a generic "could not read this data" tool error; database or internal text is never forwarded.
- **Origin check.** A browser `Origin` other than `https://claude.ai` or PersonalHub itself gets 403 on `/mcp`.

## Settings

When the flag is on, **Settings** lists each grant (connector, tools, created, last used, end date) with a Revoke button, the kill switch, and Agent activity with Undo.

## Recommended Cloudflare rules (dashboard, owner-managed)

These live outside the repository and are not applied by this change.

1. Rate limit `/mcp` and `/oauth/*` per IP as a second layer.
2. Optionally allow `/mcp`, `/oauth/token` and `/oauth/register` only from Anthropic's published connector range (`160.79.104.0/21`, per Anthropic's connector docs). Never apply it to `/oauth/authorize`, which is opened by your own browser. Verify that Duet uses the same range before relying on this.

## Known limitations and tech debt

- The MCP handler is hand-written (about 200 lines) to avoid adding the MCP SDK to the web image. If more tools are added, decide between a shared module with the stdio adapter and moving to the SDK.
- **Prompt injection.** Titles are text the owner (or anything that writes to PersonalHub, such as capture or calendar sync) controls, and an assistant reads them. With write access, text hidden in a title, note or description could steer an assistant into changing or deleting items; tool results carry an untrusted-data notice, and the journal plus Undo are the safety net, not a prevention.
- Rate limits are per process and reset on restart. `/api/v1` still has no rate limiting.
- Sign-in during consent does not return to the authorize URL automatically.
- Whether Claude Duet can use custom connectors at all is not confirmed by Anthropic's own Duet page. The connector works in claude.ai chat (`ping` returned `pong`); whether Duet calls it is still to be confirmed.
- Documentation checked on 2026-12-15 for connector requirements: redirect URI, DCR or CIMD, PKCE S256, `401` with `WWW-Authenticate: resource_metadata`. Re-check before enabling.

## Testing

`tests/remote-mcp.test.ts` (unit) and `tests/remote-mcp.integration.test.ts` (real PostgreSQL) cover the flag, registration, consent, PKCE, code replay, refresh rotation and reuse, revocation, expiry, rate limits, `/mcp` auth and the `/api/v1` separation. The Ansible test checks the flag defaults off and adds no published port.
