import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { ProjectID } from "./schema.js";

export namespace Project {
  export const Info = z
    .object({
      id: ProjectID.zod,
      worktree: z.string(),
      vcs: z.literal("git").optional(),
      name: z.string().optional(),
      icon: z
        .object({
          url: z.string().optional(),
          override: z.string().optional(),
          color: z.string().optional()
        })
        .optional(),
      commands: z
        .object({
          start: z.string().optional().describe("Startup script to run when creating a new workspace (worktree)")
        })
        .optional(),
      time: z.object({
        created: z.number(),
        updated: z.number(),
        initialized: z.number().optional()
      }),
      sandboxes: z.array(z.string())
    })
    .meta({
      ref: "Project"
    });
  export type Info = z.infer<typeof Info>;

  export const Event = {
    Updated: BusEvent.define("project.updated", Info)
  };

  export const UpdateInput = z.object({
    projectID: ProjectID.zod,
    name: z.string().optional(),
    icon: Info.shape.icon.optional(),
    commands: Info.shape.commands.optional()
  });
  export type UpdateInput = z.infer<typeof UpdateInput>;
}
