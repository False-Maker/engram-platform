import z from "zod";

import { Agent } from "../agent/index.js";
import { BusEvent } from "../bus/bus-event.js";
import { LSP } from "../lsp/index.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { Snapshot } from "../snapshot/index.js";
import { NamedError } from "../util/named-error.js";
import { MessageID, PartID, SessionID } from "./schema.js";

export namespace MessageV2 {
  export function isMedia(mime: string) {
    return mime.startsWith("image/") || mime === "application/pdf";
  }

  export const OutputLengthError = NamedError.create("MessageOutputLengthError", z.object({}));
  export const AbortedError = NamedError.create("MessageAbortedError", z.object({ message: z.string() }));
  export const StructuredOutputError = NamedError.create(
    "StructuredOutputError",
    z.object({
      message: z.string(),
      retries: z.number()
    })
  );
  export const AuthError = NamedError.create(
    "ProviderAuthError",
    z.object({
      providerID: z.string(),
      message: z.string()
    })
  );
  export const APIError = NamedError.create(
    "APIError",
    z.object({
      message: z.string(),
      statusCode: z.number().optional(),
      isRetryable: z.boolean(),
      responseHeaders: z.record(z.string(), z.string()).optional(),
      responseBody: z.string().optional(),
      metadata: z.record(z.string(), z.string()).optional()
    })
  );
  export type APIError = z.infer<typeof APIError.Schema>;

  export const ContextOverflowError = NamedError.create(
    "ContextOverflowError",
    z.object({
      message: z.string(),
      responseBody: z.string().optional()
    })
  );

  export const OutputFormatText = z
    .object({
      type: z.literal("text")
    })
    .meta({
      ref: "OutputFormatText"
    });

  export const OutputFormatJsonSchema = z
    .object({
      type: z.literal("json_schema"),
      schema: z.record(z.string(), z.any()).meta({ ref: "JSONSchema" }),
      retryCount: z.number().int().min(0).default(2)
    })
    .meta({
      ref: "OutputFormatJsonSchema"
    });

  export const Format = z.discriminatedUnion("type", [OutputFormatText, OutputFormatJsonSchema]).meta({
    ref: "OutputFormat"
  });
  export type OutputFormat = z.infer<typeof Format>;

  const PartBase = z.object({
    id: PartID.zod,
    sessionID: SessionID.zod,
    messageID: MessageID.zod
  });

  export const SnapshotPart = PartBase.extend({
    type: z.literal("snapshot"),
    snapshot: z.string()
  }).meta({
    ref: "SnapshotPart"
  });
  export type SnapshotPart = z.infer<typeof SnapshotPart>;

  export const PatchPart = PartBase.extend({
    type: z.literal("patch"),
    hash: z.string(),
    files: z.string().array()
  }).meta({
    ref: "PatchPart"
  });
  export type PatchPart = z.infer<typeof PatchPart>;

  export const TextPart = PartBase.extend({
    type: z.literal("text"),
    text: z.string(),
    synthetic: z.boolean().optional(),
    ignored: z.boolean().optional(),
    time: z
      .object({
        start: z.number(),
        end: z.number().optional()
      })
      .optional(),
    metadata: z.record(z.string(), z.any()).optional()
  }).meta({
    ref: "TextPart"
  });
  export type TextPart = z.infer<typeof TextPart>;

  export const ReasoningPart = PartBase.extend({
    type: z.literal("reasoning"),
    text: z.string(),
    metadata: z.record(z.string(), z.any()).optional(),
    time: z.object({
      start: z.number(),
      end: z.number().optional()
    })
  }).meta({
    ref: "ReasoningPart"
  });
  export type ReasoningPart = z.infer<typeof ReasoningPart>;

  const FilePartSourceBase = z.object({
    text: z
      .object({
        value: z.string(),
        start: z.number().int(),
        end: z.number().int()
      })
      .meta({
        ref: "FilePartSourceText"
      })
  });

