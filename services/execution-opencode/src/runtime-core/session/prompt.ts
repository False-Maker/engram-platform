import z from "zod";

import { Agent } from "../agent/index.js";
import { Command } from "../command/index.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { MessageV2 } from "./message-v2.js";
import { MessageID, SessionID } from "./schema.js";

export namespace SessionPrompt {
  export const TextPartInput = MessageV2.TextPart.omit({
    messageID: true,
    sessionID: true
  })
    .partial({
      id: true
    })
    .meta({
      ref: "TextPartInput"
    });
  export type TextPartInput = z.infer<typeof TextPartInput>;

  export const FilePartInput = MessageV2.FilePart.omit({
    messageID: true,
    sessionID: true
  })
    .partial({
      id: true
    })
    .meta({
      ref: "FilePartInput"
    });
  export type FilePartInput = z.infer<typeof FilePartInput>;

  export const AgentPartInput = MessageV2.AgentPart.omit({
    messageID: true,
    sessionID: true
  })
    .partial({
      id: true
    })
    .meta({
      ref: "AgentPartInput"
    });
  export type AgentPartInput = z.infer<typeof AgentPartInput>;

  export const SubtaskPartInput = MessageV2.SubtaskPart.omit({
    messageID: true,
    sessionID: true
  })
    .partial({
      id: true
    })
    .meta({
      ref: "SubtaskPartInput"
    });
  export type SubtaskPartInput = z.infer<typeof SubtaskPartInput>;

  export const PartInput = z.discriminatedUnion("type", [
    TextPartInput,
    FilePartInput,
    AgentPartInput,
    SubtaskPartInput
  ]);
  export type PartInput = z.infer<typeof PartInput>;

  export const PromptInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod.optional(),
    model: z
      .object({
        providerID: ProviderID.zod,
        modelID: ModelID.zod
      })
      .optional(),
    agent: Agent.Name.optional(),
    noReply: z.boolean().optional(),
    tools: z
      .record(z.string(), z.boolean())
      .optional()
      .describe("@deprecated tools and permissions have been merged, you can set permissions on the session itself now"),
    format: MessageV2.Format.optional(),
    system: z.string().optional(),
    variant: z.string().optional(),
    parts: z.array(PartInput)
  });
  export type PromptInput = z.infer<typeof PromptInput>;

  export const ShellInput = Command.ShellInput;
  export type ShellInput = z.infer<typeof ShellInput>;

  export const CommandPartInput = Command.PartInput;
  export type CommandPartInput = z.infer<typeof CommandPartInput>;

  export const CommandInput = Command.ExecuteInput;
  export type CommandInput = z.infer<typeof CommandInput>;
}
