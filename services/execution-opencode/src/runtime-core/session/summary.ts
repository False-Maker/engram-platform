import z from "zod";

import { MessageID, SessionID } from "./schema.js";

export namespace SessionSummary {
  export const SummarizeInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod
  });
  export type SummarizeInput = z.infer<typeof SummarizeInput>;

  export const DiffInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod.optional()
  });
  export type DiffInput = z.infer<typeof DiffInput>;
}
