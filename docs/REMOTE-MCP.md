# Remote MCP access (read-only), Phase 1

This lets a cloud agent such as Claude Duet connect to PersonalHub as a custom MCP connector. **Phase 1 exposes one synthetic `ping` tool that returns a fixed message and no PersonalHub data.** It exists to prove that OAuth and the connector flow work before any real data is exposed. Real read tools are Phase 2 and need separate approval. There are no write tools, and none is planned until read-only has passed.

The plan and threat model are in the "Plan: Claude Duet access to PersonalHub" artifact; this page documents what was built.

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

- **Read-only.** Tokens carry only `read`. Every tool is annotated `readOnlyHint`, and a test fails if any tool is not read-only, closed-world and idempotent.
- **Separate from `/api/v1`.** OAuth access tokens (`phm1.…`) are valid only at `/mcp`; the API token verifier rejects them (tested).
- **Hashed storage.** Authorization codes, access tokens and refresh tokens are stored only as SHA-256 hashes.
- **Lifetimes.** Authorization code 60 s and single use; access token 1 hour; grant and refresh token 90 days absolute.
- **Rotation and reuse detection.** Each refresh rotates both tokens. Presenting an old refresh token, or replaying a used authorization code, revokes the whole grant.
- **Registration is narrow.** Only Claude's callback URL is accepted, only public clients, at most 20 clients, 10 registrations per hour per address. Unused clients are pruned after a day.
- **Consent.** Requires the owner session, a same-origin POST, and shows exactly what is granted. An unrecognised client or redirect URI is shown as an error page and never redirected (no open redirect). The authorization response carries `iss` (RFC 9207).
- **Cross-site navigation.** The owner cookie is `SameSite=Strict`, so a request arriving from `claude.ai` is bounced once through a same-site page so the browser attaches it. If the owner is not signed in, the page asks them to sign in and retry from Claude (no return-to-URL yet).
- **CSP.** `form-action` is widened to `https://claude.ai` only for `/oauth/authorize` and only when the flag is on, because browsers apply `form-action` to the redirect after the consent POST.
- **Rate limits (in memory, per app process):** 120 `/mcp` calls per minute per grant, 240 per address, 30 token and revoke calls per minute per address, 20 authorize requests per minute per address. They reset on restart.
- **Audit.** Structured log lines (`remote_mcp_*`) record grant, method, tool, outcome and duration. Never request payloads or tokens.
- **Origin check.** A browser `Origin` other than `https://claude.ai` or PersonalHub itself gets 403 on `/mcp`.

## Settings

When the flag is on, **Settings** lists each grant (connector, tools, created, last used, end date) with a Revoke button.

## Recommended Cloudflare rules (dashboard, owner-managed)

These live outside the repository and are not applied by this change.

1. Rate limit `/mcp` and `/oauth/*` per IP as a second layer.
2. Optionally allow `/mcp`, `/oauth/token` and `/oauth/register` only from Anthropic's published connector range (`160.79.104.0/21`, per Anthropic's connector docs). Never apply it to `/oauth/authorize`, which is opened by your own browser. Verify that Duet uses the same range before relying on this.

## Known limitations and tech debt

- The MCP handler is hand-written (about 150 lines) to avoid adding the MCP SDK to the web image. Phase 2 should decide between extracting the adapter's tool definitions into a shared module or moving to the SDK.
- Rate limits are per process and reset on restart. `/api/v1` still has no rate limiting.
- Sign-in during consent does not return to the authorize URL automatically.
- Whether Claude Duet can use custom connectors at all is not confirmed by Anthropic's own Duet page. Gate G1 (adding the connector in claude.ai and seeing Duet call `ping`) is the test.
- Documentation checked on 2026-12-15 for connector requirements: redirect URI, DCR or CIMD, PKCE S256, `401` with `WWW-Authenticate: resource_metadata`. Re-check before enabling.

## Testing

`tests/remote-mcp.test.ts` (unit) and `tests/remote-mcp.integration.test.ts` (real PostgreSQL) cover the flag, registration, consent, PKCE, code replay, refresh rotation and reuse, revocation, expiry, rate limits, `/mcp` auth and the `/api/v1` separation. The Ansible test checks the flag defaults off and adds no published port.
