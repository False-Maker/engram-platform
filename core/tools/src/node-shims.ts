declare module "node:child_process" {
  export function spawn(
    command: string,
    args: string[],
    options?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      timeout?: number;
      signal?: AbortSignal;
    }
  ): {
    stdout: { on(event: "data", cb: (chunk: Buffer) => void): void };
    stderr: { on(event: "data", cb: (chunk: Buffer) => void): void };
    on(event: "close", cb: (code: number | null) => void): void;
    on(event: "error", cb: (err: Error) => void): void;
    kill(signal?: string): boolean;
    pid?: number;
  };
}

declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    run<R>(store: T, callback: () => R): R;
    getStore(): T | undefined;
  }
}

declare module "node:fs/promises" {
  export function readFile(path: string, encoding: "utf-8"): Promise<string>;
  export function writeFile(path: string, data: string): Promise<void>;
  export function appendFile(path: string, data: string): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
  export function stat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number }>;
  export function access(path: string): Promise<void>;
}

declare module "node:path" {
  const path: any;
  export default path;
  export function resolve(...segments: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string): string;
  export function join(...segments: string[]): string;
  export function isAbsolute(path: string): boolean;
  export const sep: string;
}
