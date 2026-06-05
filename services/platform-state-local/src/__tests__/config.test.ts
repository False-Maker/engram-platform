import { describe, expect, it } from "vitest";

import { resolvePlatformStateLocalConfig } from "../config.js";

describe("resolvePlatformStateLocalConfig", () => {
  it("uses gateway state dir fallback and reset flag", () => {
    const config = resolvePlatformStateLocalConfig({
      ENGRAM_GATEWAY_STATE_DIR: "/tmp/engram-state",
      ENGRAM_PLATFORM_STATE_RESET_ON_BOOT: "true"
    });

    expect(config.filePath).toContain("/tmp/engram-state/gateway-state.json");
    expect(config.resetOnBoot).toBe(true);
  });
});
