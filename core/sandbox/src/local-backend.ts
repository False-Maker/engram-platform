import { spawn } from "node:child_process";
import type { SandboxBackend, SandboxConfig, SandboxExecuteResult } from "./sandbox-backend.js";

export function createLocalSandboxBackend(config: SandboxConfig): SandboxBackend {
  return {
    kind: "local",
    execute(command, opts): Promise<SandboxExecuteResult> {
      const cwd = opts?.cwd ?? config.workingDirectory;
      const timeout = opts?.timeout ?? config.timeout;
      const stdinData = opts?.stdinData;

      return new Promise((resolve) => {
        const child = spawn("sh", ["-c", command], {
          cwd,
          env: { ...process.env, ...config.env },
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

        if (stdinData !== undefined) {
          child.stdin.write(stdinData);
        }
        child.stdin.end();
      });
    },
    async cleanup() {
      // local backend: nothing to clean up
    },
  };
}
