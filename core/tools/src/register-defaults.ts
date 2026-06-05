import type { ToolRegistry } from "./tool-registry.js";
import type { ToolsetDefinition } from "./toolset.js";
import { createCodeRunTool } from "./tools/code-run.js";
import { createFileReadTool } from "./tools/file-read.js";
import { createFileWriteTool } from "./tools/file-write.js";
import { createFilePatchTool } from "./tools/file-patch.js";
import { createWebSearchTool } from "./tools/web-search.js";
import { createMemoryReadTool, type MemoryToolContext } from "./tools/memory-read.js";
import { createMemoryWriteTool, type MemoryWriteContext } from "./tools/memory-write.js";
import { createDelegateTaskTool } from "./tools/delegate-task.js";
import { createAskUserTool } from "./tools/ask-user.js";
import { createCronCreateTool } from "./tools/cron-create.js";
import { createCronListTool } from "./tools/cron-list.js";
import { createCronDeleteTool } from "./tools/cron-delete.js";

export type DefaultToolDependencies = {
  memory?: MemoryToolContext & MemoryWriteContext;
};

export function registerDefaultTools(
  registry: ToolRegistry,
  deps?: DefaultToolDependencies
): void {
  // Always-available tools
  registry.register(createCodeRunTool());
  registry.register(createFileReadTool());
  registry.register(createFileWriteTool());
  registry.register(createFilePatchTool());
  registry.register(createWebSearchTool());
  registry.register(createAskUserTool());
  registry.register(createDelegateTaskTool());
  registry.register(createCronCreateTool());
  registry.register(createCronListTool());
  registry.register(createCronDeleteTool());

  // Context-dependent tools
  if (deps?.memory) {
    registry.register(createMemoryReadTool(deps.memory));
    registry.register(createMemoryWriteTool(deps.memory));
  }
}

export const DEFAULT_TOOLSET_DEFINITIONS: ReadonlyMap<string, ToolsetDefinition> = new Map([
  ["default", {
    name: "default",
    description: "Full toolset for general-purpose agent tasks",
    tools: ["code_run", "file_read", "file_write", "file_patch", "web_search", "memory_read", "memory_write", "delegate_task", "cron_create", "cron_list", "cron_delete", "ask_user"]
  }],
  ["readonly", {
    name: "readonly",
    description: "Read-only tools for analysis tasks",
    tools: ["file_read", "web_search", "memory_read", "cron_list", "ask_user"]
  }],
  ["coding", {
    name: "coding",
    description: "Toolset for code editing tasks",
    tools: ["code_run", "file_read", "file_write", "file_patch", "ask_user"]
  }],
  ["research", {
    name: "research",
    description: "Toolset for research and information gathering",
    tools: ["file_read", "web_search", "memory_read", "memory_write", "ask_user"]
  }]
]);
