import z from "zod";

import { Identifier } from "../id/index.js";

declare const ptyIdBrand: unique symbol;

export type PtyID = string & { readonly [ptyIdBrand]: "PtyID" };

export const PtyID = {
  make(id: string): PtyID {
    return id as PtyID;
  },
  ascending(id?: string): PtyID {
    return PtyID.make(Identifier.ascending("pty", id));
  },
  zod: Identifier.schema("pty").pipe(z.custom<PtyID>()) as z.ZodType<PtyID>
};
