import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";

type CliPaths = {
  repoRoot: string;
  cliHome: string;
  binDir: string;
  installRoot: string;
  releasesDir: string;
  currentLink: string;
  installStateFile: string;
  configFile: string;
  stateDir: string;
  runDir: string;
  logDir: string;
  logFile: string;
  pidFile: string;
  gatewayEntrypoint: string;
  stateFile: string;
  hermesHome: string;
  hermesEnvFile: string;
  hermesConfigFile: string;
  hermesLogFile: string;
  hermesReleaseMarkerFile: string;
  hermesPython: string;
  hermesPip: string;
  hermesGatewayWrapper: string;
  hermesWrapper: string;
};

type CliModule = {
  collectDoctorReport: (paths: CliPaths, options?: Record<string, unknown>) => Promise<{
    installMode: "linked" | "standalone";
    currentReleaseId?: string;
    hermes: {
      installed: boolean;
    };
    operations: {
      stateRetention: {
        backend: string;
      };
    };
    releases: Array<{
      releaseId: string;
      current?: boolean;
    }>;
    checks: Array<{
      name: string;
      ok: boolean;
      detail: string;
    }>;
  }>;
  detectInstallMode: (paths: CliPaths) => "linked" | "standalone";
  listReleaseRecords: (paths: CliPaths) => Array<{
    releaseId: string;
    current?: boolean;
  }>;
  parseArgs: (argv: string[]) => {
    command: string;
    flags: Record<string, string | boolean>;
    positionals: string[];
  };
  parseEnvFile: (content: string) => Record<string, string>;
  renderCliConfig: (paths: CliPaths, options?: {
    port?: string | number;
    memoryGraphUrl?: string;
  }) => string;
  resolveCliPaths: (env?: Record<string, string | undefined>) => CliPaths;
};

function ensure(condition: unknown, message: string) {
  assert.equal(Boolean(condition), true, message);
}

async function buildStandaloneFixture() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "engram-install-release-"));
  const releaseId = "20260420040404";
  const repoRoot = path.join(tempRoot, "app", "releases", releaseId);
  const cliHome = path.join(tempRoot, "home");
  const binDir = path.join(tempRoot, "bin");
  const installRoot = path.join(tempRoot, "app");
  const releasesDir = path.join(installRoot, "releases");
  const currentLink = path.join(installRoot, "current");

  const paths: CliPaths = {
    repoRoot,
    cliHome,
    binDir,
    installRoot,
    releasesDir,
    currentLink,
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
    hermesGatewayWrapper: path.join(binDir, "engram-hermes-gateway"),
    hermesWrapper: path.join(binDir, "engram-hermes")
  };

  mkdirSync(path.dirname(paths.gatewayEntrypoint), { recursive: true });
  mkdirSync(path.join(repoRoot, "node_modules"), { recursive: true });
  writeFileSync(paths.gatewayEntrypoint, "export {};\n");
  mkdirSync(path.dirname(currentLink), { recursive: true });
  symlinkSync(repoRoot, currentLink, "dir");
  mkdirSync(path.join(repoRoot, "docs", "examples"), { recursive: true });
  writeFileSync(path.join(repoRoot, "docs", "examples", "platform.local.env.example"), [
    "ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP=false",
    "ENGRAM_TOOL_SANDBOX_PROFILE=local"
  ].join("\n"));
  writeFileSync(path.join(repoRoot, "docs", "examples", "platform.compose.env.example"), [
    "ENGRAM_HERMES_GATEWAY_VALIDATE_ON_BOOT=true",
    "ENGRAM_TOOL_SANDBOX_PROFILE=local"
  ].join("\n"));
  writeFileSync(path.join(repoRoot, "docs", "examples", "platform.production.env.example"), [
    "ENGRAM_GATEWAY_DEPLOYMENT_MODE=production",
    "ENGRAM_GATEWAY_AUTH_REQUIRED=true",
    "ENGRAM_TOOL_SANDBOX_PROFILE=local"
  ].join("\n"));
  writeFileSync(path.join(repoRoot, "docker-compose.yml"), "services:\n  gateway: {}\n  hermes-runtime: {}\n");
  mkdirSync(path.dirname(paths.configFile), { recursive: true });
  writeFileSync(paths.configFile, [
    "ENGRAM_GATEWAY_DIAGNOSTIC_PORT=3030",
    "ENGRAM_HERMES_GATEWAY_URL=http://127.0.0.1:8100"
  ].join("\n"));
  mkdirSync(path.dirname(paths.installStateFile), { recursive: true });
  writeFileSync(paths.installStateFile, JSON.stringify({
    version: 1,
    installMode: "standalone",
    cliHome,
    binDir,
    installRoot,
    releasesDir,
    currentLink,
    currentReleaseId: releaseId,
    previousReleaseId: null,
    source: {
      type: "git",
      location: "https://example.com/engram-platform.git",
      ref: "main"
    },
    hermes: {
      enabled: true,
      gatewayUrl: "http://127.0.0.1:8100",
      platforms: "telegram,discord,slack",
      home: paths.hermesHome
    },
    updatedAt: "2026-04-20T04:04:04Z"
  }, null, 2));
  writeFileSync(path.join(repoRoot, "engram-release.json"), JSON.stringify({
    version: 1,
    releaseId,
    installedAt: "2026-04-20T04:04:04Z",
    releaseRoot: repoRoot,
    source: {
      type: "git",
      location: "https://example.com/engram-platform.git",
      ref: "main"
    },
    hermes: {
      enabled: true,
      gatewayUrl: "http://127.0.0.1:8100",
      platforms: "telegram,discord,slack"
    }
  }, null, 2));
  mkdirSync(path.dirname(paths.hermesPython), { recursive: true });
  writeFileSync(paths.hermesPython, "");
  writeFileSync(paths.hermesPip, "");
  writeFileSync(paths.hermesEnvFile, "API_SERVER_PORT=8100\n");
  writeFileSync(paths.hermesConfigFile, "platforms:\n  api_server:\n    enabled: true\n");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(paths.hermesWrapper, "");
  writeFileSync(paths.hermesGatewayWrapper, "");
  writeFileSync(paths.hermesReleaseMarkerFile, `${releaseId}\n`);

  return {
    tempRoot,
    paths,
    releaseId
  };
}

