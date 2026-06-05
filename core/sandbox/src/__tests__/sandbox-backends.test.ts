import { describe, expect, it } from "vitest";

import { createLocalSandboxBackend } from "../local-backend.js";
import { createDockerSandboxBackend } from "../docker-backend.js";
import { createSshSandboxBackend } from "../ssh-backend.js";

describe("sandbox backends", () => {
  it("creates local and docker backends", async () => {
    const local = createLocalSandboxBackend({
      kind: "local",
      workingDirectory: process.cwd(),
      timeout: 1_000,
      env: {}
    });
    const docker = createDockerSandboxBackend({
      kind: "docker",
      workingDirectory: process.cwd(),
      timeout: 1_000,
      env: {}
    });

    expect(local.kind).toBe("local");
    expect(docker.kind).toBe("docker");
  });

  it("requires SSH_HOST for ssh backend", () => {
    expect(() =>
      createSshSandboxBackend({
        kind: "ssh",
        workingDirectory: process.cwd(),
        timeout: 1_000,
        env: {}
      })
    ).toThrow("SSH_HOST is required");
  });
});
