import { PageHeader } from "@/components/page-header";
import { appVersion } from "@/lib/version";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { listApiTokens } from "@/lib/auth/api-tokens";
import { ApiTokenForm } from "./api-token-form";
import {
  revokeApiTokenAction,
  revokeRemoteMcpGrantAction,
  revokeAllRemoteMcpGrantsAction,
  setRemoteMcpControlAction,
  undoAgentWriteAction,
  setGoogleAutomaticSyncAction
} from "./actions";
import {
  remoteMcpEnabled,
  remoteMcpWriteEnabled
} from "@/lib/remote-mcp/config";
import { readControl } from "@/lib/remote-mcp/control";
import { prisma } from "@/lib/prisma";
import { listRemoteMcpGrants } from "@/lib/remote-mcp/oauth";
import { googleIntegrationStatus } from "@/services/integrations/google/service";
import { googleAutomaticSyncBacklog } from "@/services/integrations/google/auto-sync";
import {
  describeAutomaticSync,
  describeSyncError
} from "@/services/integrations/google/auto-sync-status";
import { googleIntegrationIsConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

const formatTimestamp = (value: Date | null) =>
  value
    ? value
        .toISOString()
        .replace("T", " ")
        .replace(/\.\d{3}Z$/, " UTC")
    : "Never";

const googleMessages: Record<string, string> = {
  connected: "Google Calendar connected.",
  synced: "Google Calendar projection synchronized.",
  sync_busy:
    "A Google Calendar synchronization is already running. Pending changes will be included.",
  disconnected:
    "Google Calendar disconnected. Existing Google calendar data was preserved.",
  state_error:
    "Google authorization state was invalid or expired. Please try again.",
  authorization_denied: "Google authorization was not granted.",
  callback_error: "Google authorization could not be completed.",
  sync_error:
    "Google Calendar synchronization did not complete. It is safe to retry."
};

const googleCallbackFailureMessages: Record<string, string> = {
  transaction_validation:
    "Google connection failed during OAuth transaction validation.",
  session_validation:
    "Google connection failed because the initiating owner session is no longer valid.",
  state_validation: "Google connection failed during OAuth state validation.",
  authorization_denied:
    "Google connection failed because authorization was not granted.",
  authorization_code:
    "Google connection failed because the authorization response was incomplete.",
  token_exchange: "Google connection failed during token exchange.",
  refresh_token:
    "Google connection failed because no refresh authorization was returned.",
  scope_validation:
    "Google connection failed because the granted scopes did not match.",
  credential_encryption:
    "Google connection failed while protecting the refresh authorization.",
  persistence: "Google connection failed while saving the connection.",
  callback_processing: "Google connection failed while processing the callback."
};

const googleTokenExchangeReasonMessages: Record<string, string> = {
  provider_invalid_grant:
    "Google connection failed during token exchange (provider rejected the authorization grant).",
  provider_invalid_client:
    "Google connection failed during token exchange (provider rejected the OAuth client).",
  provider_rejected:
    "Google connection failed during token exchange (provider rejected the token request).",
  provider_unavailable:
    "Google connection failed during token exchange (provider was unavailable).",
  provider_http_error:
    "Google connection failed during token exchange (provider returned an unexpected HTTP response).",
  request_timeout:
    "Google connection failed during token exchange (provider request timed out).",
  malformed_response:
    "Google connection failed during token exchange (provider returned an invalid response).",
  network_error:
    "Google connection failed during token exchange (provider could not be reached).",
  unexpected:
    "Google connection failed during token exchange (an unexpected exchange error occurred)."
};

function googleMessage(params: {
  google?: string;
  stage?: string;
  reason?: string;
}) {
  if (
    params.google === "callback_error" &&
    params.stage === "token_exchange" &&
    params.reason
  )
    return (
      googleTokenExchangeReasonMessages[params.reason] ??
      googleCallbackFailureMessages.token_exchange
    );
  if (params.google === "callback_error" && params.stage)
    return (
      googleCallbackFailureMessages[params.stage] ??
      googleMessages.callback_error
    );
  return params.google ? googleMessages[params.google] : undefined;
}

export default async function SettingsPage({
  searchParams
}: {
  searchParams: Promise<{
    google?: string;
    stage?: string;
    reason?: string;
    undo?: string;
  }>;
}) {
  const [tokens, google, params, backlog] = await Promise.all([
    listApiTokens(),
    googleIntegrationStatus(),
    searchParams,
    googleAutomaticSyncBacklog()
  ]);
  const remoteMcpOn = remoteMcpEnabled();
  const remoteGrants = remoteMcpOn ? await listRemoteMcpGrants() : [];
  const remoteControl = remoteMcpOn ? await readControl() : null;
  const writeOn = remoteMcpWriteEnabled();
  const agentWrites = remoteMcpOn
    ? await prisma.agentWrite.findMany({
        orderBy: { createdAt: "desc" },
        take: 25
      })
    : [];
  const googleConnected = google?.status === "connected";
  const googleConfigured = googleIntegrationIsConfigured();
  const statusMessage = googleMessage(params);
  return (
    <>
      <PageHeader
        title="Settings / About"
        description={`PersonalHub ${appVersion}`}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Google Calendar</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {statusMessage ? (
              <p className="rounded-md border p-3">{statusMessage}</p>
            ) : null}
            {googleConnected ? (
              <>
                <div className="space-y-1 text-muted-foreground">
                  <p>
                    Status: <span className="text-foreground">Connected</span>
                  </p>
                  <p>Calendar: PersonalHub</p>
                  <p>
                    Automatic sync:{" "}
                    <span className="text-foreground">
                      {google.autoSyncEnabled ? "On" : "Off"}
                    </span>
                  </p>
                  <p data-testid="google-sync-state">
                    Sync status:{" "}
                    <span className="text-foreground">
                      {describeAutomaticSync({ ...google, ...backlog }).label}
                    </span>
                  </p>
                  <p>
                    Last successful sync:{" "}
                    {formatTimestamp(google.lastSuccessfulSyncAt)}
                  </p>
                  {google.lastSyncErrorCode ? (
                    <p className="text-destructive">
                      Last sync needs attention:{" "}
                      {describeSyncError(google.lastSyncErrorCode)} (
                      {google.lastSyncErrorCode})
                    </p>
                  ) : null}
                </div>
                <p className="text-muted-foreground">
                  PersonalHub is authoritative. Open dated tasks and assignments
                  are projected one way, automatically within about a minute of
                  a change when automatic sync is on. Sync Now runs a full
                  projection immediately. Google-side edits to managed events
                  may be overwritten.
                </p>
                <div className="flex flex-wrap gap-2">
                  <form method="post" action="/api/v1/integrations/google/sync">
                    <Button type="submit">Sync Now</Button>
                  </form>
                  <form action={setGoogleAutomaticSyncAction}>
                    <input
                      type="hidden"
                      name="enabled"
                      value={google.autoSyncEnabled ? "false" : "true"}
                    />
                    <Button type="submit" variant="outline">
                      {google.autoSyncEnabled
                        ? "Turn off automatic sync"
                        : "Turn on automatic sync"}
                    </Button>
                  </form>
                  <form
                    method="post"
                    action="/api/v1/integrations/google/disconnect"
                  >
                    <Button type="submit" variant="outline">
                      Disconnect
                    </Button>
                  </form>
                </div>
              </>
            ) : googleConfigured ? (
              <>
                {google?.status === "reauthorization_required" ? (
                  <p className="text-destructive">
                    {describeSyncError("REAUTHORIZATION_REQUIRED")} Changes made
                    meanwhile are kept and synchronized after you reconnect.
                  </p>
                ) : null}
                <p className="text-muted-foreground">
                  Not connected. PersonalHub requests access only to calendars
                  it creates for this projection.
                </p>
                <Button asChild>
                  <a href="/api/v1/integrations/google/connect">
                    Connect Google
                  </a>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                Google Calendar is not configured for this environment.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Create API token</CardTitle>
          </CardHeader>
          <CardContent>
            <ApiTokenForm />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>API tokens</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {tokens.length ? (
              tokens.map((token) => (
                <div key={token.id} className="rounded-md border p-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{token.name}</p>
                      <p className="text-muted-foreground">
                        {token.scopes.join(", ")} · created{" "}
                        {formatTimestamp(token.createdAt)}
                      </p>
                      <p className="text-muted-foreground">
                        Last used: {formatTimestamp(token.lastUsedAt)} ·
                        expires: {formatTimestamp(token.expiresAt)}
                      </p>
                      {token.revokedAt ? (
                        <p className="text-destructive">
                          Revoked {formatTimestamp(token.revokedAt)}
                        </p>
                      ) : null}
                    </div>
                    {!token.revokedAt ? (
                      <form action={revokeApiTokenAction}>
                        <input type="hidden" name="id" value={token.id} />
                        <Button size="sm" variant="destructive">
                          Revoke
                        </Button>
                      </form>
                    ) : null}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No API tokens.</p>
            )}
          </CardContent>
        </Card>
        {remoteMcpOn ? (
          <Card data-testid="remote-mcp-grants">
            <CardHeader>
              <CardTitle>Remote connector access</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {remoteControl ? (
                <div
                  className="space-y-2 rounded-md border p-3 text-sm"
                  data-testid="remote-mcp-kill-switch"
                >
                  <p className="font-medium">Kill switch</p>
                  <p className="text-muted-foreground">
                    Takes effect on the connector&apos;s next request. No
                    restart needed.
                    {writeOn
                      ? ""
                      : " Write access is switched off on the server, so connectors are read-only."}
                  </p>
                  {params.undo ? (
                    <p className="text-destructive" role="alert">
                      Undo refused: {params.undo}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <form action={setRemoteMcpControlAction}>
                      <input type="hidden" name="which" value="access" />
                      <input
                        type="hidden"
                        name="paused"
                        value={remoteControl.accessPaused ? "false" : "true"}
                      />
                      <Button
                        size="sm"
                        variant={
                          remoteControl.accessPaused ? "default" : "destructive"
                        }
                      >
                        {remoteControl.accessPaused
                          ? "Resume all remote access"
                          : "Pause all remote access"}
                      </Button>
                    </form>
                    <form action={setRemoteMcpControlAction}>
                      <input type="hidden" name="which" value="writes" />
                      <input
                        type="hidden"
                        name="paused"
                        value={remoteControl.writesPaused ? "false" : "true"}
                      />
                      <Button size="sm" variant="outline">
                        {remoteControl.writesPaused
                          ? "Resume writes"
                          : "Pause writes only"}
                      </Button>
                    </form>
                    <form action={revokeAllRemoteMcpGrantsAction}>
                      <Button size="sm" variant="destructive">
                        Revoke every connector
                      </Button>
                    </form>
                  </div>
                  <p className="text-muted-foreground">
                    Status:{" "}
                    {remoteControl.accessPaused
                      ? "all remote access paused"
                      : remoteControl.writesPaused
                        ? "writes paused, reads allowed"
                        : "active"}
                  </p>
                </div>
              ) : null}
              {remoteGrants.length ? (
                remoteGrants.map((grant) => (
                  <div key={grant.id} className="rounded-md border p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{grant.client.name}</p>
                        <p className="text-muted-foreground">
                          {grant.groups.join(", ") || "no tools"} · allowed{" "}
                          {formatTimestamp(grant.createdAt)}
                        </p>
                        <p className="text-muted-foreground">
                          Last used: {formatTimestamp(grant.lastUsedAt)} · ends:{" "}
                          {formatTimestamp(grant.expiresAt)}
                        </p>
                        {grant.revokedAt ? (
                          <p className="text-destructive">
                            Revoked {formatTimestamp(grant.revokedAt)}
                          </p>
                        ) : null}
                      </div>
                      {!grant.revokedAt ? (
                        <form action={revokeRemoteMcpGrantAction}>
                          <input type="hidden" name="id" value={grant.id} />
                          <Button size="sm" variant="destructive">
                            Revoke
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No connectors have been allowed.
                </p>
              )}
              <div className="space-y-2" data-testid="agent-activity">
                <p className="text-sm font-medium">Agent activity</p>
                {agentWrites.length ? (
                  agentWrites.map((write) => (
                    <div
                      key={write.id}
                      className="flex items-start justify-between gap-3 rounded-md border p-3 text-sm"
                    >
                      <div>
                        <p>
                          {write.operation} {write.entity}{" "}
                          <span className="text-muted-foreground">
                            “
                            {String(
                              (
                                (write.after ?? write.before) as {
                                  title?: unknown;
                                  name?: unknown;
                                } | null
                              )?.title ??
                                (
                                  (write.after ?? write.before) as {
                                    name?: unknown;
                                  } | null
                                )?.name ??
                                write.entityId
                            ).slice(0, 80)}
                            ”
                          </span>
                        </p>
                        <p className="text-muted-foreground">
                          {write.clientName} ·{" "}
                          {formatTimestamp(write.createdAt)}
                          {write.undoneAt ? " · undone" : ""}
                        </p>
                      </div>
                      {!write.undoneAt ? (
                        <form action={undoAgentWriteAction}>
                          <input type="hidden" name="id" value={write.id} />
                          <Button size="sm" variant="outline">
                            Undo
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No changes made by connectors.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Single-owner service</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
          <p>
            PersonalHub uses an owner password for browser sessions and separate
            revocable bearer tokens for trusted API clients. It has no
            registration, sharing, teams, or account recovery service.
          </p>
          <p>
            App version:{" "}
            <span className="font-mono text-foreground">0.1.0</span>
          </p>
        </CardContent>
      </Card>
    </>
  );
}
