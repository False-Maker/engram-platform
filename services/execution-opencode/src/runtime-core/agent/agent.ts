import z from "zod";

import { Permission } from "../permission/index.js";
import { ModelID, ProviderID } from "../provider/schema.js";

export namespace Agent {
  export const Name = z.string().meta({
    ref: "AgentName"
  });
  export type Name = z.infer<typeof Name>;

  export const Mode = z
    .enum(["subagent", "primary", "all"])
    .meta({
      ref: "AgentMode"
    });
  export type Mode = z.infer<typeof Mode>;

  export const Model = z
    .object({
      modelID: ModelID.zod,
      providerID: ProviderID.zod
    })
    .meta({
      ref: "AgentModel"
    });
  export type Model = z.infer<typeof Model>;

  export const Info = z
    .object({
      name: Name,
      description: z.string().optional(),
      mode: Mode,
      native: z.boolean().optional(),
      hidden: z.boolean().optional(),
      topP: z.number().optional(),
      temperature: z.number().optional(),
      color: z.string().optional(),
      permission: Permission.Ruleset,
      model: Model.optional(),
      variant: z.string().optional(),
      prompt: z.string().optional(),
      options: z.record(z.string(), z.any()),
      steps: z.number().int().positive().optional()
    })
    .meta({
      ref: "Agent"
    });
  export type Info = z.infer<typeof Info>;
}
