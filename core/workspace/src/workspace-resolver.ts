import type { JsonObject } from "@engram/shared-types";

export type WorkspaceDescriptor = {
  workspaceId?: string;
  rootDir?: string;
  cwd?: string;
  readRoots: string[];
  writeRoots: string[];
  sandboxProfile?: string;
  metadata?: JsonObject;
};

export type WorkspaceResolutionInput = {
  workspaceId?: string;
  rootDir?: string;
  cwd?: string;
  readRoots?: string[];
  writeRoots?: string[];
  sandboxProfile?: string;
};

export interface WorkspaceResolver {
  resolve(input: WorkspaceResolutionInput): Promise<WorkspaceDescriptor>;
  isPathWritable(workspace: WorkspaceDescriptor, path: string): boolean;
}

export function createWorkspaceDescriptor(input: WorkspaceResolutionInput): WorkspaceDescriptor {
  const rootDir = input.rootDir ?? input.cwd;
  const cwd = input.cwd ?? rootDir;
  const readRoots = input.readRoots ?? (rootDir ? [rootDir] : []);
  const writeRoots = input.writeRoots ?? (rootDir ? [rootDir] : []);

  const descriptor: WorkspaceDescriptor = {
    readRoots,
    writeRoots
  };

  if (input.workspaceId) {
    descriptor.workspaceId = input.workspaceId;
  }

  if (rootDir) {
    descriptor.rootDir = rootDir;
  }

  if (cwd) {
    descriptor.cwd = cwd;
  }

  if (input.sandboxProfile) {
    descriptor.sandboxProfile = input.sandboxProfile;
  }

  return descriptor;
}
