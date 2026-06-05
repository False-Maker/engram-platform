import z from "zod";

export namespace Snapshot {
  export const Patch = z.object({
    hash: z.string(),
    files: z.string().array()
  });
  export type Patch = z.infer<typeof Patch>;

  export const FileDiff = z
    .object({
      file: z.string(),
      before: z.string(),
      after: z.string(),
      additions: z.number(),
      deletions: z.number(),
      status: z.enum(["added", "deleted", "modified"]).optional()
    })
    .meta({
      ref: "FileDiff"
    });
  export type FileDiff = z.infer<typeof FileDiff>;
}
