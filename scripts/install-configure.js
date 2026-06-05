import fs from "node:fs";
import path from "node:path";
import process from "node:process";

function normalize(value) {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function envFlag(name, fallback = false) {
  const value = normalize(process.env[name]);
  if (!value) {
    return fallback;
  }

  const normalized = value.toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function splitList(value) {
  const normalized = normalize(value);
  if (!normalized) {
    return [];
  }

  return normalized
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function ensureDir(directory) {
  fs.mkdirSync(directory, { recursive: true });
}

function quoteEnvValue(value) {
  return `'${String(value).replace(/'/g, `'\"'\"'`)}'`;
}

function buildConfigLines(input) {
  const ordered = [];
  const values = new Map();

  const setEnv = (key, value) => {
    if (value === undefined || value === null || value === "") {
      return;
    }
    if (!values.has(key)) {
      ordered.push(key);
    }
    values.set(key, String(value));
  };

  setEnv("ENGRAM_GATEWAY_DEPLOYMENT_MODE", "development");
  setEnv("ENGRAM_GATEWAY_DIAGNOSTIC_BOOTSTRAP", "false");
  setEnv("ENGRAM_GATEWAY_DIAGNOSTIC_PORT", input.port);
  setEnv("ENGRAM_GATEWAY_STATE_DIR", input.stateDir);
  setEnv("ENGRAM_PLATFORM_STATE_BACKEND", "local");
  setEnv("ENGRAM_PLATFORM_STATE_FILE", input.stateFile);
  setEnv("ENGRAM_TOOL_SANDBOX_PROFILE", "local");
  setEnv("LOG_LEVEL", "info");

  if (input.auth.enabled) {
    setEnv("ENGRAM_GATEWAY_AUTH_REQUIRED", "true");
    setEnv("ENGRAM_GATEWAY_AUTH_HEADER_NAME", input.auth.headerName);
    setEnv("ENGRAM_GATEWAY_API_KEY", input.auth.apiKey);
  } else {
    setEnv("ENGRAM_GATEWAY_AUTH_REQUIRED", "false");
  }

  if (input.memory.enabled) {
    setEnv("ENGRAM_MEMORY_BACKEND", "memory-graph");
    setEnv("ENGRAM_MEMORY_GRAPH_BASE_URL", input.memory.baseUrl);
    setEnv("ENGRAM_MEMORY_GRAPH_VALIDATE_ON_BOOT", "true");
  } else {
    setEnv("ENGRAM_MEMORY_BACKEND", "memory");
  }

  setEnv("ANTHROPIC_API_KEY", input.planner.anthropicApiKey);
  setEnv("ENGRAM_MODEL_PRIMARY", input.planner.primaryModel);
  if (input.planner.cheapModel) {
    setEnv("ENGRAM_MODEL_ROUTING_ENABLED", "true");
    setEnv("ENGRAM_MODEL_CHEAP", input.planner.cheapModel);
  }

  setEnv("ENGRAM_OPENCODE_MODEL_PROVIDER", input.opencode.modelProvider);
  setEnv("ENGRAM_OPENCODE_MODEL_ID", input.opencode.modelId);
  setEnv("ENGRAM_OPENCODE_HEALTHCHECK_DIRECTORY", input.opencode.healthcheckDirectory);

  if (input.providerEnv.name && input.providerEnv.value) {
    setEnv(input.providerEnv.name, input.providerEnv.value);
  }

  if (input.gatewaySkillDirs.length > 0) {
    setEnv("ENGRAM_GATEWAY_SKILLS_DIRS", input.gatewaySkillDirs.join(","));
  }

  if (input.hermes.enabled) {
    setEnv("ENGRAM_HERMES_GATEWAY_URL", input.hermes.gatewayUrl);
    setEnv("ENGRAM_HERMES_GATEWAY_VALIDATE_ON_BOOT", input.hermes.validateOnBoot ? "true" : "false");
    if (input.hermes.platforms.length > 0) {
      setEnv("ENGRAM_HERMES_GATEWAY_PLATFORMS", input.hermes.platforms.join(","));
    }
  }

  const lines = ["# Engram Platform global CLI config"];
  for (const key of ordered) {
    const value = values.get(key);
    if (value === undefined) {
      continue;
    }
    if (/^[A-Z0-9_]+$/.test(value)) {
      lines.push(`${key}=${value}`);
    } else {
      lines.push(`${key}=${quoteEnvValue(value)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function buildOpencodeConfig(input) {
  const result = {
    $schema: "https://opencode.ai/config.json"
  };

  if (input.opencode.runtime === "local" && input.opencode.modelProvider && input.opencode.modelId) {
    result.model = `${input.opencode.modelProvider}/${input.opencode.modelId}`;
  }

  if (input.opencodeSkillsPaths.length > 0) {
    result.skills = {
      paths: input.opencodeSkillsPaths
    };
  }

  if (input.pluginSpecs.length > 0) {
    result.plugin = input.pluginSpecs;
  }

  const experimental = {};
  if (input.fileEditedHook) {
    experimental.hook = experimental.hook ?? {};
    experimental.hook.file_edited = {
      default: [
        {
          command: ["bash", "-lc", input.fileEditedHook]
        }
      ]
    };
  }
  if (input.sessionCompletedHook) {
    experimental.hook = experimental.hook ?? {};
    experimental.hook.session_completed = [
      {
        command: ["bash", "-lc", input.sessionCompletedHook]
      }
    ];
  }

  if (Object.keys(experimental).length > 0) {
    result.experimental = experimental;
  }

  return `${JSON.stringify(result, null, 2)}\n`;
}

function main() {
  const cliHome = path.resolve(process.env.ENGRAM_SETUP_CLI_HOME ?? "");
  const currentLink = path.resolve(process.env.ENGRAM_SETUP_CURRENT_LINK ?? "");
  const configFile = path.resolve(process.env.ENGRAM_SETUP_CONFIG_FILE ?? path.join(cliHome, "config.env"));
  const force = envFlag("ENGRAM_SETUP_FORCE", false);

  if (!cliHome || cliHome === path.resolve("/")) {
    throw new Error("ENGRAM_SETUP_CLI_HOME is required");
  }
  if (!currentLink || currentLink === path.resolve("/")) {
    throw new Error("ENGRAM_SETUP_CURRENT_LINK is required");
  }

  const stateDir = path.join(cliHome, "state");
  const runDir = path.join(cliHome, "run");
  const logDir = path.join(cliHome, "logs");
  const hooksDir = path.join(cliHome, "hooks");
  const userSkillsDir = path.join(cliHome, "skills");
  const customSkillsDir = path.join(userSkillsDir, "custom");
  const opencodeDir = path.join(cliHome, "opencode");
  const commandsDir = path.join(opencodeDir, "commands");
  const pluginsDir = path.join(opencodeDir, "plugins");
  const opencodeConfigFile = path.join(opencodeDir, "opencode.json");
  const opencodeLink = path.join(currentLink, ".opencode");

  [
    cliHome,
    stateDir,
    runDir,
    logDir,
    hooksDir,
    userSkillsDir,
    customSkillsDir,
    opencodeDir,
    commandsDir,
    pluginsDir
  ].forEach(ensureDir);

  try {
    const existing = fs.lstatSync(opencodeLink);
    if (existing.isSymbolicLink() || existing.isDirectory() || existing.isFile()) {
      fs.rmSync(opencodeLink, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
  fs.symlinkSync(opencodeDir, opencodeLink, "dir");

  const enableCustomSkills = envFlag("ENGRAM_SETUP_ENABLE_CUSTOM_SKILLS", true);
  const extraSkillPaths = splitList(process.env.ENGRAM_SETUP_EXTRA_SKILLS_PATHS);
  const gatewaySkillDirs = [
    ...(enableCustomSkills ? [userSkillsDir] : []),
    ...extraSkillPaths
  ];
  const opencodeSkillsPaths = [
    ...(enableCustomSkills ? [customSkillsDir] : []),
    ...extraSkillPaths
  ];

  const configInput = {
    port: normalize(process.env.ENGRAM_SETUP_PORT) ?? "3030",
    stateDir,
    stateFile: path.join(stateDir, "platform-state.local.json"),
    auth: {
      enabled: envFlag("ENGRAM_SETUP_ENABLE_AUTH", false),
      headerName: normalize(process.env.ENGRAM_SETUP_AUTH_HEADER_NAME) ?? "x-api-key",
      apiKey: normalize(process.env.ENGRAM_SETUP_API_KEY) ?? ""
    },
    memory: {
      enabled: envFlag("ENGRAM_SETUP_ENABLE_MEMORY_GRAPH", false),
      baseUrl: normalize(process.env.ENGRAM_SETUP_MEMORY_GRAPH_URL) ?? ""
    },
    planner: {
      anthropicApiKey: normalize(process.env.ENGRAM_SETUP_ANTHROPIC_API_KEY),
      primaryModel: normalize(process.env.ENGRAM_SETUP_MODEL_PRIMARY),
      cheapModel: normalize(process.env.ENGRAM_SETUP_MODEL_CHEAP)
    },
    opencode: {
      modelProvider: normalize(process.env.ENGRAM_SETUP_OPENCODE_MODEL_PROVIDER),
      modelId: normalize(process.env.ENGRAM_SETUP_OPENCODE_MODEL_ID),
      healthcheckDirectory: normalize(process.env.ENGRAM_SETUP_OPENCODE_HEALTHCHECK_DIRECTORY)
    },
    providerEnv: {
      name: normalize(process.env.ENGRAM_SETUP_PROVIDER_ENV_NAME),
      value: normalize(process.env.ENGRAM_SETUP_PROVIDER_ENV_VALUE)
    },
    gatewaySkillDirs,
    opencodeSkillsPaths,
    pluginSpecs: splitList(process.env.ENGRAM_SETUP_PLUGIN_SPECS),
    fileEditedHook: normalize(process.env.ENGRAM_SETUP_FILE_EDITED_HOOK),
    sessionCompletedHook: normalize(process.env.ENGRAM_SETUP_SESSION_COMPLETED_HOOK),
    hermes: {
      enabled: envFlag("ENGRAM_SETUP_ENABLE_HERMES", false),
      gatewayUrl: normalize(process.env.ENGRAM_SETUP_HERMES_GATEWAY_URL) ?? "http://127.0.0.1:8100",
      validateOnBoot: envFlag("ENGRAM_SETUP_HERMES_VALIDATE_ON_BOOT", false),
      platforms: splitList(process.env.ENGRAM_SETUP_HERMES_PLATFORMS)
    }
  };

  if (!fs.existsSync(configFile) || force) {
    fs.writeFileSync(configFile, buildConfigLines(configInput), "utf8");
  }

  if (!fs.existsSync(opencodeConfigFile) || force) {
    fs.writeFileSync(opencodeConfigFile, buildOpencodeConfig(configInput), "utf8");
  }

  console.log(JSON.stringify({
    cliHome,
    configFile,
    opencodeConfigFile,
    gatewaySkillDirs,
    opencodeSkillsPaths,
    pluginSpecs: configInput.pluginSpecs,
    hooks: {
      fileEdited: Boolean(configInput.fileEditedHook),
      sessionCompleted: Boolean(configInput.sessionCompletedHook)
    }
  }, null, 2));
}

main();
