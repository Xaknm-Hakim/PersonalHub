import { NextResponse } from "next/server";

const noStore = { "Cache-Control": "no-store", Pragma: "no-cache" } as const;

/** Identical 404 for every route when the feature is off or misconfigured. */
export const featureOff = () =>
  new NextResponse(null, { status: 404, headers: noStore });

export const oauthJson = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
) => NextResponse.json(body, { status, headers: { ...noStore, ...headers } });

export const oauthError = (
  error: string,
  description: string,
  status = 400,
  headers: Record<string, string> = {}
) => oauthJson({ error, error_description: description }, status, headers);

export const rateLimited = (retryAfterSeconds: number) =>
  oauthError("rate_limited", "Too many requests. Try again later.", 429, {
    "Retry-After": String(retryAfterSeconds)
  });

/** Reads a small request body without trusting Content-Length. */
export async function boundedText(request: Request, maxBytes: number) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).byteLength > maxBytes ? null : text;
}
