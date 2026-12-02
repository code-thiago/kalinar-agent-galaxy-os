/**
 * KALINAR WORKSPACE PROFILE STORE (v2.3.0-multiuser-a)
 * Atomic JSON persistence in Electron userData for multi-user workspace & vault profiles.
 * Zero hardcoded personal paths. Strictly zero emojis.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  WorkspaceProfile,
  WorkspaceProfilesState,
  WorkspaceProfilesStateSchema,
} from '../../src/types/kalinar.js';

export interface WorkspaceProfileStoreOptions {
  userDataDir: string;
  fileName?: string;
}

export interface SaveWorkspaceProfileInput {
  id?: string;
  name: string;
  workspaceRoot: string;
  vaultRoot?: string | null;
  setActive?: boolean;
}

export interface WorkspaceProfileMutationResult {
  ok: boolean;
  state: WorkspaceProfilesState;
  profile?: WorkspaceProfile;
  error?: string;
}

export type DirectoryValidationResult =
  | { valid: true; resolved: string }
  | { valid: false; error: 'INVALID_DIRECTORY_PATH' };

export class WorkspaceProfileStore {
  private readonly filePath: string;

  constructor(options: WorkspaceProfileStoreOptions) {
    this.filePath = path.join(
      options.userDataDir,
      options.fileName || 'workspace-profiles.json'
    );
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public validateDirectoryPath(dirPath: string): DirectoryValidationResult {
    if (typeof dirPath !== 'string' || dirPath.trim().length === 0) {
      return { valid: false, error: 'INVALID_DIRECTORY_PATH' };
    }

    let resolved: string;
    try {
      resolved = path.resolve(dirPath.trim());
    } catch {
      return { valid: false, error: 'INVALID_DIRECTORY_PATH' };
    }

    // Reject root drives such as C:\ or /
    if (path.parse(resolved).root === resolved) {
      return { valid: false, error: 'INVALID_DIRECTORY_PATH' };
    }

    try {
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return { valid: false, error: 'INVALID_DIRECTORY_PATH' };
      }
    } catch {
      return { valid: false, error: 'INVALID_DIRECTORY_PATH' };
    }

    return { valid: true, resolved };
  }

  public getProfilesState(): WorkspaceProfilesState {
    if (!fs.existsSync(this.filePath)) {
      return { activeProfileId: null, profiles: [] };
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      const validated = WorkspaceProfilesStateSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      // Corrupted file falls back cleanly to empty state
    }

    return { activeProfileId: null, profiles: [] };
  }

  private writeStateAtomic(state: WorkspaceProfilesState): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  public saveProfile(input: SaveWorkspaceProfileInput): WorkspaceProfileMutationResult {
    const currentState = this.getProfilesState();
    const trimmedName = (input?.name || '').trim();
    if (!trimmedName || trimmedName.length > 80) {
      return {
        ok: false,
        state: currentState,
        error: 'INVALID_PROFILE_NAME',
      };
    }

    const wsValidation = this.validateDirectoryPath(input.workspaceRoot);
    if (!wsValidation.valid) {
      return {
        ok: false,
        state: currentState,
        error: wsValidation.error,
      };
    }

    let resolvedVaultRoot: string | null = null;
    if (input.vaultRoot !== undefined && input.vaultRoot !== null && input.vaultRoot.trim() !== '') {
      const vaultValidation = this.validateDirectoryPath(input.vaultRoot);
      if (!vaultValidation.valid) {
        return {
          ok: false,
          state: currentState,
          error: vaultValidation.error,
        };
      }
      resolvedVaultRoot = vaultValidation.resolved;
    }

    const profileId = (input.id && input.id.trim()) || crypto.randomUUID();
    const profile: WorkspaceProfile = {
      id: profileId,
      name: trimmedName,
      workspaceRoot: wsValidation.resolved,
      vaultRoot: resolvedVaultRoot,
      updatedAt: Date.now(),
    };

    const existingIndex = currentState.profiles.findIndex((p) => p.id === profileId);
    const nextProfiles = [...currentState.profiles];
    if (existingIndex >= 0) {
      nextProfiles[existingIndex] = profile;
    } else {
      nextProfiles.push(profile);
    }

    const shouldActivate = input.setActive === true || currentState.activeProfileId === null;
    const nextState: WorkspaceProfilesState = {
      activeProfileId: shouldActivate ? profile.id : currentState.activeProfileId,
      profiles: nextProfiles,
    };

    this.writeStateAtomic(nextState);
    return {
      ok: true,
      state: nextState,
      profile,
    };
  }

  public setActiveProfile(profileId: string | null): WorkspaceProfileMutationResult {
    const currentState = this.getProfilesState();

    if (profileId === null) {
      const nextState: WorkspaceProfilesState = {
        ...currentState,
        activeProfileId: null,
      };
      this.writeStateAtomic(nextState);
      return { ok: true, state: nextState };
    }

    const target = currentState.profiles.find((p) => p.id === profileId);
    if (!target) {
      return {
        ok: false,
        state: currentState,
        error: 'PROFILE_NOT_FOUND',
      };
    }

    const nextState: WorkspaceProfilesState = {
      ...currentState,
      activeProfileId: target.id,
    };
    this.writeStateAtomic(nextState);
    return { ok: true, state: nextState, profile: target };
  }

  public deleteProfile(profileId: string): WorkspaceProfileMutationResult {
    const currentState = this.getProfilesState();
    const nextProfiles = currentState.profiles.filter((p) => p.id !== profileId);
    if (nextProfiles.length === currentState.profiles.length) {
      return {
        ok: false,
        state: currentState,
        error: 'PROFILE_NOT_FOUND',
      };
    }

    const nextActiveId =
      currentState.activeProfileId === profileId
        ? nextProfiles[0]?.id ?? null
        : currentState.activeProfileId;

    const nextState: WorkspaceProfilesState = {
      activeProfileId: nextActiveId,
      profiles: nextProfiles,
    };
    this.writeStateAtomic(nextState);
    return { ok: true, state: nextState };
  }

  private getActiveProfile(): WorkspaceProfile | null {
    const state = this.getProfilesState();
    if (!state.activeProfileId) {
      return null;
    }
    return state.profiles.find((p) => p.id === state.activeProfileId) || null;
  }

  public getActiveWorkspaceRoot(): string | null {
    const active = this.getActiveProfile();
    if (active) {
      const check = this.validateDirectoryPath(active.workspaceRoot);
      if (check.valid) {
        return check.resolved;
      }
    }

    const envRoot = process.env.KALINAR_WORKSPACE_ROOT;
    if (envRoot) {
      const check = this.validateDirectoryPath(envRoot);
      if (check.valid) {
        return check.resolved;
      }
    }

    return null;
  }

  public getActiveVaultRoot(): string | null {
    const active = this.getActiveProfile();
    if (active && active.vaultRoot) {
      const check = this.validateDirectoryPath(active.vaultRoot);
      if (check.valid) {
        return check.resolved;
      }
    }

    const envVault = process.env.KALINAR_VAULT_ROOT;
    if (envVault) {
      const check = this.validateDirectoryPath(envVault);
      if (check.valid) {
        return check.resolved;
      }
    }

    return null;
  }
}
