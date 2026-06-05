import { describe, expect, it } from "vitest";

import { resolvePlatformStateSqliteConfig } from "../config.js";

describe("resolvePlatformStateSqliteConfig", () => {
  it("uses sqlite defaults and gateway state dir fallback", () => {
    const config = resolvePlatformStateSqliteConfig({
      ENGRAM_GATEWAY_STATE_DIR: "/tmp/engram-sqlite",
      ENGRAM_PLATFORM_STATE_FILE: "/tmp/engram-sqlite/gateway-state.sqlite"
    });

    expect(config.filePath).toContain("/tmp/engram-sqlite/gateway-state.sqlite");
    expect(config.journalMode).toBe("WAL");
    expect(config.busyTimeoutMs).toBe(5000);
  });
});
