import z from "zod";

export namespace LSP {
  export const Position = z
    .object({
      line: z.number().int().nonnegative(),
      character: z.number().int().nonnegative()
    })
    .meta({
      ref: "LspPosition"
    });
  export type Position = z.infer<typeof Position>;

  export const Range = z
    .object({
      start: Position,
      end: Position
    })
    .meta({
      ref: "LspRange"
    });
  export type Range = z.infer<typeof Range>;
}
