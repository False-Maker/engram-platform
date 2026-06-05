declare module "node:assert/strict" {
  const assert: any;
  export default assert;
}

declare module "node:fs/promises" {
  export const access: any;
  export const mkdir: any;
  export const readdir: any;
  export const mkdtemp: any;
  export const readFile: any;
  export const rm: any;
  export const writeFile: any;
}

declare module "node:http" {
  export const createServer: any;
}

declare module "node:child_process" {
  export const execFile: any;
}

declare module "node:crypto" {
  export function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean;
}

declare module "node:path" {
  const path: any;
  export default path;
}

declare module "node:os" {
  const os: any;
  export default os;
}

declare module "node:url" {
  export const fileURLToPath: any;
}

declare module "node:util" {
  export const promisify: any;
}
