import z from "zod";

import { MessageID, PartID, SessionID } from "./schema.js";

export namespace SessionRevert {
  export const RevertInput = z.object({
    sessionID: SessionID.zod,
    messageID: MessageID.zod,
    partID: PartID.zod.optional()
  });
  export type RevertInput = z.infer<typeof RevertInput>;
}
