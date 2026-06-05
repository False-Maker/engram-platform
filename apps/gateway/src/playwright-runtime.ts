import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { access, mkdir } from "node:fs/promises";
import { execFile as execFileCallback } from "node:child_process";

const execFile = promisify(execFileCallback);

type BrowserCandidate = {
  executablePath: string;
  browsersRoot: string;
};

type RuntimeEnvSnapshot = {
  playwrightBrowsersPath?: string;
  ldLibraryPath?: string;
};

export type PreparedPlaywrightRuntime = {
  executablePath: string;
  browsersRoot: string;
  systemLibsPath: string;
  restore(): void;
};

type RuntimePackageSpec = {
  packageName: string;
  url: string;
};

const bundledBrowsersRoot = fileURLToPath(new URL("../../../.playwright-browsers", import.meta.url));
const bundledSystemLibsPath = fileURLToPath(
  new URL("../../../.playwright-browsers/system-libs/extracted/usr/lib/x86_64-linux-gnu", import.meta.url)
);
const workspaceRuntimeRoot = fileURLToPath(new URL("../../../../.engram-playwright-runtime", import.meta.url));
const cachedDebsPath = `${workspaceRuntimeRoot}/debs`;
const extractedSystemLibsRoot = `${workspaceRuntimeRoot}/extracted`;
const cachedSystemLibsPath = `${extractedSystemLibsRoot}/usr/lib/x86_64-linux-gnu`;
const cacheBrowsersRoot = `${process.env.HOME ?? ""}/.cache/ms-playwright`;

const browserExecutablePatterns = [
  "chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium-*/chrome-linux64/chrome"
] as const;

