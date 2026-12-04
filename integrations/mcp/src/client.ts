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

    // One deadline covers the request and reading the whole response body,
    // so a server that sends headers and then stalls cannot hang a tool call.
    const signal = AbortSignal.timeout(this.config.timeoutMs);
    let response: Response;
    let body: unknown;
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
        signal
      });
    } catch (error) {
      throw transportFailure(
        error,
        signal,
        "PersonalHub could not be reached."
      );
    }
    try {
      body = await readJson(
        response,
        this.config.maxResponseBytes ?? defaultMaxResponseBytes,
        signal
      );
    } catch (error) {
      throw transportFailure(
        error,
        signal,
        "The connection to PersonalHub was interrupted."
      );
    }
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

/**
 * Maps a failure while fetching or reading the body to a generic error. The
 * deadline is checked first because runtimes report an aborted read in
 * different ways (TimeoutError, AbortError, or a plain TypeError). Underlying
 * messages, which can name internal hosts, are never forwarded.
 */
function transportFailure(
  error: unknown,
  signal: AbortSignal,
  networkMessage: string
) {
  if (error instanceof PersonalHubApiError) return error;
  if (
    signal.aborted ||
    (error instanceof Error && error.name === "TimeoutError")
  )
    return new PersonalHubApiError(
      "TIMEOUT",
      "PersonalHub did not respond in time."
    );
  return new PersonalHubApiError("NETWORK_ERROR", networkMessage);
}

/** Rejects with the signal's reason as soon as it aborts. */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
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
 *
 * When `signal` aborts, a pending read is abandoned and the stream cancelled,
 * even if the runtime does not tie the body to the request's signal.
 */
export async function readBodyWithin(
  response: Response,
  limit: number,
  signal?: AbortSignal
) {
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
      const { done, value } = await untilAborted(reader.read(), signal);
      if (done) break;
      received += value.byteLength;
      if (received > limit) throw tooLarge();
      chunks.push(value);
    }
  } catch (error) {
    // Stop the download on any failure: oversize, deadline, or broken stream.
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function readJson(
  response: Response,
  limit: number,
  signal?: AbortSignal
): Promise<unknown> {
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
  const text = await readBodyWithin(response, limit, signal);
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
  if (status === 422 || status === 400) {
    const fields = safeValidationFields(detail?.fields);
    return new PersonalHubApiError(
      "VALIDATION_ERROR",
      fields
        ? "PersonalHub rejected one or more request parameters."
        : "PersonalHub rejected the request.",
      fields
    );
  }
  return new PersonalHubApiError(
    "UNAVAILABLE",
    `PersonalHub is unavailable (HTTP ${status}).`
  );
}

/**
 * Adapter-owned descriptions for the query parameters this adapter sends.
 * Upstream validation messages and descriptions are never forwarded to the
 * agent: only the names of rejected parameters are read from the response,
 * and only names on this list are reported, using the tool's own parameter
 * name and the description below.
 */
export const validationFieldDescriptions: Readonly<
  Record<string, { parameter: string; description: string }>
> = Object.freeze({
  q: { parameter: "query", description: "The search text is not valid." },
  status: {
    parameter: "status",
    description: "The status filter is not valid."
  },
  priority: {
    parameter: "priority",
    description: "The priority filter is not valid."
  },
  projectId: {
    parameter: "projectId",
    description: "The project id is not valid."
  },
  entity: {
    parameter: "entity",
    description: "The entity filter is not valid."
  },
  since: {
    parameter: "since",
    description: "The since value must be an ISO 8601 date or date-time."
  },
  limit: {
    parameter: "limit",
    description: "The limit is outside the allowed range."
  },
  cursor: {
    parameter: "cursor",
    description:
      "The cursor is not valid or goes beyond the maximum depth. Repeat the request without a cursor."
  }
});

function safeValidationFields(fields: Record<string, string> | undefined) {
  if (!fields) return undefined;
  const safe: Record<string, string> = {};
  for (const name of Object.keys(fields)) {
    if (!Object.hasOwn(validationFieldDescriptions, name)) continue;
    const known = validationFieldDescriptions[name];
    safe[known.parameter] = known.description;
  }
  return Object.keys(safe).length > 0 ? safe : undefined;
}
