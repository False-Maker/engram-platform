import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { SessionID } from "./schema.js";

export namespace Todo {
  export const Info = z
    .object({
      content: z.string().describe("Brief description of the task"),
      status: z.string().describe("Current status of the task: pending, in_progress, completed, cancelled"),
      priority: z.string().describe("Priority level of the task: high, medium, low")
    })
    .meta({
      ref: "Todo"
    });
  export type Info = z.infer<typeof Info>;

  export const Event = {
    Updated: BusEvent.define(
      "todo.updated",
      z.object({
        sessionID: SessionID.zod,
        todos: z.array(Info)
      })
    )
  };
}
