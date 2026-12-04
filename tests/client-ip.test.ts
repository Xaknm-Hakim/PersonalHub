import { describe, expect, it } from "vitest";
import {
  clientIpDiagnostics,
  clientIpSource,
  loginThrottleKeyFor,
  resolveClientIp,
  throttleSubject
} from "@/lib/security/client-ip";
import { validateServerEnvironment } from "@/lib/env";

const headers = (values: Record<string, string>) => new Headers(values);
const behindProxy = { PERSONALHUB_TRUST_PROXY: "true" };
const behindCloudflare = {
  PERSONALHUB_TRUST_PROXY: "true",
  PERSONALHUB_CLIENT_IP_HEADER: "cf-connecting-ip"
};

describe("client IP source configuration", () => {
  it("ignores proxy headers unless proxy trust is explicit", () => {
    expect(clientIpSource({})).toBe("direct");
    expect(
      clientIpSource({ PERSONALHUB_CLIENT_IP_HEADER: "cf-connecting-ip" })
    ).toBe("direct");
    expect(clientIpSource(behindProxy)).toBe("x-forwarded-for");
    expect(clientIpSource(behindCloudflare)).toBe("cf-connecting-ip");
  });

  it("rejects unknown header names at startup validation", () => {
    expect(() =>
      clientIpSource({
        PERSONALHUB_TRUST_PROXY: "true",
        PERSONALHUB_CLIENT_IP_HEADER: "x-real-ip"
      })
    ).toThrow(/PERSONALHUB_CLIENT_IP_HEADER/);
    expect(() =>
      validateServerEnvironment({
        PERSONALHUB_DATABASE_URL: "postgresql://app:secret@localhost/db",
        PERSONALHUB_CLIENT_IP_HEADER: "true-client-ip"
      })
    ).toThrow(/PERSONALHUB_CLIENT_IP_HEADER/);
  });
});

describe("client IP resolution", () => {
  it("uses the right-most X-Forwarded-For entry appended by the trusted proxy", () => {
    // Cloudflare appends the real address after any client-supplied values.
    expect(
      resolveClientIp(
        headers({ "x-forwarded-for": "1.2.3.4, 9.9.9.9, 203.0.113.7" }),
        "x-forwarded-for"
      )
    ).toBe("203.0.113.7");
  });

  it("rejects malformed, empty, or oversized forwarded values", () => {
    for (const value of [
      "",
      "not-an-ip",
      "203.0.113.7, ",
      "203.0.113.7:443",
      `${"1.1.1.1,".repeat(300)}1.1.1.1`
    ])
      expect(
        resolveClientIp(
          headers({ "x-forwarded-for": value }),
          "x-forwarded-for"
        )
      ).toBeNull();
  });

  it("reads CF-Connecting-IP only when configured", () => {
    const request = headers({
      "cf-connecting-ip": "2001:db8::1",
      "x-forwarded-for": "198.51.100.1"
    });
    expect(resolveClientIp(request, "cf-connecting-ip")).toBe("2001:db8::1");
    expect(resolveClientIp(request, "x-forwarded-for")).toBe("198.51.100.1");
    expect(resolveClientIp(request, "direct")).toBeNull();
    expect(
      resolveClientIp(
        headers({ "cf-connecting-ip": "1.1.1.1, 2.2.2.2" }),
        "cf-connecting-ip"
      )
    ).toBeNull();
  });
});

describe("throttle subjects", () => {
  it("keeps IPv4 addresses exact and maps IPv4-mapped IPv6 to IPv4", () => {
    expect(throttleSubject("203.0.113.7")).toBe("v4:203.0.113.7");
    expect(throttleSubject("::ffff:203.0.113.7")).toBe("v4:203.0.113.7");
  });

  it("groups IPv6 addresses by /64", () => {
    expect(throttleSubject("2001:db8:1:2:aaaa::1")).toBe(
      "v6:2001:0db8:0001:0002::/64"
    );
    expect(throttleSubject("2001:DB8:1:2:ffff:ffff:ffff:ffff")).toBe(
      throttleSubject("2001:db8:1:2::")
    );
    expect(throttleSubject("2001:db8:1:3::1")).not.toBe(
      throttleSubject("2001:db8:1:2::1")
    );
    expect(throttleSubject("::1")).toBe("v6:0000:0000:0000:0000::/64");
  });
});

describe("login throttle keys", () => {
  it("cannot be rotated by spoofing the left-most X-Forwarded-For entry", () => {
    const real = "203.0.113.7";
    const keys = new Set(
      ["10.0.0.1", "10.0.0.2", "192.0.2.55", "garbage"].map((spoofed) =>
        loginThrottleKeyFor(
          headers({ "x-forwarded-for": `${spoofed}, ${real}` }),
          behindProxy
        )
      )
    );
    expect(keys.size).toBe(1);
  });

  it("cannot be rotated by spoofing CF-Connecting-IP-adjacent headers", () => {
    const keys = new Set(
      ["10.0.0.1", "10.0.0.2"].map((spoofed) =>
        loginThrottleKeyFor(
          headers({
            "cf-connecting-ip": "203.0.113.7",
            "x-forwarded-for": spoofed,
            "x-real-ip": spoofed
          }),
          behindCloudflare
        )
      )
    );
    expect(keys.size).toBe(1);
  });

  it("separates genuinely different clients and is a hex digest", () => {
    const first = loginThrottleKeyFor(
      headers({ "x-forwarded-for": "203.0.113.7" }),
      behindProxy
    );
    const second = loginThrottleKeyFor(
      headers({ "x-forwarded-for": "203.0.113.8" }),
      behindProxy
    );
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it("falls back to one shared bucket when no trusted address exists", () => {
    const direct = loginThrottleKeyFor(
      headers({ "x-forwarded-for": "203.0.113.7" }),
      {}
    );
    expect(direct).toBe(
      loginThrottleKeyFor(headers({ "x-forwarded-for": "198.51.100.2" }), {})
    );
    expect(
      loginThrottleKeyFor(headers({ "x-forwarded-for": "bogus" }), behindProxy)
    ).toBe(direct);
  });
});

describe("client IP diagnostics", () => {
  it("reports header shape without any address", () => {
    const facts = clientIpDiagnostics(
      headers({
        "x-forwarded-for": "198.51.100.9, 203.0.113.7",
        "cf-connecting-ip": "203.0.113.7"
      })
    );
    expect(facts).toEqual({
      forwardedEntries: 2,
      hasCfConnectingIp: true,
      rightmostMatchesCfConnectingIp: true
    });
    expect(JSON.stringify(facts)).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });

  it("detects an extra proxy hop appended after the client", () => {
    expect(
      clientIpDiagnostics(
        headers({
          "x-forwarded-for": "203.0.113.7, 10.0.0.5",
          "cf-connecting-ip": "203.0.113.7"
        })
      ).rightmostMatchesCfConnectingIp
    ).toBe(false);
    expect(clientIpDiagnostics(headers({}))).toEqual({
      forwardedEntries: 0,
      hasCfConnectingIp: false,
      rightmostMatchesCfConnectingIp: null
    });
  });
});
