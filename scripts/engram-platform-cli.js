import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const DEFAULT_PORT = 3030;
const DEFAULT_HERMES_API_PORT = 8100;
const DEFAULT_MEMORY_BACKEND = "memory";
const HEALTH_TIMEOUT_MS = 15_000;
const HEALTH_POLL_INTERVAL_MS = 300;
const INSTALL_STATE_VERSION = 1;
const RELEASE_METADATA_FILE = "engram-release.json";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveRepoRoot() {
  return fs.realpathSync(path.resolve(__dirname, ".."));
}

export function resolveCliHome(env = process.env) {
  return path.resolve(env.ENGRAM_CLI_HOME ?? path.join(os.homedir(), ".engram-platform"));
}

export function resolveCliPaths(env = process.env) {
  const repoRoot = resolveRepoRoot();
  const cliHome = resolveCliHome(env);
  const installRoot = path.resolve(env.ENGRAM_PLATFORM_INSTALL_DIR ?? path.join(cliHome, "app"));
  const binDir = path.resolve(env.ENGRAM_PLATFORM_BIN_DIR ?? path.join(os.homedir(), ".local", "bin"));
  const stateDir = path.join(cliHome, "state");
  const runDir = path.join(cliHome, "run");
  const logDir = path.join(cliHome, "logs");
  const hermesHome = path.join(cliHome, "hermes");

  return {
    repoRoot,
    cliHome,
    binDir,
    installRoot,
    releasesDir: path.join(installRoot, "releases"),
    currentLink: path.join(installRoot, "current"),
    installStateFile: path.join(cliHome, "install-state.json"),
    configFile: path.join(cliHome, "config.env"),
    stateDir,
    runDir,
    logDir,
    logFile: path.join(logDir, "gateway.log"),
    pidFile: path.join(runDir, "gateway.pid"),
    gatewayEntrypoint: path.join(repoRoot, "apps", "gateway", "dist", "diagnostic-server.js"),
    stateFile: path.join(stateDir, "platform-state.local.json"),
    hermesHome,
    hermesEnvFile: path.join(hermesHome, ".env"),
    hermesConfigFile: path.join(hermesHome, "config.yaml"),
    hermesLogFile: path.join(hermesHome, "gateway.log"),
    hermesReleaseMarkerFile: path.join(hermesHome, "runtime-release.txt"),
    hermesPython: path.join(hermesHome, "venv", "bin", "python"),
    hermesPip: path.join(hermesHome, "venv", "bin", "pip"),
    hermesGatewayWrapper: path.join(binDir, "engram-hermes-gateway"),
    hermesWrapper: path.join(binDir, "engram-hermes")
  };
}

export function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const result = {
    command: "help",
    flags: {},
    positionals: []
  };

  let commandAssigned = false;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!commandAssigned && !token.startsWith("-")) {
      result.command = token;
      commandAssigned = true;
      continue;
    }

    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = args[index + 1];
      if (next && !next.startsWith("-")) {
        result.flags[key] = next;
        index += 1;
      } else {
        result.flags[key] = true;
      }
      continue;
    }

    result.positionals.push(token);
  }

  return result;
}

export function parseEnvFile(content) {
  const env = {};
  const normalized = typeof content === "string" ? content : "";

  for (const line of normalized.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith("\"") && value.endsWith("\""))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    env[key] = value;
  }

  return env;
}

export function renderCliConfig(paths, options = {}) {
  const port = normalizePort(options.port) ?? DEFAULT_PORT;
  const memoryGraphUrl = normalizeString(options.memoryGraphUrl);
  const memoryBackend = memoryGraphUrl ? "memory-graph" : DEFAULT_MEMORY_BACKEND;

  const lines = [
    "# Engram Platform global CLI config",
    "# Default deployment path: bare-metal gateway. Compose is optional for full-stack regression.",
    "ENGRAM_GATEWAY_DEPLOYMENT_MODE=development",
    "ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP=false",
    `ENGRAM_GATEWAY_DIAGNOSTIC_PORT=${port}`,
    `ENGRAM_GATEWAY_STATE_DIR=${paths.stateDir}`,
    "ENGRAM_PLATFORM_STATE_BACKEND=local",
    `ENGRAM_PLATFORM_STATE_FILE=${paths.stateFile}`,
    "ENGRAM_TOOL_SANDBOX_PROFILE=local",
    `ENGRAM_MEMORY_BACKEND=${memoryBackend}`,
    "LOG_LEVEL=info"
  ];

  if (memoryGraphUrl) {
    lines.push(`ENGRAM_MEMORY_GRAPH_BASE_URL=${memoryGraphUrl}`);
    lines.push("ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT=true");
  }

  return `${lines.join("\n")}\n`;
}

