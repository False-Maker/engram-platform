import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { NamedError } from "../util/named-error.js";

export namespace Worktree {
  export const Event = {
    Ready: BusEvent.define(
      "worktree.ready",
      z.object({
        name: z.string(),
        branch: z.string()
      })
    ),
    Failed: BusEvent.define(
      "worktree.failed",
      z.object({
        message: z.string()
      })
    )
  };

  export const Info = z
    .object({
      name: z.string(),
      branch: z.string(),
      directory: z.string()
    })
    .meta({
      ref: "Worktree"
    });
  export type Info = z.infer<typeof Info>;

  export const CreateInput = z
    .object({
      name: z.string().optional(),
      startCommand: z
        .string()
        .optional()
        .describe("Additional startup script to run after the project's start command")
    })
    .meta({
      ref: "WorktreeCreateInput"
    });
  export type CreateInput = z.infer<typeof CreateInput>;

  export const RemoveInput = z
    .object({
      directory: z.string()
    })
    .meta({
      ref: "WorktreeRemoveInput"
    });
  export type RemoveInput = z.infer<typeof RemoveInput>;

  export const ResetInput = z
    .object({
      directory: z.string()
    })
    .meta({
      ref: "WorktreeResetInput"
    });
  export type ResetInput = z.infer<typeof ResetInput>;

  export const NotGitError = NamedError.create(
    "WorktreeNotGitError",
    z.object({
      message: z.string()
    })
  );

  export const NameGenerationFailedError = NamedError.create(
    "WorktreeNameGenerationFailedError",
    z.object({
      message: z.string()
    })
  );

  export const CreateFailedError = NamedError.create(
    "WorktreeCreateFailedError",
    z.object({
      message: z.string()
    })
  );

  export const StartCommandFailedError = NamedError.create(
    "WorktreeStartCommandFailedError",
    z.object({
      message: z.string()
    })
  );

  export const RemoveFailedError = NamedError.create(
    "WorktreeRemoveFailedError",
    z.object({
      message: z.string()
    })
  );

  export const ResetFailedError = NamedError.create(
    "WorktreeResetFailedError",
    z.object({
      message: z.string()
    })
  );
}
