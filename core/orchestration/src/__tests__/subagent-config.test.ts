import { describe, expect, it } from "vitest";
import { defaultSubagentConfigRegistry } from "../subagent-config.js";

describe("defaultSubagentConfigRegistry", () => {
  it("returns the inherited model configuration for analysis subagents", () => {
    const config = defaultSubagentConfigRegistry.get("analysis");

    expect(config).toBeDefined();
    expect(config?.model).toBe("inherit");
  });

  it("returns a positive timeout for coding subagents", () => {
    const config = defaultSubagentConfigRegistry.get("coding");

    expect(config).toBeDefined();
    expect(config?.timeoutMs).toBeGreaterThan(0);
  });

  it("applies overrides without changing the other fields", () => {
    const base = defaultSubagentConfigRegistry.get("analysis");
    const overridden = defaultSubagentConfigRegistry.withOverride("analysis", {
      timeoutMs: 1000
    });

    expect(base).toBeDefined();
    expect(overridden).toBeDefined();
    expect(overridden?.timeoutMs).toBe(1000);
    expect(overridden?.name).toBe(base?.name);
    expect(overridden?.model).toBe(base?.model);
    expect(overridden?.maxTurns).toBe(base?.maxTurns);
    expect(overridden?.description).toBe(base?.description);
    expect(overridden?.systemPrompt).toBe(base?.systemPrompt);
    expect(overridden?.toolAllowlist).toEqual(base?.toolAllowlist);
    expect(overridden?.toolDenylist).toEqual(base?.toolDenylist);
  });

  it("returns undefined for unknown subagent purposes", () => {
    expect(defaultSubagentConfigRegistry.get("nonexistent" as any)).toBeUndefined();
  });
});
