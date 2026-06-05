import { writeFile, appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { evaluateToolApproval, resolveToolPath } from "../tool-context.js";

export function createFileWriteTool(): RegisteredTool {
  return {
    name: "file_write",
    toolset: "default",
    description: "Create, overwrite, or append to a file.",
    schema: {
      name: "file_write",
      description: "Create or overwrite a file. Use mode=append to add content. Directories are auto-created.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          content: { type: "string", description: "Content to write" },
          mode: { type: "string", enum: ["overwrite", "append", "prepend"], description: "Write mode (default overwrite)" }
        },
        required: ["path", "content"]
      },
      required: ["path", "content"]
    },
    capabilities: ["destructive", "filesystem"],
    requiresApproval: true,
    async handler(args): Promise<ToolExecutionResult> {
      const pathResult = resolveToolPath(String(args.path ?? ""), "write");
      const content = String(args.content ?? "");
      const mode = String(args.mode ?? "overwrite");

      if (!pathResult.ok) {
        return { output: `Error: ${pathResult.error}`, exitCode: 1 };
      }
      const filePath = pathResult.path;

      const approval = evaluateToolApproval({
        toolName: "file_write",
        command: `${mode}:${filePath}`,
        isDestructive: true
      });
      if (!approval.allowed) {
        return { output: `Error: ${approval.reason ?? "Approval required"}`, exitCode: 1 };
      }

      try {
        await mkdir(dirname(filePath), { recursive: true });
      } catch {
        // directory may already exist
      }

      try {
        if (mode === "append") {
          await appendFile(filePath, content);
        } else if (mode === "prepend") {
          const { readFile } = await import("node:fs/promises");
          let existing = "";
          try { existing = await readFile(filePath, "utf-8"); } catch { /* new file */ }
          await writeFile(filePath, content + existing);
        } else {
          await writeFile(filePath, content);
        }
        return { output: `Written ${content.length} bytes to ${filePath} (mode: ${mode})`, exitCode: 0 };
      } catch (err: unknown) {
        return { output: `Error writing ${filePath}: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
