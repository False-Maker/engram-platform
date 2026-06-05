import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { LocalOpencodeRuntimeClient } from "../local-client.js";

describe("LocalOpencodeRuntimeClient instruction-derived writes", () => {
  it("writes a requested file when the prompt contains an explicit file-write instruction", async () => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), "engram-opencode-local-"));
    const client = new LocalOpencodeRuntimeClient();

    const result = await client.prompt({
      sessionId: "session_instruction_derived",
      directory: workspaceDir,
      parts: [
        {
          type: "text",
          text: "Create a tiny TypeScript file under apps/gateway/.engram-opencode named smoke-check.ts that exports const smokeCheck = true;"
        }
      ],
      context: {
        taskId: "task_instruction_derived",
        runId: "run_instruction_derived",
        sessionId: "session_instruction_derived",
        instruction:
          "Create a tiny TypeScript file under apps/gateway/.engram-opencode named smoke-check.ts that exports const smokeCheck = true;"
      }
    });

    const writtenFile = path.join(
      workspaceDir,
      "apps/gateway/.engram-opencode/smoke-check.ts"
    );
    const content = await readFile(writtenFile, "utf8");

    expect(result.status).toBe("success");
    expect(result.summary).toContain("smoke-check.ts");
    expect(content).toBe("export const smokeCheck = true;\n");
  });
});
