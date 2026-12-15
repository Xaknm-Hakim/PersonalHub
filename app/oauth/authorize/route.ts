import { NextResponse } from "next/server";
import { optionalOwnerSession } from "@/lib/auth/web-session";
import { assertSameOrigin } from "@/lib/security/origin";
import { loginThrottleKeyFor } from "@/lib/security/client-ip";
import { logEvent } from "@/lib/logging";
import { remoteMcpContext, remoteMcpLimits } from "@/lib/remote-mcp/config";
import {
  bouncePage,
  consentPage,
  errorPage,
  signInPage,
  type ConsentFields
} from "@/lib/remote-mcp/consent";
import {
  createAuthorizationCode,
  findClient,
  isValidChallenge
} from "@/lib/remote-mcp/oauth";
import { rateLimit } from "@/lib/remote-mcp/rate-limit";
import { boundedText, featureOff } from "@/lib/remote-mcp/responses";

export const dynamic = "force-dynamic";

const pageHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer"
};
const html = (body: string, status = 200) =>
  new NextResponse(body, { status, headers: pageHeaders });

type Validated =
  | { ok: false; page: NextResponse }
  | {
      ok: true;
      clientName: string;
      fields: ConsentFields;
      reject: (error: string, description: string) => NextResponse;
    };

/**
 * Validates an authorization request. Problems with the client or redirect URI
 * are shown on a page and never redirected, so this cannot become an open
 * redirect. Other problems redirect back to the (already verified) callback.
 */
async function validate(
  params: URLSearchParams,
  urls: NonNullable<ReturnType<typeof remoteMcpContext>>
): Promise<Validated> {
  const bad = (message: string): Validated => ({
    ok: false,
    page: html(errorPage(message), 400)
  });
  const client = await findClient(params.get("client_id"));
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!client || !client.redirectUris.includes(redirectUri))
    return bad("The connector is not recognised.");
  const state = (params.get("state") ?? "").slice(0, 512);
  const reject = (error: string, description: string) => {
    const target = new URL(redirectUri);
    target.searchParams.set("error", error);
    target.searchParams.set("error_description", description);
    if (state) target.searchParams.set("state", state);
    target.searchParams.set("iss", urls.origin);
    return NextResponse.redirect(target, { status: 303 });
  };
  const challenge = params.get("code_challenge") ?? "";
  const resource = params.get("resource") ?? urls.resource;
  let failure: Validated | null = null;
  if (params.get("response_type") !== "code")
    failure = {
      ok: false,
      page: reject("unsupported_response_type", "Only code is supported.")
    };
  else if (
    params.get("code_challenge_method") !== "S256" ||
    !isValidChallenge(challenge)
  )
    failure = {
      ok: false,
      page: reject("invalid_request", "PKCE with S256 is required.")
    };
  else if (resource !== urls.resource)
    failure = {
      ok: false,
      page: reject("invalid_target", "Unknown resource.")
    };
  if (failure) return failure;
  return {
    ok: true,
    clientName: client.name,
    fields: {
      client_id: client.id,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      state,
      resource
    },
    reject
  };
}

export async function GET(request: Request) {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  const limit = rateLimit(
    `authorize:${loginThrottleKeyFor(request.headers)}`,
    remoteMcpLimits.authorizePerMinute,
    60 * 1000
  );
  if (!limit.allowed) return html(errorPage("Too many requests."), 429);
  // The owner cookie is SameSite=Strict, so it is not sent when Claude opens
  // this URL from another site. Hop once through a same-site page so the
  // browser attaches it. Same-origin requests never hop, so there is no loop.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    const url = new URL(request.url);
    return html(bouncePage(`${urls.origin}${url.pathname}${url.search}`));
  }
  const validated = await validate(new URL(request.url).searchParams, urls);
  if (!validated.ok) return validated.page;
  if (!(await optionalOwnerSession())) return html(signInPage(), 401);
  return html(consentPage(validated.clientName, validated.fields));
}

export async function POST(request: Request) {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  try {
    assertSameOrigin(
      request.headers,
      process.env.PERSONALHUB_TRUST_PROXY === "true"
    );
  } catch {
    return html(errorPage("This request did not come from PersonalHub."), 403);
  }
  const session = await optionalOwnerSession();
  if (!session) return html(signInPage(), 401);
  const text = await boundedText(request, 8 * 1024);
  if (text === null) return html(errorPage("Request is too large."), 413);
  const form = new URLSearchParams(text);
  const validated = await validate(form, urls);
  if (!validated.ok) return validated.page;
  if (form.get("decision") !== "approve") {
    logEvent("info", "remote_mcp_consent_denied", {
      clientId: validated.fields.client_id
    });
    return validated.reject("access_denied", "The owner declined access.");
  }
  const code = await createAuthorizationCode({
    clientId: validated.fields.client_id,
    ownerId: session.ownerId,
    redirectUri: validated.fields.redirect_uri,
    codeChallenge: validated.fields.code_challenge,
    groups: ["ping"],
    resource: validated.fields.resource
  });
  logEvent("info", "remote_mcp_consent_approved", {
    clientId: validated.fields.client_id
  });
  const target = new URL(validated.fields.redirect_uri);
  target.searchParams.set("code", code);
  if (validated.fields.state)
    target.searchParams.set("state", validated.fields.state);
  target.searchParams.set("iss", urls.origin);
  return NextResponse.redirect(target, { status: 303 });
}