  export const FileSource = FilePartSourceBase.extend({
    type: z.literal("file"),
    path: z.string()
  }).meta({
    ref: "FileSource"
  });

  export const SymbolSource = FilePartSourceBase.extend({
    type: z.literal("symbol"),
    path: z.string(),
    range: LSP.Range,
    name: z.string(),
    kind: z.number().int()
  }).meta({
    ref: "SymbolSource"
  });

  export const ResourceSource = FilePartSourceBase.extend({
    type: z.literal("resource"),
    clientName: z.string(),
    uri: z.string()
  }).meta({
    ref: "ResourceSource"
  });

  export const FilePartSource = z.discriminatedUnion("type", [FileSource, SymbolSource, ResourceSource]).meta({
    ref: "FilePartSource"
  });

  export const FilePart = PartBase.extend({
    type: z.literal("file"),
    mime: z.string(),
    filename: z.string().optional(),
    url: z.string(),
    source: FilePartSource.optional()
  }).meta({
    ref: "FilePart"
  });
  export type FilePart = z.infer<typeof FilePart>;

  export const AgentPart = PartBase.extend({
    type: z.literal("agent"),
    name: Agent.Name,
    source: z
      .object({
        value: z.string(),
        start: z.number().int(),
        end: z.number().int()
      })
      .optional()
  }).meta({
    ref: "AgentPart"
  });
  export type AgentPart = z.infer<typeof AgentPart>;

  export const CompactionPart = PartBase.extend({
    type: z.literal("compaction"),
    auto: z.boolean(),
    overflow: z.boolean().optional()
  }).meta({
    ref: "CompactionPart"
  });
  export type CompactionPart = z.infer<typeof CompactionPart>;

  export const SubtaskPart = PartBase.extend({
    type: z.literal("subtask"),
    prompt: z.string(),
    description: z.string(),
    agent: Agent.Name,
    model: z
      .object({
        providerID: ProviderID.zod,
        modelID: ModelID.zod
      })
      .optional(),
    command: z.string().optional()
  }).meta({
    ref: "SubtaskPart"
  });
  export type SubtaskPart = z.infer<typeof SubtaskPart>;

  export const RetryPart = PartBase.extend({
    type: z.literal("retry"),
    attempt: z.number(),
    error: APIError.Schema,
    time: z.object({
      created: z.number()
    })
  }).meta({
    ref: "RetryPart"
  });
  export type RetryPart = z.infer<typeof RetryPart>;

  export const StepStartPart = PartBase.extend({
    type: z.literal("step-start"),
    snapshot: z.string().optional()
  }).meta({
    ref: "StepStartPart"
  });
  export type StepStartPart = z.infer<typeof StepStartPart>;

  export const StepFinishPart = PartBase.extend({
    type: z.literal("step-finish"),
    reason: z.string(),
    snapshot: z.string().optional(),
    cost: z.number(),
    tokens: z.object({
      total: z.number().optional(),
      input: z.number(),
      output: z.number(),
      reasoning: z.number(),
      cache: z.object({
        read: z.number(),
        write: z.number()
      })
    })
  }).meta({
    ref: "StepFinishPart"
  });
  export type StepFinishPart = z.infer<typeof StepFinishPart>;

  export const ToolStatePending = z
    .object({
      status: z.literal("pending"),
      input: z.record(z.string(), z.any()),
      raw: z.string()
    })
    .meta({
      ref: "ToolStatePending"
    });
  export type ToolStatePending = z.infer<typeof ToolStatePending>;

  export const ToolStateRunning = z
    .object({
      status: z.literal("running"),
      input: z.record(z.string(), z.any()),
      title: z.string().optional(),
      metadata: z.record(z.string(), z.any()).optional(),
      time: z.object({
        start: z.number()
      })
    })
    .meta({
      ref: "ToolStateRunning"
    });
  export type ToolStateRunning = z.infer<typeof ToolStateRunning>;

