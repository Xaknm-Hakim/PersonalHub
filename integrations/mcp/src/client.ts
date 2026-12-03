import { z } from "zod";
import { defaultMaxResponseBytes, type AdapterConfig } from "./config.js";
import { errorEnvelope } from "./schemas.js";

export type ApiErrorCode =
  | "UNAUTHORIZED"
  | "INSUFFICIENT_SCOPE"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE";

/** Errors carry only safe, user-facing text: never the token or raw bodies. */
export class PersonalHubApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly fields?: Record<string, string>
  ) {
    super(message);
    this.name = "PersonalHubApiError";
  }
}

export const userAgent = "personalhub-mcp/0.1.0";

type Query = Record<string, string | number | undefined>;
type FetchLike = typeof fetch;

/**
 * Minimal GET-only client for PersonalHub's /api/v1. There is deliberately no
 * method for POST, PATCH, or DELETE.
 */
export class PersonalHubClient {
  constructor(
    private readonly config: Pick<
      AdapterConfig,
      "baseUrl" | "token" | "timeoutMs"
    > &
      Partial<Pick<AdapterConfig, "maxResponseBytes">>,
    private readonly fetchImpl: FetchLike = fetch
  ) {}

  /** `schema` validates the whole response body, e.g. `{ data, page }`. */
  async get<T extends z.ZodType>(
    path: string,
    schema: T,
    query: Query = {}
  ): Promise<z.infer<T>> {
    if (path.startsWith("/") || path.includes(".."))
      throw new Error("API paths must be relative to /api/v1/.");
    const url = new URL(path, this.config.baseUrl);
    for (const [key, value] of Object.entries(query))
      if (value !== undefined && value !== "")
        url.searchParams.set(key, String(value));

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.config.token}`,
          "user-agent": userAgent
        },
        // Never follow redirects: a redirect could forward the bearer token
        // to another host.
        redirect: "error",
        signal: AbortSignal.timeout(this.config.timeoutMs)
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError")
        throw new PersonalHubApiError(
          "TIMEOUT",
          "PersonalHub did not respond in time."
        );
      throw new PersonalHubApiError(
        "NETWORK_ERROR",
        "PersonalHub could not be reached."
      );
    }

    const body = await readJson(
      response,
      this.config.maxResponseBytes ?? defaultMaxResponseBytes
    );
    if (!response.ok) throw errorFor(response.status, body);

    const parsed = schema.safeParse(body);
    if (!parsed.success)
      throw new PersonalHubApiError(
        "INVALID_RESPONSE",
        "PersonalHub returned a response in an unexpected format."
      );
    return parsed.data as z.infer<T>;
  }
}

const tooLarge = () =>
  new PersonalHubApiError(
    "INVALID_RESPONSE",
    "PersonalHub returned a response that is too large."
  );

/**
 * Reads the body incrementally and stops as soon as `limit` bytes are
 * exceeded, cancelling the stream so the rest is never downloaded or buffered.
 * Content-Length is only an early hint: a missing or understated header cannot
 * bypass the limit because the bytes actually received are counted.
 */
export async function readBodyWithin(response: Response, limit: number) {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function readJson(response: Response, limit: number): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(contentType)) {
    // Never download a body we will not parse.
    await response.body?.cancel().catch(() => {});
    if (!response.ok) return null;
    throw new PersonalHubApiError(
      "INVALID_RESPONSE",
      "PersonalHub returned a non-JSON response."
    );
  }
  const text = await readBodyWithin(response, limit);
  try {
    return JSON.parse(text);
  } catch {
    if (!response.ok) return null;
    throw new PersonalHubApiError(
      "INVALID_RESPONSE",
      "PersonalHub returned malformed JSON."
    );
  }
}

function errorFor(status: number, body: unknown) {
  const envelope = errorEnvelope.safeParse(body);
  const detail = envelope.success ? envelope.data.error : undefined;
  if (status === 401)
    return new PersonalHubApiError(
      "UNAUTHORIZED",
      "PersonalHub rejected the API token. It may be missing, expired, or revoked."
    );
  if (status === 403)
    return new PersonalHubApiError(
      "INSUFFICIENT_SCOPE",
      "The API token does not have the read scope."
    );
  if (status === 404)
    return new PersonalHubApiError("NOT_FOUND", "The record was not found.");
  if (status === 422 || status === 400)
    return new PersonalHubApiError(
      "VALIDATION_ERROR",
      truncate(detail?.message ?? "PersonalHub rejected the request."),
      detail?.fields
    );
  return new PersonalHubApiError(
    "UNAVAILABLE",
    `PersonalHub is unavailable (HTTP ${status}).`
  );
}

const truncate = (value: string) =>
  value.length > 300 ? `${value.slice(0, 300)}…` : value;
