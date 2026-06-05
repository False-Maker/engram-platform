import z from "zod";

import { Identifier } from "../id/identifier.js";

declare const permissionIdBrand: unique symbol;

export type PermissionID = string & { readonly [permissionIdBrand]: "PermissionID" };

export const PermissionID = {
  make(id: string): PermissionID {
    return id as PermissionID;
  },
  ascending(id?: string): PermissionID {
    return Identifier.ascending("permission", id) as PermissionID;
  },
  zod: Identifier.schema("permission") as unknown as z.ZodType<PermissionID>
};
