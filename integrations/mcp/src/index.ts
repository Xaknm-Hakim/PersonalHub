#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, loadConfig } from "./config.js";
import { PersonalHubClient } from "./client.js";
import { createServer } from "./server.js";

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    // stdout is the MCP channel; diagnostics go to stderr only.
    console.error(
      error instanceof ConfigError
        ? `personalhub-mcp: ${error.message}`
        : "personalhub-mcp: invalid configuration."
    );
    process.exit(2);
  }
  const server = createServer(new PersonalHubClient(config), config.tools);
  await server.connect(new StdioServerTransport());
  console.error(
    `personalhub-mcp: ready (${config.baseUrl.origin}; tools: ${[...config.tools].join(", ")})`
  );
}

main().catch(() => {
  console.error("personalhub-mcp: failed to start.");
  process.exit(1);
});
