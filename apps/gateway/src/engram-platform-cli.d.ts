export {};

declare module "../../../scripts/engram-platform-cli.js" {
  export type CliPaths = {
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

  export function resolveCliPaths(env?: Record<string, string | undefined>): CliPaths;
  export function renderCliConfig(paths: CliPaths, options?: {
    port?: string | number;
    memoryGraphUrl?: string;
  }): string;
  export function parseArgs(argv: string[]): {
    command: string;
    flags: Record<string, string | boolean>;
    positionals: string[];
  };
  export function parseEnvFile(content: string): Record<string, string>;
  export function detectInstallMode(paths: CliPaths): "linked" | "standalone";
  export function listReleaseRecords(paths: CliPaths): Array<{
    releaseId: string;
    releaseRoot: string;
    installedAt?: string;
    current?: boolean;
    source?: {
      type?: string;
      location?: string;
      ref?: string;
    };
    hermes?: {
      enabled?: boolean;
      gatewayUrl?: string;
      platforms?: string;
    };
  }>;
  export function collectDoctorReport(paths: CliPaths, options?: {
    fix?: boolean;
    port?: string | number;
    "memory-graph-url"?: string;
  }): Promise<{
    ok: boolean;
    installMode: "linked" | "standalone";
    currentReleaseId?: string;
    fixesApplied: string[];
    issues: string[];
    hermes: {
      installed: boolean;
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
}
