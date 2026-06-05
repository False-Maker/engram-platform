declare module "node:child_process" {
  export const execSync: any;
  export function spawn(command: string, args: string[], options?: any): any;
}
