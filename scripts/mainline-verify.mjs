import { spawn } from "node:child_process";
import process from "node:process";

function parseArgs(argv) {
  const args = new Set(argv);
  return {
    help: args.has("--help") || args.has("-h"),
    skipTypecheck: args.has("--skip-typecheck"),
    skipBuild: args.has("--skip-build")
  };
}

function getPnpmCommand() {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function printHelp() {
  console.log(
    [
      "Usage: node ./scripts/mainline-verify.mjs [options]",
      "",
      "Options:",
      "  --skip-typecheck  Skip the top-level typecheck step.",
      "  --skip-build      Skip the top-level build step.",
      "  -h, --help        Show this help message."
    ].join("\n")
  );
}

function runStep(step) {
  return new Promise((resolve, reject) => {
    console.log(`\n[mainline] ${step.label}`);
    console.log(`[mainline] $ ${[step.command, ...step.args].join(" ")}`);

    const child = spawn(step.command, step.args, {
      cwd: process.cwd(),
      stdio: "inherit",
      env: process.env
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("exit", (code, signal) => {
      if (signal) {
        reject(new Error(`${step.label} terminated by signal ${signal}`));
        return;
      }

      if (code !== 0) {
        reject(new Error(`${step.label} failed with exit code ${code ?? "unknown"}`));
        return;
      }

      resolve();
    });
  });
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  printHelp();
  process.exit(0);
}

const pnpm = getPnpmCommand();
const steps = [];

if (!options.skipTypecheck) {
  steps.push({
    label: "typecheck",
    command: pnpm,
    args: ["typecheck"]
  });
}

if (!options.skipBuild) {
  steps.push({
    label: "build",
    command: pnpm,
    args: ["build"]
  });
}

steps.push({
  label: "gateway local coding-task verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "verify:coding-task"]
});

steps.push({
  label: "platform learning domain verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "exec", "node", "./dist/verify-learning-domain.js"]
});

steps.push({
  label: "foundation modules verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "verify:foundation-modules"]
});

steps.push({
  label: "Hermes gateway bridge verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "verify:gateway-hermes"]
});

steps.push({
  label: "installation and release verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "verify:installation-release"]
});

steps.push({
  label: "gateway API verification",
  command: pnpm,
  args: ["verify:gateway-api"]
});

steps.push({
  label: "diagnostic API verification",
  command: pnpm,
  args: ["verify:diagnostic-api"]
});

steps.push({
  label: "persistent state verification",
  command: pnpm,
  args: ["verify:persistent-state"]
});

steps.push({
  label: "admin page DOM verification",
  command: pnpm,
  args: ["--filter", "@engram/app-gateway", "verify:admin-page-dom"]
});

try {
  for (const step of steps) {
    // Keep the gate linear and explicit so failures stop the loop immediately.
    await runStep(step);
  }

  console.log("\n[mainline] verification completed successfully");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\n[mainline] verification failed: ${message}`);
  process.exit(1);
}
