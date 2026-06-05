import z from "zod";

import { Agent } from "../agent/index.js";
import { BusEvent } from "../bus/bus-event.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { MessageV2 } from "../session/message-v2.js";
import { MessageID, SessionID } from "../session/schema.js";

export namespace Command {
  export const Default = {
    INIT: "init" as Name
  };

  export const Name = z.string().meta({
    ref: "CommandName"
  });
  export type Name = z.infer<typeof Name>;

  export const ModelSpecifier = z.string().meta({
    ref: "CommandModelSpecifier"
  });
  export type ModelSpecifier = z.infer<typeof ModelSpecifier>;

  export const Model = z
    .object({
      providerID: ProviderID.zod,
      modelID: ModelID.zod
    })
    .meta({
      ref: "CommandModel"
    });
  export type Model = z.infer<typeof Model>;

  export const Config = z
    .object({
      template: z.string(),
      description: z.string().optional(),
      agent: Agent.Name.optional(),
      model: ModelSpecifier.optional(),
      subtask: z.boolean().optional(),
      runtimeTool: z.string().optional(),
      runtimeToolLive: z.boolean().optional()
    })
    .meta({
      ref: "CommandConfig"
    });
  export type Config = z.infer<typeof Config>;

  export const FilePartInput = MessageV2.FilePart.omit({
    messageID: true,
    sessionID: true
  })
    .partial({
      id: true
    })
    .meta({
      ref: "CommandFilePartInput"
    });
  export type FilePartInput = z.infer<typeof FilePartInput>;

  export const PartInput = z
    .array(
      z.discriminatedUnion("type", [
        FilePartInput
      ])
    )
    .optional()
    .meta({
      ref: "CommandPartInput"
    });
  export type PartInput = z.infer<typeof PartInput>;

  export const ShellInput = z
    .object({
      sessionID: SessionID.zod,
      agent: Agent.Name,
      model: Model.optional(),
      command: z.string()
    })
    .meta({
      ref: "ShellInput"
    });
  export type ShellInput = z.infer<typeof ShellInput>;

  export const ExecuteInput = z
    .object({
      messageID: MessageID.zod.optional(),
      sessionID: SessionID.zod,
      agent: Agent.Name.optional(),
      model: ModelSpecifier.optional(),
      arguments: z.string(),
      command: Name,
      variant: z.string().optional(),
      parts: PartInput
    })
    .meta({
      ref: "CommandInput"
    });
  export type ExecuteInput = z.infer<typeof ExecuteInput>;

  export const Event = {
    Executed: BusEvent.define(
      "command.executed",
      z.object({
        name: Name,
        sessionID: SessionID.zod,
        arguments: z.string(),
        messageID: MessageID.zod
      })
    )
  };
}
