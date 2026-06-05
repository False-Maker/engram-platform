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