  export const ToolStateCompleted = z
    .object({
      status: z.literal("completed"),
      input: z.record(z.string(), z.any()),
      output: z.string(),
      title: z.string(),
      metadata: z.record(z.string(), z.any()),
      time: z.object({
        start: z.number(),
        end: z.number(),
        compacted: z.number().optional()
      }),
      attachments: FilePart.array().optional()
    })
    .meta({
      ref: "ToolStateCompleted"
    });
  export type ToolStateCompleted = z.infer<typeof ToolStateCompleted>;

  export const ToolStateError = z
    .object({
      status: z.literal("error"),
      input: z.record(z.string(), z.any()),
      error: z.string(),
      metadata: z.record(z.string(), z.any()).optional(),
      time: z.object({
        start: z.number(),
        end: z.number()
      })
    })
    .meta({
      ref: "ToolStateError"
    });
  export type ToolStateError = z.infer<typeof ToolStateError>;

  export const ToolState = z
    .discriminatedUnion("status", [ToolStatePending, ToolStateRunning, ToolStateCompleted, ToolStateError])
    .meta({
      ref: "ToolState"
    });

  export const ToolPart = PartBase.extend({
    type: z.literal("tool"),
    callID: z.string(),
    tool: z.string(),
    state: ToolState,
    metadata: z.record(z.string(), z.any()).optional()
  }).meta({
    ref: "ToolPart"
  });
  export type ToolPart = z.infer<typeof ToolPart>;

  const Base = z.object({
    id: MessageID.zod,
    sessionID: SessionID.zod
  });

  export const User = Base.extend({
    role: z.literal("user"),
    time: z.object({
      created: z.number()
    }),
    format: Format.optional(),
    summary: z
      .object({
        title: z.string().optional(),
        body: z.string().optional(),
        diffs: Snapshot.FileDiff.array()
      })
      .optional(),
    agent: Agent.Name,
    model: z.object({
      providerID: ProviderID.zod,
      modelID: ModelID.zod
    }),
    system: z.string().optional(),
    tools: z.record(z.string(), z.boolean()).optional(),
    variant: z.string().optional()
  }).meta({
    ref: "UserMessage"
  });
  export type User = z.infer<typeof User>;

  export const Part = z
    .discriminatedUnion("type", [
      TextPart,
      SubtaskPart,
      ReasoningPart,
      FilePart,
      ToolPart,
      StepStartPart,
      StepFinishPart,
      SnapshotPart,
      PatchPart,
      AgentPart,
      RetryPart,
      CompactionPart
    ])
    .meta({
      ref: "Part"
    });
  export type Part = z.infer<typeof Part>;

  export const Assistant = Base.extend({
    role: z.literal("assistant"),
    time: z.object({
      created: z.number(),
      completed: z.number().optional()
    }),
    error: z
      .discriminatedUnion("name", [
        AuthError.Schema,
        NamedError.Unknown.Schema,
        OutputLengthError.Schema,
        AbortedError.Schema,
        StructuredOutputError.Schema,
        ContextOverflowError.Schema,
        APIError.Schema
      ])
      .optional(),
    parentID: MessageID.zod,
    modelID: ModelID.zod,
    providerID: ProviderID.zod,
    mode: z.string(),
    agent: Agent.Name,
    path: z.object({
      cwd: z.string(),
      root: z.string()
    }),
    summary: z.boolean().optional(),
    cost: z.number(),
    tokens: z.object({
      total: z.number().optional(),
      input: z.number(),
      output: z.number(),
      reasoning: z.number(),
      cache: z.object({
        read: z.number(),
        write: z.number()
      })
    }),
    structured: z.any().optional(),
    variant: z.string().optional(),
    finish: z.string().optional()
  }).meta({
    ref: "AssistantMessage"
  });
  export type Assistant = z.infer<typeof Assistant>;

  export const Info = z.discriminatedUnion("role", [User, Assistant]).meta({
    ref: "Message"
  });
  export type Info = z.infer<typeof Info>;

