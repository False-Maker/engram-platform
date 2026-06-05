import z from "zod";

declare const workspaceIdBrand: unique symbol;

export type WorkspaceID = string & { readonly [workspaceIdBrand]: "WorkspaceID" };

export const WorkspaceID = {
  make(id: string): WorkspaceID {
    return id as WorkspaceID;
  },
  zod: z.string().pipe(z.custom<WorkspaceID>()) as z.ZodType<WorkspaceID>
};
