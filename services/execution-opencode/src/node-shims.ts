declare module "node:child_process" {
  export const spawn: any;
}

declare module "node:crypto" {
  export const createHash: any;
}

declare module "node:fs/promises" {
  export const mkdir: any;
  export const readdir: any;
  export const readFile: any;
  export const stat: any;
  export const writeFile: any;
}

declare module "node:path" {
  const path: any;
  export default path;
}