async function main() {
  const cli = await (new Function("specifier", "return import(specifier);"))("../../../scripts/engram-platform-cli.js") as CliModule;
  const fixture = await buildStandaloneFixture();

  try {
    const linkedPaths = cli.resolveCliPaths({
      ENGRAM_CLI_HOME: path.join(fixture.tempRoot, "linked-home"),
      ENGRAM_PLATFORM_INSTALL_DIR: path.join(fixture.tempRoot, "linked-home", "app"),
      ENGRAM_PLATFORM_BIN_DIR: path.join(fixture.tempRoot, "linked-bin")
    });
    const linkedConfig = cli.renderCliConfig(linkedPaths, {
      port: "3133",
      memoryGraphUrl: "http://127.0.0.1:8010"
    });
    ensure(linkedConfig.includes("ENGRAM_MEMORY_GRAPH_BASE_URL=http://127.0.0.1:8010"), "Expected local/global config render to support memory graph");
    ensure(linkedConfig.includes("ENGRAM_TOOL_SANDBOX_PROFILE=local"), "Expected local/global config render to default to the local sandbox profile");

    const composeEnv = cli.parseEnvFile(readFileSync(path.join(fixture.paths.repoRoot, "docs", "examples", "platform.compose.env.example"), "utf8"));
    ensure(composeEnv.ENGRAM_HERMES_GATEWAY_VALIDATE_ON_BOOT === "true", "Expected compose install path to validate Hermes by default");
    ensure(composeEnv.ENGRAM_TOOL_SANDBOX_PROFILE === "local", "Expected compose install path to keep local sandbox as the default execution backend");

    const productionEnv = cli.parseEnvFile(readFileSync(path.join(fixture.paths.repoRoot, "docs", "examples", "platform.production.env.example"), "utf8"));
    ensure(productionEnv.ENGRAM_GATEWAY_DEPLOYMENT_MODE === "production", "Expected production env example to force production mode");
    ensure(productionEnv.ENGRAM_GATEWAY_AUTH_REQUIRED === "true", "Expected production env example to force auth");

    const parsedUpgrade = cli.parseArgs(["upgrade", "--git-url", "https://example.com/repo.git", "--branch", "release"]);
    ensure(parsedUpgrade.command === "upgrade", "Expected upgrade command parsing to work");
    ensure(parsedUpgrade.flags["git-url"] === "https://example.com/repo.git", "Expected upgrade flags to preserve git source");

    const parsedRollback = cli.parseArgs(["rollback", fixture.releaseId, "--json"]);
    ensure(parsedRollback.command === "rollback", "Expected rollback command parsing to work");
    ensure(parsedRollback.positionals[0] === fixture.releaseId, "Expected rollback release id positional");

    const mode = cli.detectInstallMode(fixture.paths);
    ensure(mode === "standalone", "Expected release fixture to be detected as standalone");

    const releases = cli.listReleaseRecords(fixture.paths);
    ensure(releases.length === 1, "Expected release fixture to expose one standalone release");
    ensure(releases[0]?.current === true, "Expected release fixture current flag");

    const doctor = await cli.collectDoctorReport(fixture.paths, {});
    ensure(doctor.installMode === "standalone", "Expected doctor to keep standalone install mode");
    ensure(doctor.currentReleaseId === fixture.releaseId, "Expected doctor to report current release");
    ensure(doctor.hermes.installed === true, "Expected doctor to detect Hermes install path");
    ensure(doctor.checks.some((check: { name: string }) => check.name === "release-history"), "Expected doctor to check release history");
    ensure(doctor.operations.stateRetention.backend === "memory", "Expected doctor to expose the state-retention backend summary");

    console.log("verify-installation-release passed");
  } finally {
    await rm(fixture.tempRoot, { recursive: true, force: true });
  }
}

await main();