  export const Event = {
    Updated: BusEvent.define(
      "message.updated",
      z.object({
        info: Info
      })
    ),
    Removed: BusEvent.define(
      "message.removed",
      z.object({
        sessionID: SessionID.zod,
        messageID: MessageID.zod
      })
    ),
    PartUpdated: BusEvent.define(
      "message.part.updated",
      z.object({
        part: Part
      })
    ),
    PartDelta: BusEvent.define(
      "message.part.delta",
      z.object({
        sessionID: SessionID.zod,
        messageID: MessageID.zod,
        partID: PartID.zod,
        field: z.string(),
        delta: z.string()
      })
    ),
    PartRemoved: BusEvent.define(
      "message.part.removed",
      z.object({
        sessionID: SessionID.zod,
        messageID: MessageID.zod,
        partID: PartID.zod
      })
    )
  };

  export const WithParts = z.object({
    info: Info,
    parts: z.array(Part)
  });
  export type WithParts = z.infer<typeof WithParts>;

  export const AssistantWithParts = z
    .object({
      info: Assistant,
      parts: Part.array()
    })
    .meta({
      ref: "AssistantWithParts"
    });
  export type AssistantWithParts = z.infer<typeof AssistantWithParts>;

  export const ListQuery = z
    .object({
      limit: z.coerce
        .number()
        .int()
        .min(0)
        .optional()
        .meta({ description: "Maximum number of messages to return" }),
      before: z
        .string()
        .optional()
        .meta({ description: "Opaque cursor for loading older messages" })
        .refine(
          (value) => {
            if (!value) {
              return true;
            }

            try {
              cursor.decode(value);
              return true;
            } catch {
              return false;
            }
          },
          { message: "Invalid cursor" }
        )
    })
    .refine((value) => !value.before || value.limit !== undefined, {
      message: "before requires limit",
      path: ["before"]
    })
    .meta({
      ref: "MessageListQuery"
    });
  export type ListQuery = z.infer<typeof ListQuery>;

  export function shouldListAll(query: Pick<ListQuery, "limit">) {
    return query.limit === undefined || query.limit === 0;
  }

  export const PageInput = z.object({
    sessionID: SessionID.zod,
    limit: z.number().int().positive(),
    before: z.string().optional()
  });
  export type PageInput = z.infer<typeof PageInput>;

  export const PageResult = z.object({
    items: z.array(WithParts),
    more: z.boolean(),
    cursor: z.string().optional()
  });
  export type PageResult = z.infer<typeof PageResult>;

  export const PageHeaderNames = {
    Expose: "Access-Control-Expose-Headers",
    Link: "Link",
    NextCursor: "X-Next-Cursor"
  } as const;

  export const PAGE_HEADER_EXPOSE_VALUE = "Link, X-Next-Cursor";
  export const PAGE_LINK_RELATION = "next";

  export const PageLinkRelation = z.literal(PAGE_LINK_RELATION).meta({
    ref: "MessagePageLinkRelation"
  });
  export type PageLinkRelation = z.infer<typeof PageLinkRelation>;

  export const PageHeaders = z
    .object({
      [PageHeaderNames.Expose]: z.literal(PAGE_HEADER_EXPOSE_VALUE),
      [PageHeaderNames.Link]: z.string(),
      [PageHeaderNames.NextCursor]: z.string()
    })
    .meta({
      ref: "MessagePageHeaders"
    });
  export type PageHeaders = z.infer<typeof PageHeaders>;

