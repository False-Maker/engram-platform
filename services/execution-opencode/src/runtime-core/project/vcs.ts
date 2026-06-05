import z from "zod";

import { BusEvent } from "../bus/bus-event.js";

export namespace Vcs {
  export const Event = {
    BranchUpdated: BusEvent.define(
      "vcs.branch.updated",
      z.object({
        branch: z.string().optional()
      })
    )
  };

  export const Info = z
    .object({
      branch: z.string()
    })
    .meta({
      ref: "VcsInfo"
    });
  export type Info = z.infer<typeof Info>;
}
