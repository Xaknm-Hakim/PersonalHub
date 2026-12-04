import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { token } from "./fixtures.js";

const base = {
  PERSONALHUB_API_URL: "https://hub.example.test",
  PERSONALHUB_API_TOKEN: token
};

describe("adapter configuration", () => {
  it("defaults to the smallest tool set and normalises the base URL", () => {
    const config = loadConfig(base);
    expect(config.baseUrl.href).toBe("https://hub.example.test/api/v1/");
    expect([...config.tools]).toEqual(["today", "upcoming"]);
    expect(config.timeoutMs).toBe(10_000);
    expect(
      loadConfig({
        ...base,
        PERSONALHUB_API_URL: "https://hub.example.test/api/v1/"
      }).baseUrl.href
    ).toBe("https://hub.example.test/api/v1/");
  });

  it("requires a well-formed token without echoing it", () => {
    expect(() => loadConfig({ ...base, PERSONALHUB_API_TOKEN: "" })).toThrow(
      ConfigError
    );
    try {
      loadConfig({ ...base, PERSONALHUB_API_TOKEN: "sk-not-a-hub-token" });
      throw new Error("expected failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as Error).message).not.toContain("sk-not-a-hub-token");
    }
  });

  it("requires HTTPS except on loopback, and rejects embedded credentials", () => {
    for (const url of [
      "http://hub.example.test",
      "ftp://hub.example.test",
      "https://user:pass@hub.example.test",
      "https://hub.example.test/?token=x",
      "https://hub.example.test/other/path",
      "not a url"
    ])
      expect(() => loadConfig({ ...base, PERSONALHUB_API_URL: url })).toThrow(
        ConfigError
      );
    expect(
      loadConfig({ ...base, PERSONALHUB_API_URL: "http://localhost:3000" })
        .baseUrl.href
    ).toBe("http://localhost:3000/api/v1/");
  });

  it("enables only known tool groups", () => {
    expect([
      ...loadConfig({
        ...base,
        PERSONALHUB_MCP_TOOLS: "today, upcoming,tasks,projects,activity"
      }).tools
    ]).toHaveLength(5);
    expect(() =>
      loadConfig({ ...base, PERSONALHUB_MCP_TOOLS: "today,create_task" })
    ).toThrow(/create_task/);
  });

  it("bounds the request timeout", () => {
    expect(() =>
      loadConfig({ ...base, PERSONALHUB_API_TIMEOUT_MS: "5" })
    ).toThrow(ConfigError);
    expect(
      loadConfig({ ...base, PERSONALHUB_API_TIMEOUT_MS: "2000" }).timeoutMs
    ).toBe(2000);
  });

  it("bounds the response size ceiling", () => {
    expect(loadConfig(base).maxResponseBytes).toBe(2 * 1024 * 1024);
    expect(
      loadConfig({ ...base, PERSONALHUB_API_MAX_RESPONSE_BYTES: "131072" })
        .maxResponseBytes
    ).toBe(131072);
    for (const value of ["1", "abc", String(64 * 1024 * 1024)])
      expect(() =>
        loadConfig({ ...base, PERSONALHUB_API_MAX_RESPONSE_BYTES: value })
      ).toThrow(ConfigError);
  });
});
