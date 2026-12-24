import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { registerMemoriaMcp } from "./mcp/register.js";
import { MemoriaStore } from "./services/store.js";

async function main() {
  const store = new MemoriaStore({
    dbPath: config.dbPath,
    exportDir: config.exportDir,
    readOnly: config.readOnly,
    ollamaUrl: config.ollamaUrl,
    embedModel: config.embedModel,
  });

  const server = new McpServer({
    name: "memoria",
    version: "0.1.0",
  });

  registerMemoriaMcp(server, store);

  const shutdown = () => {
    try {
      store.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info(
    {
      dbPath: config.dbPath,
      readOnly: config.readOnly,
      ollamaEnabled: store.embeddings.enabled,
    },
    "Memoria stdio MCP server running"
  );
}

main().catch((err) => {
  logger.fatal({ err }, "Failed to start Memoria stdio server");
  process.exit(1);
});
