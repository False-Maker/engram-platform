import { readFile, stat } from "node:fs/promises";
import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { resolveToolPath } from "../tool-context.js";

export function createFileReadTool(): RegisteredTool {
  return {
    name: "file_read",
    toolset: "default",
    description: "Read a file with optional line range and keyword search.",
    schema: {
      name: "file_read",
      description: "Read a file. Supports line range and keyword search. Always read before modifying.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path (relative or absolute)" },
          start: { type: "number", description: "Start line (1-based)" },
          count: { type: "number", description: "Number of lines to read (default 200)" },
          keyword: { type: "string", description: "Search for keyword, return first match with context" }
        },
        required: ["path"]
      },
      required: ["path"]
    },
    capabilities: ["readonly", "filesystem"],
    requiresApproval: false,
    async handler(args): Promise<ToolExecutionResult> {
      const pathResult = resolveToolPath(String(args.path ?? ""), "read");
      if (!pathResult.ok) {
        return { output: `Error: ${pathResult.error}`, exitCode: 1 };
      }
      const filePath = pathResult.path;

      try {
        await stat(filePath);
      } catch {
        return { output: `Error: file not found: ${filePath}`, exitCode: 1 };
      }

      const content = await readFile(filePath, "utf-8");
      const lines = content.split("\n");

      if (typeof args.keyword === "string" && args.keyword.length > 0) {
        const kw = args.keyword.toLowerCase();
        const matchIdx = lines.findIndex((l) => l.toLowerCase().includes(kw));
        if (matchIdx === -1) {
          return { output: `No match for "${args.keyword}" in ${filePath}`, exitCode: 0 };
        }
        const contextStart = Math.max(0, matchIdx - 5);
        const contextEnd = Math.min(lines.length, matchIdx + 15);
        const contextLines = lines.slice(contextStart, contextEnd)
          .map((l, i) => `${contextStart + i + 1}\t${l}`);
        return { output: contextLines.join("\n"), exitCode: 0 };
      }

      const start = Math.max(0, (typeof args.start === "number" ? args.start : 1) - 1);
      const count = typeof args.count === "number" ? args.count : 200;
      const slice = lines.slice(start, start + count);
      const numbered = slice.map((l, i) => `${start + i + 1}\t${l}`);
      const truncated = start + count < lines.length;

      return {
        output: numbered.join("\n") + (truncated ? `\n...(${lines.length - start - count} more lines)` : ""),
        exitCode: 0,
        truncated
      };
    }
  };
}
