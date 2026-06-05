import z from "zod";

import { Agent } from "../agent/index.js";
import { BusEvent } from "../bus/bus-event.js";
import { ModelID, ProviderID } from "../provider/schema.js";
import { SessionID } from "./schema.js";

export namespace SessionCompaction {
  export const Event = {
    Compacted: BusEvent.define(
      "session.compacted",
      z.object({
        sessionID: SessionID.zod
      })
    )
  };

  export const CreateInput = z.object({
    sessionID: SessionID.zod,
    agent: Agent.Name,
    model: z.object({
      providerID: ProviderID.zod,
      modelID: ModelID.zod
    }),
    auto: z.boolean(),
    overflow: z.boolean().optional()
  });
  export type CreateInput = z.infer<typeof CreateInput>;
}
