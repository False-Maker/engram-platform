import { spawn } from "node:child_process";
import type { SandboxBackend, SandboxConfig, SandboxExecuteResult } from "./sandbox-backend.js";

export function createDockerSandboxBackend(config: SandboxConfig): SandboxBackend {
  return {
    kind: "docker",
    execute(command, opts): Promise<SandboxExecuteResult> {
      const cwd = opts?.cwd ?? config.workingDirectory;
      const timeout = opts?.timeout ?? config.timeout;
      const image = config.env?.["DOCKER_IMAGE"] ?? "alpine:latest";

      return new Promise((resolve) => {
        const child = spawn(
          "docker",
          ["run", "--rm", `-v`, `${cwd}:${cwd}`, "-w", cwd, image, "sh", "-c", command],
          { stdio: ["pipe", "pipe", "pipe"] }
        );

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
      // Docker backend uses --rm; container is removed automatically
    },
  };
}
