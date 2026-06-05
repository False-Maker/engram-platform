import type { JsonObject } from "@engram/shared-types";

export type ToolCapabilityTag =
  | "readonly"
  | "destructive"
  | "network"
  | "filesystem"
  | "shell"
  | "interruptible"
  | "concurrent_safe";

export type ToolSchema = {
  name: string;
  description: string;
  parameters: JsonObject;
  required?: string[];
};

export type ToolEntry = {
  name: string;
  toolset: string;
  schema: ToolSchema;
  capabilities: ToolCapabilityTag[];
  requiresApproval: boolean;
  requiresEnv?: string[];
  description: string;
};

export type ToolExecutionResult = {
  output: string;
  exitCode?: number;
  truncated?: boolean;
  metadata?: JsonObject;
};

export type ToolHandler = (args: JsonObject) => Promise<ToolExecutionResult>;

export type RegisteredTool = ToolEntry & {
  handler: ToolHandler;
  checkAvailability?: () => boolean;
};

export interface ToolRegistry {
  register(tool: RegisteredTool): void;
  get(name: string): RegisteredTool | undefined;
  listByToolset(toolset: string): readonly RegisteredTool[];
  listAll(): readonly RegisteredTool[];
  getSchemas(filter?: { toolset?: string; capabilities?: ToolCapabilityTag[] }): ToolSchema[];
}

export function createToolRegistry(): ToolRegistry {
  const tools = new Map<string, RegisteredTool>();
  const filterAvailable = (entries: RegisteredTool[]): RegisteredTool[] =>
    entries.filter((tool) => tool.checkAvailability?.() ?? true);

  return {
    register(tool) {
      tools.set(tool.name, tool);
    },
    get(name) {
      return tools.get(name);
    },
    listByToolset(toolset) {
      return filterAvailable([...tools.values()].filter(t => t.toolset === toolset));
    },
    listAll() {
      return filterAvailable([...tools.values()]);
    },
    getSchemas(filter) {
      let entries = filterAvailable([...tools.values()]);
      if (filter?.toolset) {
        entries = entries.filter(t => t.toolset === filter.toolset);
      }
      if (filter?.capabilities) {
        const required = new Set(filter.capabilities);
        entries = entries.filter(t => t.capabilities.some(c => required.has(c)));
      }
      return entries.map(t => t.schema);
    }
  };
}
