declare module "node:fs/promises" {
  export const mkdir: any;
  export const rm: any;
}

declare module "node:path" {
  const path: any;
  export default path;
}
