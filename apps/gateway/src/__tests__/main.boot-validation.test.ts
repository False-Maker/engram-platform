import { describe, expect, it } from "vitest";

import {
  assertGatewayExternalDependencyBootHealth,
  resolveGatewayExternalDependencyBootValidation
} from "../main.js";

describe("gateway external dependency boot validation", () => {
  it("skips boot validation in development when validateOnBoot is not enabled", () => {
    expect(resolveGatewayExternalDependencyBootValidation(false, "development")).toBe(false);
  });

  it("fails closed in development when validateOnBoot is explicitly enabled", () => {
    expect(resolveGatewayExternalDependencyBootValidation(true, "development")).toBe(true);
  });

  it("fails closed in production even when validateOnBoot is disabled", () => {
    expect(resolveGatewayExternalDependencyBootValidation(false, "production")).toBe(true);
  });

  it("throws when a validated external dependency health check fails", () => {
    expect(() => assertGatewayExternalDependencyBootHealth("Memory Graph", {
      ok: false,
      detail: "connect ECONNREFUSED 127.0.0.1:8100"
    })).toThrow("Memory Graph health check failed: connect ECONNREFUSED 127.0.0.1:8100");

    expect(() => assertGatewayExternalDependencyBootHealth("OpenCode", {
      ok: false,
      detail: "runtime unavailable"
    })).toThrow("OpenCode health check failed: runtime unavailable");
  });

  it("does not throw when a validated external dependency is healthy", () => {
    expect(() => assertGatewayExternalDependencyBootHealth("Memory Graph", {
      ok: true,
      detail: "reachable"
    })).not.toThrow();
  });
});
