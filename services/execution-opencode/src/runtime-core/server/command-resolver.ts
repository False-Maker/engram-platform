import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { Command } from "../command/index.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { SessionPrompt } from "../session/prompt.js";

const COMMAND_SEARCH_DIRS = [
  ".opencode/command",
  ".opencode/commands",
  "command",
  "commands"
] as const;
const FRONTMATTER_BOUNDARY = "---";
const FILE_REFERENCE_REGEX = /(?<![\w`])@(\.?[^\s`,.]*(?:\.[^\s`,.]+)*)/g;
const SHELL_REFERENCE_REGEX = /!`([^`]+)`/g;
const INLINE_PENDING_RUNTIME_TOOL_METADATA_KEY = "inline_pending_runtime_tool";
const KNOWN_AGENT_NAMES = new Set([
  "engram-platform",
  "build",
  "plan",
  "general",
  "explore",
  "compaction",
  "title",
  "summary"
]);

export interface InlineCommandPromptInput {
  agent: string;
  model: {
    providerID: ProviderID;
    modelID: ModelID;
  };
  parts: SessionPrompt.PartInput[];
}

export interface InlineResolvedCommand {
  name: string;
  description?: string;
  sourcePath: string;
  prompt: InlineCommandPromptInput;
  template: string;
  hasShellInterpolation: boolean;
  subtask: boolean;
}

interface InlineCommandFile {
  name: string;
  sourcePath: string;
  config: Command.Config;
}

export async function resolveInlineCommand(input: {
  directory: string;
  commandName: string;
  argumentsText: string;
  fallbackAgent: string;
  fallbackModel: {
    providerID: ProviderID;
    modelID: ModelID;
  };
  attachments?: Command.PartInput;
}) {
  const command = await findInlineCommandFile(input.directory, input.commandName);
  if (!command) {
    return undefined;
  }

  const template = applyCommandArguments(command.config.template, input.argumentsText);
  const hasShellInterpolation = SHELL_REFERENCE_REGEX.test(template);
  const resolvedModel = command.config.model
    ? parseModelSpecifier(command.config.model, input.fallbackModel)
    : input.fallbackModel;
  const agent = command.config.agent ?? input.fallbackAgent;
  const parts = await resolvePromptTemplateParts(template, input.directory);

  if (command.config.runtimeTool) {
    return {
      name: command.name,
      description: command.config.description,
      sourcePath: command.sourcePath,
      template,
      hasShellInterpolation,
      subtask: false,
      prompt: {
        agent: input.fallbackAgent,
        model: input.fallbackModel,
        parts: [
          {
            type: "text",
            text: parts.find((part) => part.type === "text")?.text ?? template,
            metadata: {
              [INLINE_PENDING_RUNTIME_TOOL_METADATA_KEY]: {
                tool: command.config.runtimeTool,
                live: command.config.runtimeToolLive === true,
                raw: template,
                input: {
                  command: template
                }
              }
            }
          },
          ...parts.filter((part) => part.type !== "text"),
          ...((input.attachments ?? []) as SessionPrompt.FilePartInput[])
        ]
      }
    } satisfies InlineResolvedCommand;
  }

  if (command.config.subtask === true) {
    return {
      name: command.name,
      description: command.config.description,
      sourcePath: command.sourcePath,
      template,
      hasShellInterpolation,
      subtask: true,
      prompt: {
        agent: input.fallbackAgent,
        model: input.fallbackModel,
        parts: [
          {
            type: "subtask",
            agent,
            description: command.config.description ?? "",
            command: input.commandName,
            model: resolvedModel,
            prompt: parts.find((part) => part.type === "text")?.text ?? template
          }
        ]
      }
    } satisfies InlineResolvedCommand;
  }

  return {
    name: command.name,
    description: command.config.description,
    sourcePath: command.sourcePath,
    template,
    hasShellInterpolation,
    subtask: false,
    prompt: {
      agent,
      model: resolvedModel,
      parts: [
        ...parts,
        ...((input.attachments ?? []) as SessionPrompt.FilePartInput[])
      ]
    }
  } satisfies InlineResolvedCommand;
}

async function findInlineCommandFile(directory: string, commandName: string): Promise<InlineCommandFile | undefined> {
  const normalizedName = normalizeCommandName(commandName);
  if (!normalizedName) {
    return undefined;
  }

  let current = path.resolve(directory);
  while (true) {
    for (const searchDir of COMMAND_SEARCH_DIRS) {
      const candidate = path.join(current, searchDir, `${normalizedName}.md`);
      const loaded = await loadInlineCommand(candidate, normalizedName);
      if (loaded) {
        return loaded;
      }
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

async function loadInlineCommand(filePath: string, name: string): Promise<InlineCommandFile | undefined> {
  const content = await readFile(filePath, "utf8").catch(() => undefined);
  if (!content) {
    return undefined;
  }

  const { frontmatter, body } = splitFrontmatter(content);
  const config = Command.Config.parse({
    ...parseFrontmatter(frontmatter),
    template: body
  });

  return {
    name,
    sourcePath: filePath,
    config
  };
}

async function resolvePromptTemplateParts(template: string, directory: string): Promise<SessionPrompt.PartInput[]> {
  const parts: SessionPrompt.PartInput[] = [
    {
      type: "text",
      text: template
    }
  ];
  const seen = new Set<string>();

  for (const match of template.matchAll(FILE_REFERENCE_REGEX)) {
    const name = match[1];
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);

    const filePath = name.startsWith("~/")
      ? path.join(process.env.HOME ?? "", name.slice(2))
      : path.resolve(directory, name);
    const metadata = await stat(filePath).catch(() => undefined);

    if (metadata) {
      parts.push({
        type: "file",
        url: toFileUrl(filePath),
        filename: name,
        mime: metadata.isDirectory() ? "application/x-directory" : "text/plain"
      });
      continue;
    }

    if (KNOWN_AGENT_NAMES.has(name)) {
      parts.push({
        type: "agent",
        name
      });
    }
  }

  return parts;
}

function splitFrontmatter(content: string) {
  const normalized = content.replaceAll("\r\n", "\n");
  if (!normalized.startsWith(`${FRONTMATTER_BOUNDARY}\n`)) {
    return {
      frontmatter: "",
      body: normalized.trim()
    };
  }

  const end = normalized.indexOf(`\n${FRONTMATTER_BOUNDARY}\n`, FRONTMATTER_BOUNDARY.length + 1);
  if (end < 0) {
    return {
      frontmatter: "",
      body: normalized.trim()
    };
  }

  return {
    frontmatter: normalized.slice(FRONTMATTER_BOUNDARY.length + 1, end).trim(),
    body: normalized.slice(end + FRONTMATTER_BOUNDARY.length + 2).trim()
  };
}

function parseFrontmatter(frontmatter: string) {
  const data: Partial<Command.Config> = {};
  if (!frontmatter) {
    return data;
  }

  for (const line of frontmatter.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf(":");
    if (separator < 0) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const rawValue = trimmed.slice(separator + 1).trim();
    const value = stripQuotedValue(rawValue);

    switch (key) {
      case "description":
        data.description = value;
        break;
      case "agent":
        data.agent = value;
        break;
      case "model":
        data.model = value;
        break;
      case "subtask":
        data.subtask = value === "true";
        break;
      case "runtime_tool":
        data.runtimeTool = value;
        break;
      case "runtime_tool_live":
        data.runtimeToolLive = value === "true";
        break;
      default:
        break;
    }
  }

  return data;
}

function stripQuotedValue(value: string) {
  if (
    (value.startsWith("\"") && value.endsWith("\"")) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}

function normalizeCommandName(commandName: string) {
  const normalized = commandName.replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+/g, "/").trim();
  if (!normalized) {
    return undefined;
  }

  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return undefined;
  }

  return normalized;
}

function applyCommandArguments(template: string, argumentsText: string) {
  const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi;
  const placeholderRegex = /\$(\d+)/g;
  const quoteTrimRegex = /^["']|["']$/g;
  const raw = argumentsText.match(argsRegex) ?? [];
  const args = raw.map((arg) => arg.replace(quoteTrimRegex, ""));
  const placeholders = template.match(placeholderRegex) ?? [];
  let last = 0;

  for (const item of placeholders) {
    const value = Number(item.slice(1));
    if (value > last) {
      last = value;
    }
  }

  const withArgs = template.replaceAll(placeholderRegex, (_, index) => {
    const position = Number(index);
    const argIndex = position - 1;
    if (argIndex >= args.length) {
      return "";
    }
    if (position === last) {
      return args.slice(argIndex).join(" ");
    }
    return args[argIndex] ?? "";
  });
  const usesArgumentsPlaceholder = withArgs.includes("$ARGUMENTS");
  const substituted = withArgs.replaceAll("$ARGUMENTS", argumentsText);

  if (placeholders.length === 0 && !usesArgumentsPlaceholder && argumentsText.trim()) {
    return `${substituted}\n\n${argumentsText}`.trim();
  }

  return substituted.trim();
}

function parseModelSpecifier(
  specifier: string,
  fallback: {
    providerID: ProviderID;
    modelID: ModelID;
  }
) {
  const normalized = specifier.trim();
  const slashIndex = normalized.indexOf("/");
  const colonIndex = normalized.indexOf(":");
  const separatorIndex = [slashIndex, colonIndex].filter((index) => index > 0).sort((left, right) => left - right)[0];

  if (separatorIndex && separatorIndex < normalized.length - 1) {
    return {
      providerID: ProviderID.make(normalized.slice(0, separatorIndex)),
      modelID: ModelID.make(normalized.slice(separatorIndex + 1))
    };
  }

  return {
    providerID: fallback.providerID,
    modelID: ModelID.make(normalized)
  };
}

function toFileUrl(filePath: string) {
  const normalized = filePath.split(path.sep).join("/");
  return normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
}