export function buildGatewayEnv(paths, fileEnv = {}, overrides = {}) {
  const env = {
    ...process.env,
    ...fileEnv
  };

  env.ENGRAM_GATEWAY_LOG_FILE = paths.logFile;
  env.ENGRAM_INSTALL_MODE = detectInstallMode(paths);
  const currentReleaseId = getCurrentReleaseId(paths);
  if (currentReleaseId) {
    env.ENGRAM_RELEASE_ID = currentReleaseId;
  }
  env.ENGRAM_GATEWAY_STATE_DIR = normalizeString(fileEnv.ENGRAM_GATEWAY_STATE_DIR) ?? paths.stateDir;
  env.ENGRAM_PLATFORM_STATE_FILE = normalizeString(fileEnv.ENGRAM_PLATFORM_STATE_FILE) ?? paths.stateFile;
  env.ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP = normalizeString(fileEnv.ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP) ?? "false";
  env.ENGRAM_MEMORY_BACKEND = normalizeString(fileEnv.ENGRAM_MEMORY_BACKEND) ?? DEFAULT_MEMORY_BACKEND;
  env.ENGRAM_GATEWAY_DIAGNOSTIC_PORT = String(
    normalizePort(overrides.port)
    ?? normalizePort(fileEnv.ENGRAM_GATEWAY_DIAGNOSTIC_PORT)
    ?? DEFAULT_PORT
  );

  const memoryBackend = normalizeString(overrides.memoryBackend);
  if (memoryBackend) {
    env.ENGRAM_MEMORY_BACKEND = memoryBackend;
  }

  const memoryGraphUrl = normalizeString(overrides.memoryGraphUrl);
  if (memoryGraphUrl) {
    env.ENGRAM_MEMORY_BACKEND = "memory-graph";
    env.ENGRAM_MEMORY_GRAPH_BASE_URL = memoryGraphUrl;
    env.ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT = "true";
  }

  return env;
}

