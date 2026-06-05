import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildGatewayEnv,
  collectDoctorReport,
  detectInstallMode,
  listReleaseRecords,
  parseArgs,
  parseEnvFile,
  resolveCliPaths,
  renderCliConfig
} from "../../../scripts/engram-platform-cli.js";

describe("engram-platform global cli helpers", () => {
  const tempDirs: string[] = [];
  const paths = {
    repoRoot: "/repo/engram-platform",
    cliHome: "/tmp/engram-cli",
    binDir: "/tmp/engram-cli/bin",
    installRoot: "/tmp/engram-cli/app",
    releasesDir: "/tmp/engram-cli/app/releases",
    currentLink: "/tmp/engram-cli/app/current",
    installStateFile: "/tmp/engram-cli/install-state.json",
    configFile: "/tmp/engram-cli/config.env",
    stateDir: "/tmp/engram-cli/state",
    runDir: "/tmp/engram-cli/run",
    logDir: "/tmp/engram-cli/logs",
    logFile: "/tmp/engram-cli/logs/gateway.log",
    pidFile: "/tmp/engram-cli/run/gateway.pid",
    gatewayEntrypoint: "/repo/engram-platform/apps/gateway/dist/diagnostic-server.js",
    stateFile: "/tmp/engram-cli/state/platform-state.local.json",
    hermesHome: "/tmp/engram-cli/hermes",
    hermesEnvFile: "/tmp/engram-cli/hermes/.env",
    hermesConfigFile: "/tmp/engram-cli/hermes/config.yaml",
    hermesLogFile: "/tmp/engram-cli/hermes/gateway.log",
    hermesReleaseMarkerFile: "/tmp/engram-cli/hermes/runtime-release.txt",
    hermesPython: "/tmp/engram-cli/hermes/venv/bin/python",
    hermesPip: "/tmp/engram-cli/hermes/venv/bin/pip",
    hermesGatewayWrapper: "/tmp/engram-cli/bin/engram-hermes-gateway",
    hermesWrapper: "/tmp/engram-cli/bin/engram-hermes"
  };

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  it("parses commands and flags", () => {
    expect(
      parseArgs(["start", "--foreground", "--port", "3133", "--memory-graph-url", "http://127.0.0.1:8000"])
    ).toEqual({
      command: "start",
      flags: {
        foreground: true,
        port: "3133",
        "memory-graph-url": "http://127.0.0.1:8000"
      },
      positionals: []
    });
  });

  it("parses upgrade and rollback commands", () => {
    expect(
      parseArgs(["upgrade", "--git-url", "https://example.com/repo.git", "--branch", "release", "--force"])
    ).toEqual({
      command: "upgrade",
      flags: {
        "git-url": "https://example.com/repo.git",
        branch: "release",
        force: true
      },
      positionals: []
    });

    expect(parseArgs(["rollback", "20260420010101", "--json"])).toEqual({
      command: "rollback",
      flags: {
        json: true
      },
      positionals: ["20260420010101"]
    });
  });

  it("parses env file content", () => {
    expect(
      parseEnvFile(`
# comment
ENGRAM_MEMORY_BACKEND=memory-graph
ENGRAM_MEMORY_GRAPH_BASE_URL="http://127.0.0.1:8000"
LOG_LEVEL='info'
      `.trim())
    ).toEqual({
      ENGRAM_MEMORY_BACKEND: "memory-graph",
      ENGRAM_MEMORY_GRAPH_BASE_URL: "http://127.0.0.1:8000",
      LOG_LEVEL: "info"
    });
  });

  it("renders default config", () => {
    const rendered = renderCliConfig(paths, {});
    expect(rendered).toContain("ENGRAM_MEMORY_BACKEND=memory");
    expect(rendered).toContain(`ENGRAM_GATEWAY_STATE_DIR=${paths.stateDir}`);
    expect(rendered).toContain(`ENGRAM_PLATFORM_STATE_FILE=${paths.stateFile}`);
    expect(rendered).toContain("ENGRAM_TOOL_SANDBOX_PROFILE=local");
  });

  it("renders memory graph config when url is provided", () => {
    const rendered = renderCliConfig(paths, {
      memoryGraphUrl: "http://127.0.0.1:8000",
      port: "3133"
    });
    expect(rendered).toContain("ENGRAM_MEMORY_BACKEND=memory-graph");
    expect(rendered).toContain("ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8000");
    expect(rendered).toContain("ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true");
    expect(rendered).toContain("ENGRAM_GATEWAY_DIAGNOSTIC_PORT=3133");
  });

  it("builds runtime env with overrides", () => {
    const env = buildGatewayEnv(
      paths,
      {
        ENGRAM_MEMORY_BACKEND: "memory",
        ENGRAM_GATEWAY_DIAGNOSTIC_PORT: "3030"
      },
      {
        port: "3133",
        memoryGraphUrl: "http://127.0.0.1:8000"
      }
    );

    expect(env.ENGRAM_GATEWAY_DIAGNOSTIC_PORT).toBe("3133");
    expect(env.ENGRAM_MEMORY_BACKEND).toBe("memory-graph");
    expect(env.ENGRAM_MEMORY_GRAPH_BASE_URL).toBe("http://127.0.0.1:8000");
    expect(env.ENGRAM_PLATFORM_STATE_FILE).toBe(path.join(paths.stateDir, "platform-state.local.json"));
    expect(env.ENGRAM_GATEWAY_LOG_FILE).toBe(paths.logFile);
    expect(env.ENGRAM_INSTALL_MODE).toBe("linked");
  });

  it("resolves standalone install paths from env", () => {
    const resolved = resolveCliPaths({
      ENGRAM_CLI_HOME: "/custom/home",
      ENGRAM_PLATFORM_INSTALL_DIR: "/custom/home/platform-app",
      ENGRAM_PLATFORM_BIN_DIR: "/custom/bin"
    });

    expect(resolved.cliHome).toBe("/custom/home");
    expect(resolved.installRoot).toBe("/custom/home/platform-app");
    expect(resolved.binDir).toBe("/custom/bin");
    expect(resolved.currentLink).toBe("/custom/home/platform-app/current");
    expect(resolved.installStateFile).toBe("/custom/home/install-state.json");
    expect(resolved.hermesHome).toBe("/custom/home/hermes");
  });

  it("detects linked installs when current release is absent", () => {
    expect(detectInstallMode(paths)).toBe("linked");
  });

  it("lists standalone release records and detects current release", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "engram-cli-release-"));
    tempDirs.push(tempRoot);

    const standalonePaths = {
      ...paths,
      repoRoot: path.join(tempRoot, "app", "releases", "20260420020202"),
      cliHome: path.join(tempRoot, "home"),
      binDir: path.join(tempRoot, "bin"),
      installRoot: path.join(tempRoot, "app"),
      releasesDir: path.join(tempRoot, "app", "releases"),
      currentLink: path.join(tempRoot, "app", "current"),
      installStateFile: path.join(tempRoot, "home", "install-state.json")
    };

    const releaseCurrent = path.join(standalonePaths.releasesDir, "20260420020202");
    const releasePrevious = path.join(standalonePaths.releasesDir, "20260419010101");
    fs.mkdirSync(releaseCurrent, { recursive: true });
    fs.mkdirSync(releasePrevious, { recursive: true });
    fs.symlinkSync(releaseCurrent, standalonePaths.currentLink, "dir");
    await writeFile(path.join(releaseCurrent, "engram-release.json"), JSON.stringify({
      releaseId: "20260420020202",
      installedAt: "2026-04-20T02:02:02Z",
      source: {
        type: "git",
        location: "https://example.com/repo.git",
        ref: "main"
      }
    }));
    await writeFile(path.join(releasePrevious, "engram-release.json"), JSON.stringify({
      releaseId: "20260419010101",
      installedAt: "2026-04-19T01:01:01Z",
      source: {
        type: "source",
        location: "/tmp/source"
      }
    }));

    expect(detectInstallMode(standalonePaths)).toBe("standalone");

    const releases = listReleaseRecords(standalonePaths);
    expect(releases).toHaveLength(2);
    expect(releases[0]?.releaseId).toBe("20260420020202");
    expect(releases[0]?.current).toBe(true);
    expect(releases[1]?.releaseId).toBe("20260419010101");
  });

  it("collects doctor report for a healthy standalone install layout", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "engram-cli-doctor-"));
    tempDirs.push(tempRoot);

    const repoRoot = path.join(tempRoot, "app", "releases", "20260420030303");
    const cliHome = path.join(tempRoot, "home");
    const standalonePaths = {
      ...paths,
      repoRoot,
      cliHome,
      binDir: path.join(tempRoot, "bin"),
      installRoot: path.join(tempRoot, "app"),
      releasesDir: path.join(tempRoot, "app", "releases"),
      currentLink: path.join(tempRoot, "app", "current"),
      installStateFile: path.join(cliHome, "install-state.json"),
      configFile: path.join(cliHome, "config.env"),
      stateDir: path.join(cliHome, "state"),
      runDir: path.join(cliHome, "run"),
      logDir: path.join(cliHome, "logs"),
      logFile: path.join(cliHome, "logs", "gateway.log"),
      pidFile: path.join(cliHome, "run", "gateway.pid"),
      gatewayEntrypoint: path.join(repoRoot, "apps", "gateway", "dist", "diagnostic-server.js"),
      stateFile: path.join(cliHome, "state", "platform-state.local.json"),
      hermesHome: path.join(cliHome, "hermes"),
      hermesEnvFile: path.join(cliHome, "hermes", ".env"),
      hermesConfigFile: path.join(cliHome, "hermes", "config.yaml"),
      hermesLogFile: path.join(cliHome, "hermes", "gateway.log"),
      hermesReleaseMarkerFile: path.join(cliHome, "hermes", "runtime-release.txt"),
      hermesPython: path.join(cliHome, "hermes", "venv", "bin", "python"),
      hermesPip: path.join(cliHome, "hermes", "venv", "bin", "pip"),
      hermesGatewayWrapper: path.join(tempRoot, "bin", "engram-hermes-gateway"),
      hermesWrapper: path.join(tempRoot, "bin", "engram-hermes")
    };

    fs.mkdirSync(path.dirname(standalonePaths.gatewayEntrypoint), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, "node_modules"), { recursive: true });
    fs.writeFileSync(standalonePaths.gatewayEntrypoint, "export {};\n");
    fs.mkdirSync(path.dirname(standalonePaths.currentLink), { recursive: true });
    fs.symlinkSync(repoRoot, standalonePaths.currentLink, "dir");
    fs.mkdirSync(path.join(repoRoot, "docs", "examples"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, "docs", "examples", "platform.local.env.example"), "ok\n");
    fs.writeFileSync(path.join(repoRoot, "docs", "examples", "platform.compose.env.example"), "ok\n");
    fs.writeFileSync(path.join(repoRoot, "docs", "examples", "platform.production.env.example"), "ok\n");
    fs.writeFileSync(path.join(repoRoot, "docker-compose.yml"), "services: {}\n");
    fs.mkdirSync(path.dirname(standalonePaths.configFile), { recursive: true });
    fs.writeFileSync(standalonePaths.configFile, "ENGRAM_GATEWAY_DIAGNOSTIC_PORT=3030\n");
    fs.mkdirSync(path.dirname(standalonePaths.logFile), { recursive: true });
    fs.writeFileSync(standalonePaths.logFile, "{\"level\":\"info\",\"msg\":\"gateway boot ok\"}\n");
    fs.writeFileSync(path.join(repoRoot, "engram-release.json"), JSON.stringify({
      releaseId: "20260420030303",
      installedAt: "2026-04-20T03:03:03Z",
      source: {
        type: "source",
        location: "/tmp/source"
      }
    }));

    const report = await collectDoctorReport(standalonePaths, {});
    expect(report.installMode).toBe("standalone");
    expect(report.currentReleaseId).toBe("20260420030303");
    expect(report.issues).not.toContain("docker-compose-command: docker compose unavailable");
    expect(report.releases[0]?.releaseId).toBe("20260420030303");
    expect(report.operations.readiness).toBe("degraded");
    expect(report.operations.stateRetention.backend).toBe("memory");
    expect(report.operations.logs.tail[0]).toContain("gateway boot ok");
  });
});
