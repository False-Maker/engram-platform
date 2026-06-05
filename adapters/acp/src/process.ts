import { spawn } from "node:child_process";

export type AcpProcessConfig = {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
};

export type AcpProcessHandle = {
  pid?: number;
  send(line: string): Promise<void>;
  dispose(): Promise<void>;
};

export function spawnAcpProcess(config: AcpProcessConfig): AcpProcessHandle {
  const child = spawn(config.command, config.args ?? [], {
    cwd: config.cwd,
    env: { ...process.env, ...config.env },
    stdio: ["pipe", "pipe", "pipe"]
  });

  return {
    pid: child.pid,
    async send(line) {
      child.stdin.write(`${line}\n`);
    },
    async dispose() {
      child.kill();
    }
  };
}