const requiredRuntimePackages: RuntimePackageSpec[] = [
  {
    packageName: "libnspr4",
    url: "http://archive.ubuntu.com/ubuntu/pool/main/n/nspr/libnspr4_4.35-1.1build1_amd64.deb"
  },
  {
    packageName: "libnss3",
    url: "http://archive.ubuntu.com/ubuntu/pool/main/n/nss/libnss3_3.98-1ubuntu0.1_amd64.deb"
  },
  {
    packageName: "libasound2t64",
    url: "http://archive.ubuntu.com/ubuntu/pool/main/a/alsa-lib/libasound2t64_1.2.11-1ubuntu0.2_amd64.deb"
  }
];

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function findBrowserExecutable(root: string): Promise<string | undefined> {
  for (const pattern of browserExecutablePatterns) {
    const command = `find ${shellQuote(root)} -path ${shellQuote(`${root}/${pattern}`)} -type f | sort | tail -n 1`;
    try {
      const { stdout } = await execFile("bash", ["-lc", command]);
      const candidate = stdout.trim();
      if (candidate.length > 0) {
        return candidate;
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

async function resolveBrowserCandidate(): Promise<BrowserCandidate> {
  const roots = [cacheBrowsersRoot, bundledBrowsersRoot];
  for (const root of roots) {
    if (!(await pathExists(root))) {
      continue;
    }
    const executablePath = await findBrowserExecutable(root);
    if (executablePath) {
      return {
        executablePath,
        browsersRoot: root
      };
    }
  }
  throw new Error(
    "Playwright Chromium executable not found in ~/.cache/ms-playwright or .playwright-browsers. Run `pnpm exec playwright install chromium`."
  );
}

async function runLdd(executablePath: string, systemLibsPath: string): Promise<string> {
  const env = {
    ...process.env,
    LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH ? `${systemLibsPath}:${process.env.LD_LIBRARY_PATH}` : systemLibsPath
  };
  const { stdout } = await execFile("ldd", [executablePath], {
    env
  });
  return stdout;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function deriveDebFileName(url: string): string {
  const normalized = url.split("/").at(-1);
  if (!normalized) {
    throw new Error(`Unable to derive deb filename from ${url}`);
  }
  return normalized;
}

function extractMissingLibraries(lddOutput: string): string[] {
  return Array.from(
    new Set(
      lddOutput.split("\n").flatMap((line) => {
        if (!line.includes("=> not found")) {
          return [];
        }
        const [libraryName] = line.trim().split(/\s+/);
        return libraryName ? [libraryName] : [];
      })
    )
  );
}

async function resolveSystemLibsPath(): Promise<string> {
  if (await pathExists(cachedSystemLibsPath)) {
    return cachedSystemLibsPath;
  }
  if (await pathExists(bundledSystemLibsPath)) {
    return bundledSystemLibsPath;
  }
  return cachedSystemLibsPath;
}

async function ensureRuntimePackage(spec: RuntimePackageSpec): Promise<void> {
  await mkdir(cachedDebsPath, {
    recursive: true
  });
  await mkdir(extractedSystemLibsRoot, {
    recursive: true
  });

  const debPath = `${cachedDebsPath}/${deriveDebFileName(spec.url)}`;
  if (!(await pathExists(debPath))) {
    await execFile("curl", ["-fL", spec.url, "-o", debPath]);
  }

  await execFile("dpkg-deb", ["-x", debPath, extractedSystemLibsRoot]);
}

async function ensureMissingLibraries(executablePath: string): Promise<void> {
  const initialSystemLibsPath = await resolveSystemLibsPath();
  const lddOutput = await runLdd(executablePath, initialSystemLibsPath);
  const missingLibraries = extractMissingLibraries(lddOutput);

  if (missingLibraries.length === 0) {
    return;
  }

  const packageByMissingLibrary = new Map<string, RuntimePackageSpec>();
  packageByMissingLibrary.set("libnspr4.so", requiredRuntimePackages[0]!);
  packageByMissingLibrary.set("libnss3.so", requiredRuntimePackages[1]!);
  packageByMissingLibrary.set("libasound.so.2", requiredRuntimePackages[2]!);

  for (const libraryName of missingLibraries) {
    const spec = packageByMissingLibrary.get(libraryName);
    if (!spec) {
      throw new Error(`Missing unsupported Chromium runtime library: ${libraryName}`);
    }
    await ensureRuntimePackage(spec);
  }

  const verificationOutput = await runLdd(executablePath, cachedSystemLibsPath);
  const unresolvedLibraries = extractMissingLibraries(verificationOutput);
  if (unresolvedLibraries.length > 0) {
    throw new Error(`Chromium runtime still missing libraries: ${unresolvedLibraries.join(", ")}`);
  }
}

function captureRuntimeEnv(): RuntimeEnvSnapshot {
  const snapshot: RuntimeEnvSnapshot = {};
  if (process.env.PLAYWRIGHT_BROWSERS_PATH !== undefined) {
    snapshot.playwrightBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  }
  if (process.env.LD_LIBRARY_PATH !== undefined) {
    snapshot.ldLibraryPath = process.env.LD_LIBRARY_PATH;
  }
  return snapshot;
}

function restoreRuntimeEnv(snapshot: RuntimeEnvSnapshot): void {
  if (snapshot.playwrightBrowsersPath === undefined) {
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  } else {
    process.env.PLAYWRIGHT_BROWSERS_PATH = snapshot.playwrightBrowsersPath;
  }

  if (snapshot.ldLibraryPath === undefined) {
    delete process.env.LD_LIBRARY_PATH;
  } else {
    process.env.LD_LIBRARY_PATH = snapshot.ldLibraryPath;
  }
}

export async function preparePlaywrightRuntime(): Promise<PreparedPlaywrightRuntime> {
  const envSnapshot = captureRuntimeEnv();
  const browserCandidate = await resolveBrowserCandidate();
  await ensureMissingLibraries(browserCandidate.executablePath);
  const systemLibsPath = await resolveSystemLibsPath();

  process.env.PLAYWRIGHT_BROWSERS_PATH = browserCandidate.browsersRoot;
  process.env.LD_LIBRARY_PATH = envSnapshot.ldLibraryPath
    ? `${systemLibsPath}:${envSnapshot.ldLibraryPath}`
    : systemLibsPath;

  return {
    executablePath: browserCandidate.executablePath,
    browsersRoot: browserCandidate.browsersRoot,
    systemLibsPath,
    restore() {
      restoreRuntimeEnv(envSnapshot);
    }
  };
}

export function getRuntimePackageSpecs(): RuntimePackageSpec[] {
  return requiredRuntimePackages;
}
