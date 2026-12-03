import { describe, expect, it, vi } from "vitest";
import {
  PersonalHubApiError,
  PersonalHubClient,
  readBodyWithin
} from "../src/client.js";
import { dataOf, listOf, taskSummary, todayResponse } from "../src/schemas.js";
import { json, planning, task, token } from "./fixtures.js";

const config = {
  baseUrl: new URL("https://hub.example.test/api/v1/"),
  token,
  timeoutMs: 1000
};

function clientWith(response: Response | (() => Promise<Response>)) {
  const fetchMock = vi.fn(async () =>
    typeof response === "function" ? response() : response
  );
  return {
    client: new PersonalHubClient(config, fetchMock as unknown as typeof fetch),
    fetchMock
  };
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as PersonalHubApiError;
  }
  throw new Error("expected failure");
}

describe("PersonalHub API client", () => {
  it("sends an authenticated GET without following redirects", async () => {
    const { client, fetchMock } = clientWith(
      json({ data: { today: [planning], overdue: [] } })
    );
    const result = await client.get("today", dataOf(todayResponse));
    expect(result.data.today[0]).not.toHaveProperty("href");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit
    ];
    expect(url.href).toBe("https://hub.example.test/api/v1/today");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${token}`
    );
  });

  it("encodes query parameters and drops empty ones", async () => {
    const { client, fetchMock } = clientWith(
      json({ data: [task], page: { limit: 5, nextCursor: null } })
    );
    const result = await client.get("tasks", listOf(taskSummary), {
      q: "a&b=c",
      status: undefined,
      limit: 5
    });
    expect(result.data[0]).not.toHaveProperty("description");
    const url = (fetchMock.mock.calls[0] as unknown as [URL])[0];
    expect(url.searchParams.get("q")).toBe("a&b=c");
    expect(url.searchParams.has("status")).toBe(false);
  });

  it("refuses absolute or traversing paths", async () => {
    const { client } = clientWith(json({ data: [] }));
    await expect(client.get("/today", dataOf(todayResponse))).rejects.toThrow();
    await expect(
      client.get("../admin", dataOf(todayResponse))
    ).rejects.toThrow();
  });

  it.each([
    [401, "UNAUTHORIZED"],
    [403, "INSUFFICIENT_SCOPE"],
    [404, "NOT_FOUND"],
    [500, "UNAVAILABLE"],
    [503, "UNAVAILABLE"]
  ])("maps HTTP %i to %s without leaking the token", async (status, code) => {
    const { client } = clientWith(
      json({ error: { code: "X", message: `secret ${token}` } }, status)
    );
    const error = await failure(client.get("today", dataOf(todayResponse)));
    expect(error).toBeInstanceOf(PersonalHubApiError);
    expect(error.code).toBe(code);
    expect(error.message).not.toContain(token);
  });

  it("passes through safe validation details", async () => {
    const { client } = clientWith(
      json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Please correct the highlighted fields.",
            fields: { limit: "Limit must be at most 100." }
          }
        },
        422
      )
    );
    const error = await failure(client.get("tasks", listOf(taskSummary)));
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.fields).toEqual({ limit: "Limit must be at most 100." });
  });

  it("rejects malformed, non-JSON, unexpected, and oversized responses", async () => {
    const cases: Response[] = [
      new Response("{", { headers: { "content-type": "application/json" } }),
      new Response("<html>", { headers: { "content-type": "text/html" } }),
      json({ data: { today: "nope" } })
    ];
    for (const response of cases) {
      const { client } = clientWith(response);
      const error = await failure(client.get("today", dataOf(todayResponse)));
      expect(error.code).toBe("INVALID_RESPONSE");
    }
  });

  it("reports network failures and timeouts generically", async () => {
    const network = clientWith(async () => {
      throw new TypeError("fetch failed: getaddrinfo ENOTFOUND internal-host");
    });
    const networkError = await failure(
      network.client.get("today", dataOf(todayResponse))
    );
    expect(networkError.code).toBe("NETWORK_ERROR");
    expect(networkError.message).not.toContain("internal-host");

    const timeout = clientWith(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(
      (await failure(timeout.client.get("today", dataOf(todayResponse)))).code
    ).toBe("TIMEOUT");
  });
});

/**
 * A JSON body delivered in chunks, recording how many chunks the consumer
 * pulled and whether it cancelled the stream.
 */
function streamed(
  totalBytes: number,
  {
    chunkBytes = 64 * 1024,
    contentLength
  }: { chunkBytes?: number; contentLength?: string } = {}
) {
  const state = { pulled: 0, cancelled: false };
  // A syntactically valid JSON document of exactly totalBytes bytes.
  const text = `{"data":"${"x".repeat(Math.max(0, totalBytes - 11))}"}`;
  const bytes = new TextEncoder().encode(text);
  let position = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (position >= bytes.length) return controller.close();
      state.pulled++;
      controller.enqueue(bytes.slice(position, position + chunkBytes));
      position += chunkBytes;
    },
    cancel() {
      state.cancelled = true;
    }
  });
  const headers: Record<string, string> = {
    "content-type": "application/json"
  };
  if (contentLength !== undefined) headers["content-length"] = contentLength;
  return {
    response: new Response(body, { headers }),
    state,
    bytes: bytes.length
  };
}

describe("streaming response size limit", () => {
  const limit = 256 * 1024;

  it("stops reading and cancels a body without Content-Length once over the limit", async () => {
    const { response, state } = streamed(10 * 1024 * 1024);
    await expect(readBodyWithin(response, limit)).rejects.toMatchObject({
      code: "INVALID_RESPONSE"
    });
    expect(state.cancelled).toBe(true);
    // 256 KiB in 64 KiB chunks: the fifth chunk crosses the limit.
    expect(state.pulled).toBeLessThanOrEqual(6);
  });

  it("is not fooled by an understated Content-Length", async () => {
    const { response, state } = streamed(10 * 1024 * 1024, {
      contentLength: "100"
    });
    await expect(readBodyWithin(response, limit)).rejects.toMatchObject({
      code: "INVALID_RESPONSE"
    });
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThanOrEqual(6);
  });

  it("rejects an overstated Content-Length before reading any body", async () => {
    const { response, state } = streamed(1024, {
      contentLength: String(limit + 1)
    });
    await expect(readBodyWithin(response, limit)).rejects.toMatchObject({
      code: "INVALID_RESPONSE"
    });
    expect(state.pulled).toBe(0);
  });

  it("reads bodies within the limit with missing, accurate, or malformed Content-Length", async () => {
    for (const contentLength of [undefined, "garbage", "-5"]) {
      const { response } = streamed(limit - 10, { contentLength });
      const text = await readBodyWithin(response, limit);
      expect(JSON.parse(text).data).toHaveLength(limit - 21);
    }
    const exact = streamed(limit);
    exact.response.headers.set("content-length", String(exact.bytes));
    expect(await readBodyWithin(exact.response, limit)).toHaveLength(limit);
  });

  it("applies the configured ceiling through the client", async () => {
    const { response, state } = streamed(1024 * 1024);
    const client = new PersonalHubClient(
      { ...config, maxResponseBytes: 128 * 1024 },
      (async () => response) as unknown as typeof fetch
    );
    const error = await failure(client.get("today", dataOf(todayResponse)));
    expect(error.code).toBe("INVALID_RESPONSE");
    expect(error.message).toMatch(/too large/);
    expect(state.cancelled).toBe(true);
  });

  it("does not download non-JSON bodies", async () => {
    const { state } = streamed(1024);
    const body = new ReadableStream({
      pull() {
        state.pulled++;
      },
      cancel() {
        state.cancelled = true;
      }
    });
    const client = new PersonalHubClient(
      config,
      (async () =>
        new Response(body, {
          headers: { "content-type": "text/html" }
        })) as unknown as typeof fetch
    );
    expect(
      (await failure(client.get("today", dataOf(todayResponse)))).code
    ).toBe("INVALID_RESPONSE");
    expect(state.cancelled).toBe(true);
  });
});
