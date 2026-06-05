import { describe, expect, it } from "vitest";

import { createToolRegistry } from "../tool-registry.js";
import { registerDefaultTools } from "../register-defaults.js";

describe("registerDefaultTools", () => {
  it("registers baseline tools without memory deps", () => {
    const registry = createToolRegistry();
    registerDefaultTools(registry);

    expect(registry.get("code_run")).toBeDefined();
    expect(registry.get("delegate_task")).toBeDefined();
    expect(registry.get("memory_read")).toBeUndefined();
  });
});
