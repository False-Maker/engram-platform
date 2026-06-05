import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { WorkspaceID } from "../control-plane/schema.js";
import { Permission } from "../permission/index.js";
import { ProjectID } from "../project/schema.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { Snapshot } from "../snapshot/index.js";
import { MessageV2 } from "./message-v2.js";
import { MessageID, PartID, SessionID } from "./schema.js";

export namespace Session {
  export const CreateInput = z
    .object({
      parentID: SessionID.zod.optional(),
      title: z.string().optional(),
      permission: Permission.Ruleset.optional(),
      workspaceID: WorkspaceID.zod.optional()
    })
    .optional();
  export type CreateInput = z.infer<typeof CreateInput>;

  export const ListInput = z.object({
    directory: z.string().optional(),
    workspaceID: WorkspaceID.zod.optional(),
    roots: z.boolean().optional(),
    start: z.number().optional(),
    search: z.string().optional(),
    limit: z.number().optional()
  });
  export type ListInput = z.infer<typeof ListInput>;

  export const GetInput = SessionID.zod;
  export type GetInput = z.infer<typeof GetInput>;

  export const ForkInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod.optional()
  });
  export type ForkInput = z.infer<typeof ForkInput>;

  export const InitializeInput = z.object({
    sessionID: SessionID.zod,
    modelID: ModelID.zod,
    providerID: ProviderID.zod,
    messageID: MessageID.zod
  });
  export type InitializeInput = z.infer<typeof InitializeInput>;

  export const ShareInput = SessionID.zod;
  export type ShareInput = z.infer<typeof ShareInput>;

  export const UnshareInput = SessionID.zod;
  export type UnshareInput = z.infer<typeof UnshareInput>;

  export const ChildrenInput = SessionID.zod;
  export type ChildrenInput = z.infer<typeof ChildrenInput>;

  export const RemoveInput = SessionID.zod;
  export type RemoveInput = z.infer<typeof RemoveInput>;

  export const SetTitleInput = z.object({
    sessionID: SessionID.zod,
    title: z.string()
  });
  export type SetTitleInput = z.infer<typeof SetTitleInput>;

  export const SetArchivedInput = z.object({
    sessionID: SessionID.zod,
    time: z.number().optional()
  });
  export type SetArchivedInput = z.infer<typeof SetArchivedInput>;

  export const SetPermissionInput = z.object({
    sessionID: SessionID.zod,
    permission: Permission.Ruleset
  });
  export type SetPermissionInput = z.infer<typeof SetPermissionInput>;

  export const SetRevertInput = z.object({
    sessionID: SessionID.zod,
    revert: z
      .object({
        messageID: MessageID.zod,
        partID: PartID.zod.optional(),
        snapshot: z.string().optional(),
        diff: z.string().optional()
      })
      .optional(),
    summary: z
      .object({
        additions: z.number(),
        deletions: z.number(),
        files: z.number(),
        diffs: Snapshot.FileDiff.array().optional()
      })
      .optional()
  });
  export type SetRevertInput = z.infer<typeof SetRevertInput>;

  export const ClearRevertInput = SessionID.zod;
  export type ClearRevertInput = z.infer<typeof ClearRevertInput>;

  export const SetSummaryInput = z.object({
    sessionID: SessionID.zod,
    summary: z
      .object({
        additions: z.number(),
        deletions: z.number(),
        files: z.number(),
        diffs: Snapshot.FileDiff.array().optional()
      })
      .optional()
  });
  export type SetSummaryInput = z.infer<typeof SetSummaryInput>;

  export const DiffInput = SessionID.zod;
  export type DiffInput = z.infer<typeof DiffInput>;

  export const MessagesInput = z.object({
    sessionID: SessionID.zod,
    limit: z.number().optional()
  });
  export type MessagesInput = z.infer<typeof MessagesInput>;

  export const GlobalListInput = z.object({
    directory: z.string().optional(),
    roots: z.boolean().optional(),
    start: z.number().optional(),
    cursor: z.number().optional(),
    search: z.string().optional(),
    limit: z.number().optional(),
    archived: z.boolean().optional()
  });
  export type GlobalListInput = z.infer<typeof GlobalListInput>;

  export const GlobalListHeaders = z.object({
    "x-next-cursor": z.string()
  });
  export type GlobalListHeaders = z.infer<typeof GlobalListHeaders>;

  export function paginateGlobalList(items: GlobalInfo[], limit: number) {
    const more = items.length > limit;
    const list = more ? items.slice(0, limit) : items;
    const last = list.at(-1);
    return {
      items: list,
      more,
      cursor: more && last ? last.time.updated : undefined
    };
  }

  export function globalListHeaders(cursor?: number): GlobalListHeaders | undefined {
    if (cursor === undefined) {
      return;
    }

    return {
      "x-next-cursor": String(cursor)
    };
  }

  export const RemoveMessageInput = MessageV2.RemoveInput;
  export type RemoveMessageInput = z.infer<typeof RemoveMessageInput>;

  export const RemovePartInput = MessageV2.RemovePartInput;
  export type RemovePartInput = z.infer<typeof RemovePartInput>;

  export const UpdatePartInput = MessageV2.UpdatePartInput;
  export type UpdatePartInput = z.infer<typeof UpdatePartInput>;

  export const UpdatePartDeltaInput = MessageV2.UpdatePartDeltaInput;
  export type UpdatePartDeltaInput = z.infer<typeof UpdatePartDeltaInput>;

  export const Info = z
    .object({
      id: SessionID.zod,
      slug: z.string(),
      projectID: ProjectID.zod,
      workspaceID: WorkspaceID.zod.optional(),
      directory: z.string(),
      parentID: SessionID.zod.optional(),
      summary: z
        .object({
          additions: z.number(),
          deletions: z.number(),
          files: z.number(),
          diffs: Snapshot.FileDiff.array().optional()
        })
        .optional(),
      share: z
        .object({
          url: z.string()
        })
        .optional(),
      title: z.string(),
      version: z.string(),
      time: z.object({
        created: z.number(),
        updated: z.number(),
        compacting: z.number().optional(),
        archived: z.number().optional()
      }),
      permission: Permission.Ruleset.optional(),
      revert: z
        .object({
          messageID: MessageID.zod,
          partID: PartID.zod.optional(),
          snapshot: z.string().optional(),
          diff: z.string().optional()
        })
        .optional()
    })
    .meta({
      ref: "Session"
    });
  export type Info = z.output<typeof Info>;

  export const ProjectInfo = z
    .object({
      id: ProjectID.zod,
      name: z.string().optional(),
      worktree: z.string()
    })
    .meta({
      ref: "ProjectSummary"
    });
  export type ProjectInfo = z.output<typeof ProjectInfo>;

  export const GlobalInfo = Info.extend({
    project: ProjectInfo.nullable()
  }).meta({
    ref: "GlobalSession"
  });
  export type GlobalInfo = z.output<typeof GlobalInfo>;

  export const Event = {
    Created: BusEvent.define(
      "session.created",
      z.object({
        info: Info
      })
    ),
    Updated: BusEvent.define(
      "session.updated",
      z.object({
        info: Info
      })
    ),
    Deleted: BusEvent.define(
      "session.deleted",
      z.object({
        info: Info
      })
    ),
    Diff: BusEvent.define(
      "session.diff",
      z.object({
        sessionID: SessionID.zod,
        diff: Snapshot.FileDiff.array()
      })
    ),
    Error: BusEvent.define(
      "session.error",
      z.object({
        sessionID: SessionID.zod.optional(),
        error: MessageV2.Assistant.shape.error
      })
    )
  };

  export class BusyError extends Error {
    constructor(public readonly sessionID: string) {
      super(`Session ${sessionID} is busy`);
    }
  }
}
