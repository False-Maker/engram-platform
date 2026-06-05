import z from "zod";

import { Identifier } from "../id/identifier.js";

declare const sessionIdBrand: unique symbol;
declare const messageIdBrand: unique symbol;
declare const partIdBrand: unique symbol;

export type SessionID = string & { readonly [sessionIdBrand]: "SessionID" };
export type MessageID = string & { readonly [messageIdBrand]: "MessageID" };
export type PartID = string & { readonly [partIdBrand]: "PartID" };

export const SessionID = {
  make(id: string): SessionID {
    return id as SessionID;
  },
  descending(id?: string): SessionID {
    return Identifier.descending("session", id) as SessionID;
  },
  zod: Identifier.schema("session") as unknown as z.ZodType<SessionID>
};

export const MessageID = {
  make(id: string): MessageID {
    return id as MessageID;
  },
  ascending(id?: string): MessageID {
    return Identifier.ascending("message", id) as MessageID;
  },
  zod: Identifier.schema("message") as unknown as z.ZodType<MessageID>
};

export const PartID = {
  make(id: string): PartID {
    return id as PartID;
  },
  ascending(id?: string): PartID {
    return Identifier.ascending("part", id) as PartID;
  },
  zod: Identifier.schema("part") as unknown as z.ZodType<PartID>
};
