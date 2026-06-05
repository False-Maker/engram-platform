declare module "node:fs/promises" {
  export const mkdir: any;
  export const readFile: any;
  export const rename: any;
  export const writeFile: any;
}

declare module "node:path" {
  const path: any;
  export default path;
}