function normalizeString(value) {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizePort(value) {
  if (value === undefined || value === null || value === false) {
    return undefined;
  }

  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readRecentLogTail(filePath, lineLimit = 20) {
  if (!filePath || !fs.existsSync(filePath)) {
    return [];
  }

  const lines = fs.readFileSync(filePath, "utf8")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(-lineLimit);
}

function ensureDir(directory) {
  fs.mkdirSync(directory, { recursive: true });
}

function readConfigEnv(paths) {
  if (!fs.existsSync(paths.configFile)) {
    return {};
  }

  return parseEnvFile(fs.readFileSync(paths.configFile, "utf8"));
}

function ensureConfig(paths, options = {}) {
  ensureDir(paths.cliHome);
  ensureDir(paths.stateDir);
  ensureDir(paths.runDir);
  ensureDir(paths.logDir);

  if (fs.existsSync(paths.configFile) && !options.force) {
    return false;
  }

  fs.writeFileSync(paths.configFile, renderCliConfig(paths, options), "utf8");
  return true;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid(paths) {
  if (!fs.existsSync(paths.pidFile)) {
    return undefined;
  }

  const parsed = Number.parseInt(fs.readFileSync(paths.pidFile, "utf8").trim(), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function writePid(paths, pid) {
  ensureDir(paths.runDir);
  fs.writeFileSync(paths.pidFile, `${pid}\n`, "utf8");
}

function removePid(paths) {
  if (fs.existsSync(paths.pidFile)) {
    fs.unlinkSync(paths.pidFile);
  }
}

function commandExists(command) {
  const probe = spawnSync(command, ["--version"], {
    stdio: "ignore",
    env: process.env
  });
  return !probe.error;
}

function resolveDockerCommand() {
  const candidates = process.platform === "win32"
    ? ["docker.exe", "docker"]
    : [
        "docker",
        "/mnt/c/Program Files/Docker/Docker/resources/bin/docker.exe"
      ];

  for (const candidate of candidates) {
    if (commandExists(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function resolvePnpmInvocation() {
  const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  if (commandExists(pnpmCommand)) {
    return { command: pnpmCommand, argsPrefix: [] };
  }

  const corepackCommand = process.platform === "win32" ? "corepack.cmd" : "corepack";
  if (commandExists(corepackCommand)) {
    return { command: corepackCommand, argsPrefix: ["pnpm"] };
  }

  throw new Error("未找到 pnpm，也无法通过 corepack 调用 pnpm");
}

function runSync(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    env: options.env ?? process.env
  });

  if (result.error) {
    throw new Error(`无法执行 ${command}: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const stderr = options.capture ? result.stderr?.toString("utf8")?.trim() : "";
    const stdout = options.capture ? result.stdout?.toString("utf8")?.trim() : "";
    const details = [stderr, stdout].filter(Boolean).join("\n");
    throw new Error(
      `${command} ${args.join(" ")} 失败，退出码 ${result.status ?? "unknown"}${details ? `\n${details}` : ""}`
    );
  }

  if (options.capture) {
    return {
      stdout: result.stdout?.toString("utf8") ?? "",
      stderr: result.stderr?.toString("utf8") ?? ""
    };
  }

  return {
    stdout: "",
    stderr: ""
  };
}

function runPnpm(paths, args) {
  const pnpm = resolvePnpmInvocation();
  runSync(pnpm.command, [...pnpm.argsPrefix, ...args], {
    cwd: paths.repoRoot,
    env: process.env
  });
}

function ensureInstallAndBuild(paths) {
  const hasNodeModules = fs.existsSync(path.join(paths.repoRoot, "node_modules"));
  if (!hasNodeModules) {
    runPnpm(paths, ["install", "--frozen-lockfile"]);
  }

  if (!fs.existsSync(paths.gatewayEntrypoint)) {
    runPnpm(paths, ["build"]);
  }
}

async function waitForHealth(url) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return true;
      }
    } catch {
      // Keep polling until timeout.
    }

    await new Promise((resolve) => {
      setTimeout(resolve, HEALTH_POLL_INTERVAL_MS);
    });
  }

  return false;
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }

  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonFile(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function safeRealpath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return undefined;
  }
}

export function detectInstallMode(paths) {
  const repoRoot = safeRealpath(paths.repoRoot);
  const currentRoot = safeRealpath(paths.currentLink);
  const releasesDir = safeRealpath(paths.releasesDir);

  if (!repoRoot || !currentRoot || !releasesDir) {
    return "linked";
  }

  const releasePrefix = `${releasesDir}${path.sep}`;
  if (repoRoot === currentRoot && repoRoot.startsWith(releasePrefix)) {
    return "standalone";
  }

  return "linked";
}

function readInstallState(paths) {
  const state = readJsonFile(paths.installStateFile);
  if (!state || typeof state !== "object") {
    return undefined;
  }
  return state;
}

function getCurrentReleaseId(paths) {
  const currentRoot = safeRealpath(paths.currentLink);
  return currentRoot ? path.basename(currentRoot) : undefined;
}

function getReleaseRoot(paths, releaseId) {
  if (!releaseId) {
    return undefined;
  }

  const releaseRoot = path.join(paths.releasesDir, releaseId);
  return fs.existsSync(releaseRoot) ? releaseRoot : undefined;
}

function readReleaseMetadata(paths, releaseId) {
  const releaseRoot = getReleaseRoot(paths, releaseId);
  if (!releaseRoot) {
    return undefined;
  }

  const metadataFile = path.join(releaseRoot, RELEASE_METADATA_FILE);
  const metadata = readJsonFile(metadataFile);
  if (metadata && typeof metadata === "object") {
    return metadata;
  }

  const stats = fs.statSync(releaseRoot);
  return {
    version: INSTALL_STATE_VERSION,
    releaseId,
    installedAt: stats.mtime.toISOString(),
    releaseRoot
  };
}

export function listReleaseRecords(paths) {
  if (!fs.existsSync(paths.releasesDir)) {
    return [];
  }

  const currentReleaseId = getCurrentReleaseId(paths);
  return fs.readdirSync(paths.releasesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const metadata = readReleaseMetadata(paths, entry.name) ?? {
        releaseId: entry.name,
        releaseRoot: path.join(paths.releasesDir, entry.name)
      };
      return {
        ...metadata,
        releaseId: metadata.releaseId ?? entry.name,
        releaseRoot: metadata.releaseRoot ?? path.join(paths.releasesDir, entry.name),
        current: currentReleaseId === entry.name
      };
    })
    .sort((left, right) => String(right.releaseId).localeCompare(String(left.releaseId)));
}

function reconstructInstallState(paths) {
  const mode = detectInstallMode(paths);
  if (mode !== "standalone") {
    return undefined;
  }

  const releases = listReleaseRecords(paths);
  if (releases.length === 0) {
    return undefined;
  }

  const currentRelease = releases.find((release) => release.current) ?? releases[0];
  const previousRelease = releases.find((release) => release.releaseId !== currentRelease.releaseId);
  const state = {
    version: INSTALL_STATE_VERSION,
    installMode: "standalone",
    cliHome: paths.cliHome,
    binDir: paths.binDir,
    installRoot: paths.installRoot,
    releasesDir: paths.releasesDir,
    currentLink: paths.currentLink,
    currentReleaseId: currentRelease.releaseId,
    previousReleaseId: previousRelease?.releaseId,
    source: currentRelease.source,
    hermes: currentRelease.hermes,
    updatedAt: new Date().toISOString()
  };
  writeJsonFile(paths.installStateFile, state);
  return state;
}

function ensureInstallState(paths) {
  return readInstallState(paths) ?? reconstructInstallState(paths);
}

function parseHermesPortFromUrl(url) {
  const normalized = normalizeString(url);
  if (!normalized) {
    return DEFAULT_HERMES_API_PORT;
  }

  try {
    const parsed = new URL(normalized).port;
    return parsed ? Number.parseInt(parsed, 10) : DEFAULT_HERMES_API_PORT;
  } catch {
    return DEFAULT_HERMES_API_PORT;
  }
}

async function collectHermesStatus(paths, fileEnv = {}) {
  const wrapperInstalled = fs.existsSync(paths.hermesWrapper);
  const gatewayWrapperInstalled = fs.existsSync(paths.hermesGatewayWrapper);
  const homeExists = fs.existsSync(paths.hermesHome);
  const venvExists = fs.existsSync(paths.hermesPython);
  const envExists = fs.existsSync(paths.hermesEnvFile);
  const configExists = fs.existsSync(paths.hermesConfigFile);
  const releaseMarker = fs.existsSync(paths.hermesReleaseMarkerFile)
    ? fs.readFileSync(paths.hermesReleaseMarkerFile, "utf8").trim()
    : undefined;
  const gatewayUrl = normalizeString(fileEnv.ENGRAM_HERMES_GATEWAY_URL)
    ?? (homeExists ? `http://127.0.0.1:${DEFAULT_HERMES_API_PORT}` : undefined);
  const port = parseHermesPortFromUrl(gatewayUrl);

  let running = false;
  let healthy = false;
  if (gatewayUrl) {
    try {
      const response = await fetch(new URL("/health", gatewayUrl));
      healthy = response.ok;
      running = response.ok;
    } catch {
      running = false;
      healthy = false;
    }
  }

  return {
    installed: homeExists || wrapperInstalled || gatewayWrapperInstalled,
    homeExists,
    wrapperInstalled,
    gatewayWrapperInstalled,
    venvExists,
    envExists,
    configExists,
    gatewayUrl,
    port,
    running,
    healthy,
    releaseMarker
  };
}

async function collectStatus(paths, options = {}) {
  const fileEnv = readEffectiveConfigEnv(paths);
  const env = buildGatewayEnv(paths, fileEnv, options);
  const port = normalizePort(env.ENGRAM_GATEWAY_DIAGNOSTIC_PORT) ?? DEFAULT_PORT;
  const pid = readPid(paths);
  const running = isProcessAlive(pid);
  const status = {
    repoRoot: paths.repoRoot,
    cliHome: paths.cliHome,
    configFile: paths.configFile,
    logFile: paths.logFile,
    pidFile: paths.pidFile,
    pid: running ? pid : undefined,
    port,
    adminUrl: `http://127.0.0.1:${port}/admin`,
    healthUrl: `http://127.0.0.1:${port}/health`,
    readyUrl: `http://127.0.0.1:${port}/ready`,
    running,
    healthy: false,
    ready: false,
    installMode: detectInstallMode(paths),
    currentReleaseId: getCurrentReleaseId(paths),
    stateBackend: normalizeString(env.ENGRAM_PLATFORM_STATE_BACKEND) ?? "memory",
    stateFile: normalizeString(env.ENGRAM_PLATFORM_STATE_FILE),
    stateDirectory: normalizeString(env.ENGRAM_GATEWAY_STATE_DIR),
    logTail: readRecentLogTail(paths.logFile, 10)
  };

  if (!running && pid !== undefined) {
    removePid(paths);
  }

  if (running) {
    try {
      const response = await fetch(status.healthUrl);
      status.healthy = response.ok;
    } catch {
      status.healthy = false;
    }
    try {
      const response = await fetch(status.readyUrl);
      status.ready = response.ok;
    } catch {
      status.ready = false;
    }
  }

  return status;
}

function readEffectiveConfigEnv(paths) {
  const fileEnv = readConfigEnv(paths);
  if (Object.keys(fileEnv).length > 0) {
    return fileEnv;
  }

  const installMode = detectInstallMode(paths);
  if (installMode !== "linked") {
    return fileEnv;
  }

  const fallbackFiles = [
    path.join(paths.repoRoot, ".env.local"),
    path.join(paths.repoRoot, ".env"),
    path.join(paths.repoRoot, ".env.production")
  ];
  for (const fallbackFile of fallbackFiles) {
    if (fs.existsSync(fallbackFile)) {
      return parseEnvFile(fs.readFileSync(fallbackFile, "utf8"));
    }
  }

  return fileEnv;
}

export async function collectDoctorReport(paths, options = {}) {
  const issues = [];
  const fixesApplied = [];

  if (options.fix) {
    ensureDir(paths.cliHome);
    ensureDir(paths.stateDir);
    ensureDir(paths.runDir);
    ensureDir(paths.logDir);
    if (!fs.existsSync(paths.configFile)) {
      ensureConfig(paths, {
        port: options.port,
        memoryGraphUrl: options["memory-graph-url"]
      });
      fixesApplied.push(`已补默认配置: ${paths.configFile}`);
    }
  }

  const status = await collectStatus(paths, options);
  if (!status.running && readPid(paths) !== undefined) {
    removePid(paths);
    fixesApplied.push(`已清理陈旧 PID: ${paths.pidFile}`);
  }

  const installState = ensureInstallState(paths);
  const releases = listReleaseRecords(paths);
  const fileEnv = readEffectiveConfigEnv(paths);
  const hermes = await collectHermesStatus(paths, fileEnv);
  const logTail = readRecentLogTail(paths.logFile, 20);
  const localEnvExample = path.join(paths.repoRoot, "docs", "examples", "platform.local.env.example");
  const composeEnvExample = path.join(paths.repoRoot, "docs", "examples", "platform.compose.env.example");
  const productionEnvExample = path.join(paths.repoRoot, "docs", "examples", "platform.production.env.example");
  const dockerComposeFile = path.join(paths.repoRoot, "docker-compose.yml");
  const dockerCommand = resolveDockerCommand();
  const dockerAvailable = typeof dockerCommand === "string";

  let dockerComposeAvailable = false;
  if (dockerAvailable) {
    try {
      runSync(dockerCommand, ["compose", "version"], {
        capture: true
      });
      dockerComposeAvailable = true;
    } catch {
      dockerComposeAvailable = false;
    }
  }

  const installMode = status.installMode;
  const checks = [
    {
      name: "config",
      ok: fs.existsSync(paths.configFile),
      detail: paths.configFile
    },
    {
      name: "gateway-build",
      ok: fs.existsSync(paths.gatewayEntrypoint),
      detail: paths.gatewayEntrypoint
    },
    {
      name: "node-modules",
      ok: fs.existsSync(path.join(paths.repoRoot, "node_modules")),
      detail: path.join(paths.repoRoot, "node_modules")
    },
    {
      name: "local-env-example",
      ok: fs.existsSync(localEnvExample),
      detail: localEnvExample
    },
    {
      name: "compose-env-example",
      ok: fs.existsSync(composeEnvExample),
      detail: composeEnvExample
    },
    {
      name: "production-env-example",
      ok: fs.existsSync(productionEnvExample),
      detail: productionEnvExample
    },
    {
      name: "docker-compose-file",
      ok: fs.existsSync(dockerComposeFile),
      detail: dockerComposeFile
    },
    {
      name: "docker-compose-command",
      ok: installMode === "linked" || installMode === "standalone"
        ? true
        : dockerComposeAvailable,
      detail: dockerComposeAvailable
        ? dockerCommand
        : "docker compose unavailable (optional unless you need compose/full-stack regression)"
    }
  ];

  const linkedFallbackConfigFiles = [
    path.join(paths.repoRoot, ".env.local"),
    path.join(paths.repoRoot, ".env"),
    path.join(paths.repoRoot, ".env.production")
  ];

  if (status.installMode === "standalone") {
    checks.push({
      name: "install-state",
      ok: Boolean(installState),
      detail: paths.installStateFile
    });
    checks.push({
      name: "release-history",
      ok: releases.length > 0,
      detail: `${releases.length} releases`
    });
  }

  if (hermes.installed) {
    checks.push({
      name: "hermes-runtime",
      ok: hermes.venvExists && hermes.envExists && hermes.configExists,
      detail: paths.hermesHome
    });
  }

  if (status.installMode === "linked") {
    const fallbackConfigFile = linkedFallbackConfigFiles.find((candidate) => fs.existsSync(candidate));
    checks[0] = {
      name: "config",
      ok: Boolean(fallbackConfigFile),
      detail: fallbackConfigFile ?? `${paths.configFile} (or repo .env.local/.env/.env.production)`
    };
  }

  for (const check of checks) {
    if (!check.ok) {
      issues.push(`${check.name}: ${check.detail}`);
    }
  }

  return {
    ok: issues.length === 0,
    installMode: status.installMode,
    currentReleaseId: status.currentReleaseId,
    fixesApplied,
    issues,
    status,
    hermes,
    operations: {
      readiness: status.ready ? "ready" : "degraded",
      stateRetention: {
        backend: status.stateBackend,
        stateFile: status.stateFile,
        stateDirectory: status.stateDirectory
      },
      logs: {
        file: paths.logFile,
        tail: logTail
      }
    },
    installState,
    releases,
    checks
  };
}

function formatJson(value) {
  return JSON.stringify(value, null, 2);
}

function printHelp() {
  console.log(`
Engram Platform CLI

用法:
  engram-platform init [--force] [--port 3030] [--memory-graph-url http://host:port]
  engram-platform start [--foreground] [--port 3030] [--memory-graph-url http://host:port]
  engram-platform stop
  engram-platform status [--json]
  engram-platform paths [--json]
  engram-platform doctor [--fix] [--json]
  engram-platform releases [--json]
  engram-platform upgrade [--source PATH|--git-url URL|--archive-url URL] [--branch main]
  engram-platform rollback [RELEASE_ID] [--json]
  engram-platform uninstall [--purge] [--yes]

说明:
  - 默认 CLI 家目录: ~/.engram-platform
  - 如需改到别的目录，可设置 ENGRAM_CLI_HOME=/your/path
  - 全局安装推荐在仓库根目录执行: pnpm link --global
  `.trim());
}

async function handleInit(paths, flags) {
  const written = ensureConfig(paths, {
    force: Boolean(flags.force),
    port: flags.port,
    memoryGraphUrl: flags["memory-graph-url"]
  });

  if (!written) {
    console.log(`配置已存在: ${paths.configFile}`);
    console.log("如需覆盖，请追加 --force");
    return 0;
  }

  console.log(`已初始化全局配置: ${paths.configFile}`);
  console.log(`状态目录: ${paths.stateDir}`);
  return 0;
}

async function handleStart(paths, flags) {
  if (!fs.existsSync(paths.configFile)) {
    ensureConfig(paths, {
      port: flags.port,
      memoryGraphUrl: flags["memory-graph-url"]
    });
    console.log(`未检测到配置，已生成默认配置: ${paths.configFile}`);
  }

  const statusBefore = await collectStatus(paths, flags);
  if (statusBefore.running) {
    console.log(`平台已在运行: PID ${statusBefore.pid}`);
    console.log(`Admin: ${statusBefore.adminUrl}`);
    return 0;
  }

  ensureInstallAndBuild(paths);

  const env = buildGatewayEnv(paths, readConfigEnv(paths), {
    port: flags.port,
    memoryGraphUrl: flags["memory-graph-url"],
    memoryBackend: flags["memory-backend"]
  });

  ensureDir(paths.logDir);
  ensureDir(paths.runDir);
  ensureDir(paths.stateDir);

  if (flags.foreground) {
    const child = spawn(process.execPath, [paths.gatewayEntrypoint], {
      cwd: paths.repoRoot,
      stdio: "inherit",
      env
    });

    const exitCode = await new Promise((resolve) => {
      child.on("exit", (code) => resolve(code ?? 0));
    });
    return exitCode;
  }

  const logFd = fs.openSync(paths.logFile, "a");
  const child = spawn(process.execPath, [paths.gatewayEntrypoint], {
    cwd: paths.repoRoot,
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env
  });
  child.unref();
  fs.closeSync(logFd);
  writePid(paths, child.pid);

  const port = normalizePort(env.ENGRAM_GATEWAY_DIAGNOSTIC_PORT) ?? DEFAULT_PORT;
  const healthy = await waitForHealth(`http://127.0.0.1:${port}/health`);

  console.log(`已启动平台: PID ${child.pid}`);
  console.log(`Admin: http://127.0.0.1:${port}/admin`);
  console.log(`Log: ${paths.logFile}`);
  if (!healthy) {
    console.log("启动进程已拉起，但健康检查尚未在超时窗口内通过；请查看日志。");
  }

  return 0;
}

async function handleStop(paths) {
  const pid = readPid(paths);
  if (!pid) {
    console.log("平台当前未运行。");
    return 0;
  }

  if (!isProcessAlive(pid)) {
    removePid(paths);
    console.log("发现陈旧 PID 文件，已清理。");
    return 0;
  }

  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      removePid(paths);
      console.log(`已停止平台: PID ${pid}`);
      return 0;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  }

  process.kill(pid, "SIGKILL");
  removePid(paths);
  console.log(`已强制停止平台: PID ${pid}`);
  return 0;
}

async function handleStatus(paths, flags) {
  const status = await collectStatus(paths);
  if (flags.json) {
    console.log(formatJson(status));
    return 0;
  }

  console.log(`Mode: ${status.installMode}`);
  if (status.currentReleaseId) {
    console.log(`Release: ${status.currentReleaseId}`);
  }
  console.log(`Repo: ${status.repoRoot}`);
  console.log(`Home: ${status.cliHome}`);
  console.log(`Config: ${status.configFile}`);
  console.log(`Log: ${status.logFile}`);
  console.log(`Port: ${status.port}`);
  console.log(`Admin: ${status.adminUrl}`);
  console.log(`Running: ${status.running ? "yes" : "no"}`);
  console.log(`Healthy: ${status.healthy ? "yes" : "no"}`);
  console.log(`Ready: ${status.ready ? "yes" : "no"}`);
  console.log(`State Backend: ${status.stateBackend}`);
  if (status.stateFile) {
    console.log(`State File: ${status.stateFile}`);
  }
  if (status.pid) {
    console.log(`PID: ${status.pid}`);
  }
  if (status.logTail.length > 0) {
    console.log("Recent Log Tail:");
    for (const line of status.logTail) {
      console.log(`  ${line}`);
    }
  }
  return 0;
}

async function handlePaths(paths, flags) {
  if (flags.json) {
    console.log(formatJson(paths));
    return 0;
  }

  console.log(`Repo: ${paths.repoRoot}`);
  console.log(`Home: ${paths.cliHome}`);
  console.log(`Bin: ${paths.binDir}`);
  console.log(`Install Root: ${paths.installRoot}`);
  console.log(`Current: ${paths.currentLink}`);
  console.log(`Releases: ${paths.releasesDir}`);
  console.log(`Config: ${paths.configFile}`);
  console.log(`State: ${paths.stateDir}`);
  console.log(`Run: ${paths.runDir}`);
  console.log(`Logs: ${paths.logDir}`);
  console.log(`Hermes: ${paths.hermesHome}`);
  return 0;
}

async function handleDoctor(paths, flags) {
  const report = await collectDoctorReport(paths, flags);

  if (flags.json) {
    console.log(formatJson(report));
    return report.ok ? 0 : 1;
  }

  console.log(`Mode: ${report.installMode}`);
  if (report.currentReleaseId) {
    console.log(`Release: ${report.currentReleaseId}`);
  }
  console.log(`Gateway running: ${report.status.running ? "yes" : "no"}`);
  console.log(`Gateway healthy: ${report.status.healthy ? "yes" : "no"}`);
  console.log(`Gateway ready: ${report.status.ready ? "yes" : "no"}`);
  console.log(`Hermes installed: ${report.hermes.installed ? "yes" : "no"}`);
  if (report.hermes.installed) {
    console.log(`Hermes healthy: ${report.hermes.healthy ? "yes" : "no"}`);
  }
  console.log(`Checks: ${report.checks.filter((check) => check.ok).length}/${report.checks.length}`);
  console.log(`State retention: ${report.operations.stateRetention.backend}`);
  if (report.operations.stateRetention.stateFile) {
    console.log(`State file: ${report.operations.stateRetention.stateFile}`);
  }
  if (report.operations.logs.tail.length > 0) {
    console.log("Recent log tail:");
    for (const line of report.operations.logs.tail) {
      console.log(`  - ${line}`);
    }
  }

  if (report.fixesApplied.length > 0) {
    console.log("Fixes:");
    for (const fix of report.fixesApplied) {
      console.log(`  - ${fix}`);
    }
  }

  if (report.issues.length > 0) {
    console.log("Issues:");
    for (const issue of report.issues) {
      console.log(`  - ${issue}`);
    }
    return 1;
  }

  console.log("Doctor 检查通过。");
  return 0;
}

async function handleReleases(paths, flags) {
  const releases = listReleaseRecords(paths);
  if (flags.json) {
    console.log(formatJson(releases));
    return 0;
  }

  if (releases.length === 0) {
    console.log("当前没有 standalone release 历史。");
    return 0;
  }

  for (const release of releases) {
    const marker = release.current ? "*" : " ";
    console.log(`${marker} ${release.releaseId}`);
    if (release.installedAt) {
      console.log(`    installedAt: ${release.installedAt}`);
    }
    if (release.source?.type) {
      console.log(`    source: ${release.source.type}${release.source.location ? ` ${release.source.location}` : ""}`);
    }
  }
  return 0;
}

function buildSourceSpecFromFlags(flags, installState) {
  if (flags.source) {
    const location = path.resolve(String(flags.source));
    return { type: "source", location, args: ["--source", location] };
  }

  if (flags["archive-url"]) {
    return {
      type: "archive",
      location: String(flags["archive-url"]),
      args: ["--archive-url", String(flags["archive-url"])]
    };
  }

  if (flags["git-url"]) {
    const args = ["--git-url", String(flags["git-url"])];
    if (flags.branch) {
      args.push("--branch", String(flags.branch));
    }
    return {
      type: "git",
      location: String(flags["git-url"]),
      ref: normalizeString(flags.branch),
      args
    };
  }

  if (installState?.source?.type) {
    const source = installState.source;
    if (source.type === "source" && source.location) {
      return {
        type: "source",
        location: source.location,
        args: ["--source", source.location]
      };
    }
    if (source.type === "archive" && source.location) {
      return {
        type: "archive",
        location: source.location,
        args: ["--archive-url", source.location]
      };
    }
    if (source.type === "git" && source.location) {
      const args = ["--git-url", source.location];
      if (source.ref) {
        args.push("--branch", source.ref);
      }
      return {
        type: "git",
        location: source.location,
        ref: source.ref,
        args
      };
    }
  }

  return undefined;
}

function stopHermesGateway(paths) {
  if (!fs.existsSync(paths.hermesGatewayWrapper)) {
    return;
  }

  try {
    runSync(paths.hermesGatewayWrapper, ["stop"], {
      env: {
        ...process.env,
        HERMES_HOME: paths.hermesHome
      }
    });
  } catch {
    // Best effort stop only.
  }
}

async function startHermesGateway(paths, gatewayUrl) {
  if (!fs.existsSync(paths.hermesGatewayWrapper)) {
    return false;
  }

  ensureDir(paths.hermesHome);
  const hermesLogFd = fs.openSync(paths.hermesLogFile, "a");
  const child = spawn(paths.hermesGatewayWrapper, ["run", "--replace"], {
    detached: true,
    stdio: ["ignore", hermesLogFd, hermesLogFd],
    env: {
      ...process.env,
      HERMES_HOME: paths.hermesHome
    }
  });
  child.unref();
  fs.closeSync(hermesLogFd);

  const healthUrl = gatewayUrl ? new URL("/health", gatewayUrl).toString() : `http://127.0.0.1:${DEFAULT_HERMES_API_PORT}/health`;
  return waitForHealth(healthUrl);
}

function syncHermesRuntime(paths, releaseRoot) {
  if (!fs.existsSync(paths.hermesPip)) {
    throw new Error(`Hermes venv 不存在: ${paths.hermesPip}`);
  }

  const runtimeDir = path.join(releaseRoot, "services", "gateway-hermes", "runtime");
  if (!fs.existsSync(path.join(runtimeDir, "pyproject.toml"))) {
    throw new Error(`Hermes runtime 缺少 pyproject.toml: ${runtimeDir}`);
  }

  runSync(paths.hermesPip, ["install", "--upgrade", "--force-reinstall", `${runtimeDir}[messaging]`], {
    env: process.env
  });
  fs.writeFileSync(paths.hermesReleaseMarkerFile, `${path.basename(releaseRoot)}\n`, "utf8");
}

async function handleUpgrade(paths, flags) {
  const mode = detectInstallMode(paths);
  if (mode !== "standalone") {
    runPnpm(paths, ["install", "--frozen-lockfile"]);
    runPnpm(paths, ["build"]);
    console.log("当前是源码/全局链接模式，已在当前仓库完成 install + build。");
    return 0;
  }

  const installState = ensureInstallState(paths);
  const source = buildSourceSpecFromFlags(flags, installState);
  if (!source) {
    throw new Error("无法确定升级来源；请显式传入 --source / --git-url / --archive-url");
  }

  const statusBefore = await collectStatus(paths);
  const hermesBefore = await collectHermesStatus(paths, readConfigEnv(paths));
  const installerScript = path.join(paths.repoRoot, "scripts", "install.sh");

  if (statusBefore.running) {
    await handleStop(paths);
  }
  if (hermesBefore.running) {
    stopHermesGateway(paths);
  }

  const args = [
    installerScript,
    "--dir", paths.installRoot,
    "--cli-home", paths.cliHome,
    "--bin-dir", paths.binDir,
    "--non-interactive",
    ...source.args
  ];

  if (flags.force) {
    args.push("--force");
  }
  if (flags["skip-install"]) {
    args.push("--skip-install");
  }
  if (flags["skip-build"]) {
    args.push("--skip-build");
  }
  if (statusBefore.running) {
    args.push("--start");
  }

  const hermesEnabled = hermesBefore.installed || installState?.hermes?.enabled;
  const hermesPort = parseHermesPortFromUrl(
    normalizeString(flags["hermes-gateway-url"])
    ?? hermesBefore.gatewayUrl
    ?? installState?.hermes?.gatewayUrl
  );
  if (hermesEnabled) {
    args.push("--with-hermes", "--hermes-api-port", String(hermesPort));
    if (hermesBefore.running) {
      args.push("--start-hermes");
    }
  }

  runSync("bash", args, {
    cwd: paths.repoRoot,
    env: process.env
  });

  console.log(`升级完成，当前 release: ${getCurrentReleaseId(paths) ?? "unknown"}`);
  return 0;
}

async function handleRollback(paths, flags, positionals) {
  const mode = detectInstallMode(paths);
  if (mode !== "standalone") {
    throw new Error("rollback 只支持 standalone release 安装；源码/全局链接模式没有 release 历史可回退");
  }

  const installState = ensureInstallState(paths);
  const currentReleaseId = getCurrentReleaseId(paths);
  const releases = listReleaseRecords(paths);
  if (releases.length < 2) {
    throw new Error("当前没有可回退的历史 release");
  }

  const explicitReleaseId = normalizeString(positionals[0]);
  const fallbackReleaseId = normalizeString(installState?.previousReleaseId)
    ?? releases.find((release) => release.releaseId !== currentReleaseId)?.releaseId;
  const targetReleaseId = explicitReleaseId ?? fallbackReleaseId;
  if (!targetReleaseId) {
    throw new Error("未找到 rollback 目标 release");
  }
  if (targetReleaseId === currentReleaseId) {
    throw new Error(`当前已经在 release ${targetReleaseId}`);
  }

  const targetRoot = getReleaseRoot(paths, targetReleaseId);
  if (!targetRoot) {
    throw new Error(`目标 release 不存在: ${targetReleaseId}`);
  }

  const statusBefore = await collectStatus(paths);
  const hermesBefore = await collectHermesStatus(paths, readConfigEnv(paths));

  if (statusBefore.running) {
    await handleStop(paths);
  }
  if (hermesBefore.running) {
    stopHermesGateway(paths);
  }

  fs.rmSync(paths.currentLink, { recursive: true, force: true });
  fs.symlinkSync(targetRoot, paths.currentLink, "dir");

  const targetMetadata = readReleaseMetadata(paths, targetReleaseId);
  writeJsonFile(paths.installStateFile, {
    version: INSTALL_STATE_VERSION,
    installMode: "standalone",
    cliHome: paths.cliHome,
    binDir: paths.binDir,
    installRoot: paths.installRoot,
    releasesDir: paths.releasesDir,
    currentLink: paths.currentLink,
    currentReleaseId: targetReleaseId,
    previousReleaseId: currentReleaseId,
    source: targetMetadata?.source,
    hermes: targetMetadata?.hermes,
    updatedAt: new Date().toISOString()
  });

  if (hermesBefore.installed && fs.existsSync(paths.hermesPip)) {
    syncHermesRuntime(paths, targetRoot);
  }

  if (statusBefore.running) {
    await handleStart(paths, {});
  }
  if (hermesBefore.running) {
    await startHermesGateway(paths, hermesBefore.gatewayUrl);
  }

  if (flags.json) {
    console.log(formatJson({
      previousReleaseId: currentReleaseId,
      currentReleaseId: targetReleaseId
    }));
  } else {
    console.log(`已回退到 release: ${targetReleaseId}`);
  }
  return 0;
}

async function handleUninstall(paths, flags) {
  const statusBefore = await collectStatus(paths);
  const hermesBefore = await collectHermesStatus(paths, readConfigEnv(paths));

  if (statusBefore.running) {
    await handleStop(paths);
  }
  if (hermesBefore.running) {
    stopHermesGateway(paths);
  }

  const uninstallScript = path.join(paths.repoRoot, "scripts", "uninstall.sh");
  const args = [
    uninstallScript,
    "--cli-home", paths.cliHome,
    "--bin-dir", paths.binDir,
    "--yes"
  ];
  if (flags.purge) {
    args.push("--purge");
  }

  runSync("bash", args, {
    cwd: paths.repoRoot,
    env: process.env
  });
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const { command, flags, positionals } = parseArgs(argv);
  const paths = resolveCliPaths();

  switch (command) {
    case "init":
      return handleInit(paths, flags);
    case "start":
      return handleStart(paths, flags);
    case "stop":
      return handleStop(paths);
    case "status":
      return handleStatus(paths, flags);
    case "paths":
      return handlePaths(paths, flags);
    case "doctor":
      return handleDoctor(paths, flags);
    case "releases":
      return handleReleases(paths, flags);
    case "upgrade":
      return handleUpgrade(paths, flags);
    case "rollback":
      return handleRollback(paths, flags, positionals);
    case "uninstall":
      return handleUninstall(paths, flags);
    case "help":
    case "--help":
    case "-h":
    default:
      printHelp();
      return 0;
  }
}
