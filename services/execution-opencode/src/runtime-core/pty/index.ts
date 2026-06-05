import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { PtyID } from "./schema.js";

export namespace Pty {
  export const Info = z
    .object({
      id: PtyID.zod,
      title: z.string(),
      command: z.string(),
      args: z.array(z.string()),
      cwd: z.string(),
      status: z.enum(["running", "exited"]),
      pid: z.number()
    })
    .meta({
      ref: "Pty"
    });
  export type Info = z.infer<typeof Info>;

  export const CreateInput = z.object({
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    title: z.string().optional(),
    env: z.record(z.string(), z.string()).optional()
  });
  export type CreateInput = z.infer<typeof CreateInput>;

  export const UpdateInput = z.object({
    title: z.string().optional(),
    size: z
      .object({
        rows: z.number(),
        cols: z.number()
      })
      .optional()
  });
  export type UpdateInput = z.infer<typeof UpdateInput>;

  export const ConnectQuery = z.object({
    cursor: z.number().int().min(-1).optional()
  });
  export type ConnectQuery = z.infer<typeof ConnectQuery>;

  export function parseCursor(value: string | undefined) {
    if (!value) {
      return;
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < -1) {
      return;
    }

    return parsed;
  }

  export const Event = {
    Created: BusEvent.define("pty.created", z.object({ info: Info })),
    Updated: BusEvent.define("pty.updated", z.object({ info: Info })),
    Exited: BusEvent.define("pty.exited", z.object({ id: PtyID.zod, exitCode: z.number() })),
    Deleted: BusEvent.define("pty.deleted", z.object({ id: PtyID.zod }))
  };
}

export { PtyID } from "./schema.js";
