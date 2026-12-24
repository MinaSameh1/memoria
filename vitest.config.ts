import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    testTimeout: 15000,
    env: {
      MEMORIA_LOG_LEVEL: "silent",
      MEMORIA_OLLAMA_URL: "",
    },
  },
});
