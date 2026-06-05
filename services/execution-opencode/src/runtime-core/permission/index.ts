import z from "zod";

import { BusEvent } from "../bus/bus-event.js";
import { ProjectID } from "../project/schema.js";
import { MessageID, SessionID } from "../session/schema.js";
import { evaluate as evaluateRule } from "./evaluate.js";
import { PermissionID } from "./schema.js";

export namespace Permission {
  export const Action = z.enum(["allow", "deny", "ask"]).meta({
    ref: "PermissionAction"
  });
  export type Action = z.infer<typeof Action>;

  export const Rule = z
    .object({
      permission: z.string(),
      pattern: z.string(),
      action: Action
    })
    .meta({
      ref: "PermissionRule"
    });
  export type Rule = z.infer<typeof Rule>;

  export const Ruleset = Rule.array().meta({
    ref: "PermissionRuleset"
  });
  export type Ruleset = z.infer<typeof Ruleset>;

  export const Request = z
    .object({
      id: PermissionID.zod,
      sessionID: SessionID.zod,
      permission: z.string(),
      patterns: z.string().array(),
      metadata: z.record(z.string(), z.any()),
      always: z.string().array(),
      tool: z
        .object({
          messageID: MessageID.zod,
          callID: z.string()
        })
        .optional()
    })
    .meta({
      ref: "PermissionRequest"
    });
  export type Request = z.infer<typeof Request>;

  export const Reply = z.enum(["once", "always", "reject"]).meta({
    ref: "PermissionReply"
  });
  export type Reply = z.infer<typeof Reply>;

  export const Approval = z
    .object({
      projectID: ProjectID.zod,
      patterns: z.string().array()
    })
    .meta({
      ref: "PermissionApproval"
    });
  export type Approval = z.infer<typeof Approval>;

  export const Event = {
    Asked: BusEvent.define("permission.asked", Request),
    Replied: BusEvent.define(
      "permission.replied",
      z.object({
        sessionID: SessionID.zod,
        requestID: PermissionID.zod,
        reply: Reply
      })
    )
  };

  export const AskInput = Request.partial({ id: true }).extend({
    ruleset: Ruleset
  });
  export type AskInput = z.infer<typeof AskInput>;

  export const ReplyInput = z.object({
    requestID: PermissionID.zod,
    reply: Reply,
    message: z.string().optional()
  });
  export type ReplyInput = z.infer<typeof ReplyInput>;

  export function evaluate(permission: string, pattern: string, ...rulesets: Ruleset[]): Rule {
    return evaluateRule(permission, pattern, ...rulesets) as Rule;
  }
}

export { evaluate } from "./evaluate.js";
export { PermissionID } from "./schema.js";
export { BashArity } from "./arity.js";
