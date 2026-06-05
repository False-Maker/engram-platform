import z from "zod";

const IDENTIFIER_SEPARATOR = "_";
const descendingEpoch = 9999999999999;
let sequence = 0;

export namespace Identifier {
  export function schema(prefix: string) {
    const escapedPrefix = escapeRegExp(prefix);
    return z
      .string()
      .regex(new RegExp(`^${escapedPrefix}${IDENTIFIER_SEPARATOR}[A-Za-z0-9][A-Za-z0-9_-]*$`))
      .meta({
        ref: `${prefix}Identifier`
      });
  }

  export function ascending(prefix: string, id?: string): string {
    return id ?? build(prefix, Date.now());
  }

  export function descending(prefix: string, id?: string): string {
    return id ?? build(prefix, descendingEpoch - Date.now());
  }

  function build(prefix: string, value: number): string {
    sequence = (sequence + 1) % 1679616;

    const timestamp = Math.max(0, value).toString(36).padStart(10, "0");
    const suffix = sequence.toString(36).padStart(4, "0");

    return `${prefix}${IDENTIFIER_SEPARATOR}${timestamp}${suffix}`;
  }

  function escapeRegExp(input: string): string {
    return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
}
