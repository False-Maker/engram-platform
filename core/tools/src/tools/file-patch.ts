import { readFile, writeFile } from "node:fs/promises";
import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";
import { evaluateToolApproval, resolveToolPath } from "../tool-context.js";

export function createFilePatchTool(): RegisteredTool {
  return {
    name: "file_patch",
    toolset: "default",
    description: "Replace a unique content block in a file with new content.",
    schema: {
      name: "file_patch",
      description: "Replace old_content with new_content in a file. old_content must be unique. Read the file first to get exact content.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          old_content: { type: "string", description: "Exact content to replace (must be unique in file)" },
          new_content: { type: "string", description: "Replacement content" }
        },
        required: ["path", "old_content", "new_content"]
      },
      required: ["path", "old_content", "new_content"]
    },
    capabilities: ["destructive", "filesystem"],
    requiresApproval: true,
    async handler(args): Promise<ToolExecutionResult> {
      const pathResult = resolveToolPath(String(args.path ?? ""), "write");
      const oldContent = String(args.old_content ?? "");
      const newContent = String(args.new_content ?? "");

      if (!pathResult.ok) {
        return { output: `Error: ${pathResult.error}`, exitCode: 1 };
      }
      const filePath = pathResult.path;

      if (!oldContent) {
        return { output: "Error: old_content is required", exitCode: 1 };
      }

      const approval = evaluateToolApproval({
        toolName: "file_patch",
        command: filePath,
        isDestructive: true
      });
      if (!approval.allowed) {
        return { output: `Error: ${approval.reason ?? "Approval required"}`, exitCode: 1 };
      }

      try {
        const content = await readFile(filePath, "utf-8");
        const occurrences = content.split(oldContent).length - 1;

        if (occurrences === 0) {
          return { output: `Error: old_content not found in ${filePath}`, exitCode: 1 };
        }
        if (occurrences > 1) {
          return { output: `Error: old_content found ${occurrences} times in ${filePath} — must be unique`, exitCode: 1 };
        }

        const patched = content.replace(oldContent, newContent);
        await writeFile(filePath, patched);
        return { output: `Patched ${filePath}: replaced ${oldContent.length} chars with ${newContent.length} chars`, exitCode: 0 };
      } catch (err: unknown) {
        return { output: `Error: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
