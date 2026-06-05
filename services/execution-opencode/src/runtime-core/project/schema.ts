import z from "zod";

declare const projectIdBrand: unique symbol;

export type ProjectID = string & { readonly [projectIdBrand]: "ProjectID" };

export const ProjectID = {
  global: "global" as ProjectID,
  make(id: string): ProjectID {
    return id as ProjectID;
  },
  zod: z.string().pipe(z.custom<ProjectID>()) as z.ZodType<ProjectID>
};
