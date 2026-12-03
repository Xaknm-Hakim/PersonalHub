import { describe, expect, it, vi } from "vitest";
import { PersonalHubApiError, PersonalHubClient } from "../src/client.js";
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
      json({ data: { today: "nope" } }),
      new Response("{}", {
        headers: {
          "content-type": "application/json",
          "content-length": String(10 * 1024 * 1024)
        }
      })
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
