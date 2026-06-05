import path from "node:path";

import {
  createWorkspaceDescriptor,
  type WorkspaceDescriptor,
  type WorkspaceResolutionInput,
  type WorkspaceResolver
} from "./workspace-resolver.js";

function normalizePath(candidate: string, base?: string): string {
  if (path.isAbsolute(candidate)) {
    return path.resolve(candidate);
  }

  return base ? path.resolve(base, candidate) : path.resolve(candidate);
}

function uniquePaths(paths: string[]): string[] {
  return [...new Set(paths.map((value) => path.resolve(value)))];
}

function isWithinRoot(candidate: string, root: string): boolean {
  const normalizedCandidate = path.resolve(candidate);
  const normalizedRoot = path.resolve(root);
  return normalizedCandidate === normalizedRoot
    || normalizedCandidate.startsWith(`${normalizedRoot}${path.sep}`);
}

export type FilesystemWorkspaceResolverConfig = {
  defaultRootDir?: string;
};

function getProcessCwd(): string {
  return (globalThis as { process?: { cwd?: () => string } }).process?.cwd?.() ?? ".";
}

export class FilesystemWorkspaceResolver implements WorkspaceResolver {
  private readonly defaultRootDir: string;

  constructor(config: FilesystemWorkspaceResolverConfig = {}) {
    this.defaultRootDir = normalizePath(config.defaultRootDir ?? getProcessCwd());
  }

  async resolve(input: WorkspaceResolutionInput): Promise<WorkspaceDescriptor> {
    const resolvedRoot = normalizePath(
      input.rootDir ?? input.cwd ?? this.defaultRootDir,
      this.defaultRootDir
    );
    const resolvedCwd = normalizePath(input.cwd ?? resolvedRoot, resolvedRoot);

    const readRoots = uniquePaths(
      (input.readRoots ?? [resolvedRoot]).map((entry) => normalizePath(entry, resolvedRoot))
    );
    const writeRoots = uniquePaths(
      (input.writeRoots ?? [resolvedRoot]).map((entry) => normalizePath(entry, resolvedRoot))
    );

    const descriptor = createWorkspaceDescriptor({
      ...input,
      rootDir: resolvedRoot,
      cwd: isWithinRoot(resolvedCwd, resolvedRoot) ? resolvedCwd : resolvedRoot,
      readRoots,
      writeRoots
    });

    if (!descriptor.workspaceId) {
      descriptor.workspaceId = `workspace:${resolvedRoot}`;
    }

    return descriptor;
  }

  isPathWritable(workspace: WorkspaceDescriptor, candidate: string): boolean {
    return workspace.writeRoots.some((root) => isWithinRoot(candidate, root));
  }
}

export function createFilesystemWorkspaceResolver(
  config?: FilesystemWorkspaceResolverConfig
): WorkspaceResolver {
  return new FilesystemWorkspaceResolver(config);
}
