import { spawn } from "node:child_process";
import type { SandboxBackend, SandboxConfig, SandboxExecuteResult } from "./sandbox-backend.js";

export function createSshSandboxBackend(config: SandboxConfig): SandboxBackend {
  const host = config.env?.["SSH_HOST"];
  if (!host) {
    throw new Error("SSH_HOST is required in config.env for createSshSandboxBackend");
  }
  const user = config.env?.["SSH_USER"] ?? "root";
  const keyPath = config.env?.["SSH_KEY_PATH"];

  return {
    kind: "ssh",
    execute(command, opts): Promise<SandboxExecuteResult> {
      const cwd = opts?.cwd ?? config.workingDirectory;
      const timeout = opts?.timeout ?? config.timeout;

      return new Promise((resolve) => {
        const args: string[] = [];
        if (keyPath !== undefined) {
          args.push("-i", keyPath);
        }
        args.push(`${user}@${host}`);
        args.push(`cd ${cwd} && ${command}`);

        const child = spawn("ssh", args, {
          stdio: ["pipe", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (chunk: any) => {
          stdout += String(chunk);
        });
        child.stderr.on("data", (chunk: any) => {
          stderr += String(chunk);
        });

        const timer = setTimeout(() => {
          child.kill("SIGKILL");
        }, timeout);

        child.on("close", (code: number | null) => {
          clearTimeout(timer);
          resolve({
            output: stdout + stderr,
            returnCode: code ?? 1,
          });
        });

        child.on("error", (err: Error) => {
          clearTimeout(timer);
          resolve({
            output: err.message,
            returnCode: 1,
          });
        });

        child.stdin.end();
      });
    },
    async cleanup() {
      // SSH backend is stateless; nothing to clean up
    },
  };
}
