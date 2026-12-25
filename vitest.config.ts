import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: { TELEGRAM_CHANNEL_ID: "@test_channel" },
  },
});
