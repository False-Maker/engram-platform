import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { SessionID } from "./schema.js";

export namespace SessionStatus {
  export const Info = z
    .union([
      z.object({
        type: z.literal("idle")
      }),
      z.object({
        type: z.literal("retry"),
        attempt: z.number(),
        message: z.string(),
        next: z.number()
      }),
      z.object({
        type: z.literal("busy")
      })
    ])
    .meta({
      ref: "SessionStatus"
    });
  export type Info = z.infer<typeof Info>;

  export const Event = {
    Status: BusEvent.define(
      "session.status",
      z.object({
        sessionID: SessionID.zod,
        status: Info
      })
    ),
    Idle: BusEvent.define(
      "session.idle",
      z.object({
        sessionID: SessionID.zod
      })
    )
  };
}
