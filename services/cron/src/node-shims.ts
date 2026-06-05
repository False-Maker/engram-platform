declare module "node:fs" {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readFileSync(path: string, encoding: "utf-8"): string;
  export function writeFileSync(path: string, data: string): void;
  export function renameSync(from: string, to: string): void;
}

declare module "node:path" {
  export function dirname(path: string): string;
  export function join(...segments: string[]): string;
}
