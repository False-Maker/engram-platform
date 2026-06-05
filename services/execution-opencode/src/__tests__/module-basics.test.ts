import { describe, expect, it } from "vitest";

import * as entrypoint from "../index.js";
import {
  buildPendingShellRuntimeResumeUnimplementedDetail,
  buildPendingShellRuntimeStoreUnresolvedDetail,
  buildPendingToolRuntimeResumeUnimplementedDetail,
  buildPendingToolRuntimeStoreUnresolvedDetail
} from "../runtime-core/server/execution-copy.js";

describe("execution-opencode module basics", () => {
  it("does not expose the demo client on the public entrypoint", () => {
    expect("DemoOpencodeRuntimeClient" in entrypoint).toBe(false);
  });

  it("uses explicit non-recoverable runtime resume details", () => {
    expect(buildPendingToolRuntimeResumeUnimplementedDetail()).toBe(
      "Runtime-backed resume is unavailable in this runtime; start a new tool execution instead."
    );
    expect(buildPendingToolRuntimeResumeUnimplementedDetail("session-local mcp")).toBe(
      "Matched the session-local mcp runtime-resume handler, but this runtime cannot safely resume the tool; start a new execution instead."
    );
    expect(buildPendingToolRuntimeStoreUnresolvedDetail("session-local mcp", "running")).toBe(
      'The session-local mcp runtime store still reports status "running", so the pending tool could not be safely resumed.'
    );
    expect(buildPendingShellRuntimeResumeUnimplementedDetail()).toBe(
      "Matched the session-local shell runtime-resume handler, but this runtime cannot safely resume the shell command; start a new execution instead."
    );
    expect(buildPendingShellRuntimeStoreUnresolvedDetail("pending")).toBe(
      'The session-local shell runtime store still reports status "pending", so the pending shell command could not be safely resumed.'
    );
  });

  it("keeps the new details free of legacy not-implemented wording", () => {
    const details = [
      buildPendingToolRuntimeResumeUnimplementedDetail(),
      buildPendingToolRuntimeResumeUnimplementedDetail("session-local mcp"),
      buildPendingToolRuntimeStoreUnresolvedDetail("session-local mcp", "pending"),
      buildPendingShellRuntimeResumeUnimplementedDetail(),
      buildPendingShellRuntimeStoreUnresolvedDetail("running")
    ];

    for (const detail of details) {
      expect(detail.toLowerCase()).not.toContain("not implemented");
      expect(detail.toLowerCase()).not.toContain("not_implemented");
      expect(detail).toMatch(/could not be safely resumed|cannot safely resume|start a new/);
    }
  });
});
