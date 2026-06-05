declare module "node:fs" {
  export const readFileSync: any;
}

declare module "node:fs/promises" {
  export function readdir(path: string): Promise<string[]>;
  export function readFile(path: string, encoding: string): Promise<string>;
  export function stat(path: string): Promise<{ isDirectory(): boolean }>;
}

declare module "node:path" {
  export function join(...parts: string[]): string;
}