  export const GetInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod
  });
  export type GetInput = z.infer<typeof GetInput>;

  export const RemoveInput = GetInput;
  export type RemoveInput = z.infer<typeof RemoveInput>;

  export const PartIdentity = z
    .object({
      sessionID: SessionID.zod,
      messageID: MessageID.zod,
      partID: PartID.zod
    })
    .meta({
      ref: "MessagePartIdentity"
    });
  export type PartIdentity = z.infer<typeof PartIdentity>;

  export const RemovePartInput = PartIdentity;
  export type RemovePartInput = z.infer<typeof RemovePartInput>;

  export const UpdatePartInput = Part;
  export type UpdatePartInput = z.infer<typeof UpdatePartInput>;

  export const UpdatePartDeltaInput = z
    .object({
      sessionID: SessionID.zod,
      messageID: MessageID.zod,
      partID: PartID.zod,
      field: z.string(),
      delta: z.string()
    })
    .meta({
      ref: "MessagePartDeltaInput"
    });
  export type UpdatePartDeltaInput = z.infer<typeof UpdatePartDeltaInput>;

  export const Cursor = z.object({
    id: MessageID.zod,
    time: z.number()
  });
  export type Cursor = z.infer<typeof Cursor>;

  export const cursor = {
    encode(input: Cursor) {
      const json = JSON.stringify(input);
      const btoaFn = (globalThis as { btoa?: (value: string) => string }).btoa;
      if (btoaFn) {
        return toBase64Url(btoaFn(json));
      }

      const BufferCtor = (globalThis as {
        Buffer?: { from(value: string, encoding?: string): { toString(encoding?: string): string } };
      }).Buffer;
      if (BufferCtor) {
        return BufferCtor.from(json, "utf8").toString("base64url");
      }

      throw new Error("No base64url encoder available");
    },
    decode(input: string) {
      const atobFn = (globalThis as { atob?: (value: string) => string }).atob;
      let json: string;

      if (atobFn) {
        json = atobFn(fromBase64Url(input));
      } else {
        const BufferCtor = (globalThis as {
          Buffer?: { from(value: string, encoding?: string): { toString(encoding?: string): string } };
        }).Buffer;
        if (!BufferCtor) {
          throw new Error("No base64url decoder available");
        }
        json = BufferCtor.from(input, "base64url").toString("utf8");
      }

      return Cursor.parse(JSON.parse(json));
    }
  };

  export function matchesPartIdentity(part: Pick<Part, "id" | "messageID" | "sessionID">, identity: PartIdentity) {
    return (
      part.id === identity.partID &&
      part.messageID === identity.messageID &&
      part.sessionID === identity.sessionID
    );
  }

  export function assertPartIdentity(
    part: Pick<Part, "id" | "messageID" | "sessionID">,
    identity: PartIdentity
  ): void {
    if (matchesPartIdentity(part, identity)) {
      return;
    }

    throw new Error(
      `Part mismatch: body.id='${part.id}' vs partID='${identity.partID}', body.messageID='${part.messageID}' vs messageID='${identity.messageID}', body.sessionID='${part.sessionID}' vs sessionID='${identity.sessionID}'`
    );
  }

  export function pageHeaders(input: { url: string | URL; limit: number; cursor?: string }): PageHeaders | undefined {
    if (!input.cursor) {
      return;
    }

    const url = typeof input.url === "string" ? new URL(input.url) : new URL(input.url.toString());
    url.searchParams.set("limit", input.limit.toString());
    url.searchParams.set("before", input.cursor);

    return {
      [PageHeaderNames.Expose]: PAGE_HEADER_EXPOSE_VALUE,
      [PageHeaderNames.Link]: `<${url.toString()}>; rel="${PAGE_LINK_RELATION}"`,
      [PageHeaderNames.NextCursor]: input.cursor
    };
  }

  export function findLastUser(messages: WithParts[]) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const item = messages[i];
      if (!item) {
        continue;
      }

      const info = item.info;
      if (info.role === "user") {
        return info;
      }
    }
  }

  export function lastUserAgent(messages: WithParts[]) {
    return findLastUser(messages)?.agent;
  }

  function toBase64Url(value: string) {
    return value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function fromBase64Url(value: string) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padding = (4 - (base64.length % 4)) % 4;
    return `${base64}${"=".repeat(padding)}`;
  }
}
