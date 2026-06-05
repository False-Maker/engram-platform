import z from "zod";

import { BusEvent } from "../bus/bus-event.js";

export const Event = {
  Connected: BusEvent.define("server.connected", z.object({})),
  Heartbeat: BusEvent.define("server.heartbeat", z.object({})),
  Disposed: BusEvent.define("global.disposed", z.object({})),
  RuntimeCleanup: BusEvent.define(
    "runtime.cleanup",
    z.object({
      sessionID: z.string(),
      callID: z.string(),
      runtime: z.enum(["tool", "shell"]),
      reason: z.enum(["delete_part", "delete_message", "revert", "delete_session"]),
      tombstoned: z.boolean(),
      queryTombstone: z.boolean().optional()
    })
  ),
  RuntimeWriteBlocked: BusEvent.define(
    "runtime.write_blocked",
    z.object({
      sessionID: z.string(),
      callID: z.string(),
      runtime: z.enum(["tool", "shell"]),
      source: z.enum(["tool_record", "shell_record"]),
      reason: z.literal("cleanup_tombstone")
    })
  )
};
