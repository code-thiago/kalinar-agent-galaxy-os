/**
 * KALINAR v2.3.0-multiuser — BEHAVIORAL TDD GATE
 * Validates:
 * 1. WorkspaceProfileStore on isolated fs.mkdtempSync (create, switch, persist, reject invalid/root, delete, null boot)
 * 2. WorkspaceProfilePanel & LlmOnboardingModal UI interactions (pickDirectory, saveWorkspaceProfile)
 * 3. AppUpdateService semver comparison & network timeout handling
 * Strictly Zero Emojis
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getVersion: () => '2.2.1',
    getPath: () => os.tmpdir(),
  },
}));

import { WorkspaceProfileStore } from '../electron/workspace/WorkspaceProfileStore.js';
import { AppUpdateService } from '../electron/updater/AppUpdateService.js';
import { useKalinarStore } from '../src/store/useKalinarStore.js';
import { WorkspaceProfilePanel } from '../src/components/hud/WorkspaceProfilePanel.js';
import { LlmOnboardingModal } from '../src/components/hud/LlmOnboardingModal.js';

function findElementBySlot(node: any, slot: string): any {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementBySlot(child, slot);
      if (found) return found;
    }
    return null;
  }
  if (node.props?.['data-slot'] === slot) {
    return node;
  }
  if (node.props?.children) {
    return findElementBySlot(node.props.children, slot);
  }
  return null;
}

describe('Kalinar v2.3.0-multiuser — Multi-User Workspace & Updater Gate', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kalinar-multiuser-'));
    useKalinarStore.getState().resetToStandby();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as any).window;
    delete process.env.KALINAR_WORKSPACE_ROOT;
    delete process.env.KALINAR_VAULT_ROOT;
    useKalinarStore.getState().resetToStandby();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp lock
    }
  });

  it('1. WorkspaceProfileStore persists profiles, validates directories, switches, deletes, and boots cleanly with null roots', () => {
    const userDataDir = path.join(tempRoot, 'userData');
    const wsA = path.join(tempRoot, 'workspace-a');
    const wsB = path.join(tempRoot, 'workspace-b');
    const vaultA = path.join(tempRoot, 'vault-a');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.mkdirSync(vaultA, { recursive: true });

    const store1 = new WorkspaceProfileStore({ userDataDir });
    expect(store1.getActiveWorkspaceRoot()).toBeNull();
    expect(store1.getActiveVaultRoot()).toBeNull();

    // Reject non-existent and root drive paths
    const missingRes = store1.saveProfile({
      name: 'Invalid Missing',
      workspaceRoot: path.join(tempRoot, 'does-not-exist'),
    });
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).toBe('INVALID_DIRECTORY_PATH');

    const rootDrive = path.parse(tempRoot).root;
    const rootRes = store1.saveProfile({
      name: 'Invalid Root',
      workspaceRoot: rootDrive,
    });
    expect(rootRes.ok).toBe(false);
    expect(rootRes.error).toBe('INVALID_DIRECTORY_PATH');

    // Create two valid profiles
    const savedA = store1.saveProfile({
      name: 'Alpha Project',
      workspaceRoot: wsA,
      vaultRoot: vaultA,
    });
    expect(savedA.ok).toBe(true);
    expect(savedA.profile).toBeDefined();
    expect(store1.getActiveWorkspaceRoot()).toBe(path.resolve(wsA));
    expect(store1.getActiveVaultRoot()).toBe(path.resolve(vaultA));

    const savedB = store1.saveProfile({
      name: 'Beta Project',
      workspaceRoot: wsB,
      vaultRoot: null,
      setActive: true,
    });
    expect(savedB.ok).toBe(true);
    expect(store1.getActiveWorkspaceRoot()).toBe(path.resolve(wsB));
    expect(store1.getActiveVaultRoot()).toBeNull();

    // Re-instantiate store and verify persistence
    const store2 = new WorkspaceProfileStore({ userDataDir });
    const persisted = store2.getProfilesState();
    expect(persisted.profiles.length).toBe(2);
    expect(persisted.activeProfileId).toBe(savedB.profile!.id);

    // Switch back to Alpha
    const switched = store2.setActiveProfile(savedA.profile!.id);
    expect(switched.ok).toBe(true);
    expect(store2.getActiveWorkspaceRoot()).toBe(path.resolve(wsA));
    expect(store2.getActiveVaultRoot()).toBe(path.resolve(vaultA));

    // Delete Alpha and Beta -> clean null roots again
    const delA = store2.deleteProfile(savedA.profile!.id);
    expect(delA.ok).toBe(true);
    expect(delA.state.profiles.length).toBe(1);
    const delB = store2.deleteProfile(savedB.profile!.id);
    expect(delB.ok).toBe(true);
    expect(delB.state.profiles.length).toBe(0);
    expect(store2.getActiveWorkspaceRoot()).toBeNull();
    expect(store2.getActiveVaultRoot()).toBeNull();
  });

  it('2. WorkspaceProfilePanel calls window.kalinar.pickDirectory("WORKSPACE") and saveWorkspaceProfile with exact payload', async () => {
    const pickedDir = path.join(tempRoot, 'selected-project');
    fs.mkdirSync(pickedDir, { recursive: true });

    const pickDirectoryMock = vi.fn(async () => ({
      ok: true,
      canceled: false,
      selectedPath: pickedDir,
    }));

    const saveWorkspaceProfileMock = vi.fn(async (payload: any) => ({
      ok: true,
      profile: {
        id: 'prof-1',
        name: payload.name,
        workspaceRoot: payload.workspaceRoot,
        vaultRoot: payload.vaultRoot ?? null,
        updatedAt: Date.now(),
      },
      state: {
        activeProfileId: 'prof-1',
        profiles: [
          {
            id: 'prof-1',
            name: payload.name,
            workspaceRoot: payload.workspaceRoot,
            vaultRoot: payload.vaultRoot ?? null,
            updatedAt: Date.now(),
          },
        ],
      },
    }));

    (globalThis as any).window = {
      kalinar: {
        pickDirectory: pickDirectoryMock,
        saveWorkspaceProfile: saveWorkspaceProfileMock,
      },
    };

    // Set React 19 internal hook dispatcher for deterministic node-side component interaction
    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevDispatcher = internals.H;
    const stateSlots: any[] = [];
    let hookCursor = 0;

    internals.H = {
      useState: (initial: any) => {
        const idx = hookCursor++;
        if (!(idx in stateSlots)) {
          stateSlots[idx] = typeof initial === 'function' ? initial() : initial;
        }
        const setState = (val: any) => {
          stateSlots[idx] = typeof val === 'function' ? val(stateSlots[idx]) : val;
        };
        return [stateSlots[idx], setState];
      },
      useCallback: (fn: any) => fn,
      useSyncExternalStore: (_subscribe: any, getSnapshot: any) => getSnapshot(),
      useDebugValue: () => {},
    };

    try {
      const renderPanel = () => {
        hookCursor = 0;
        const PanelFn = (WorkspaceProfilePanel as any).type;
        return PanelFn({});
      };

      const tree1 = renderPanel();
      const selectBtn = findElementBySlot(tree1, 'select-workspace-btn');
      expect(selectBtn).not.toBeNull();
      selectBtn.props.onClick();
      await new Promise((r) => setTimeout(r, 0));

      expect(pickDirectoryMock).toHaveBeenCalledTimes(1);
      expect(pickDirectoryMock).toHaveBeenCalledWith('WORKSPACE');

      // Re-render after state update and click [ SAVE PROFILE ]
      const tree2 = renderPanel();
      const saveBtn = findElementBySlot(tree2, 'save-workspace-profile-btn');
      expect(saveBtn).not.toBeNull();
      saveBtn.props.onClick();
      await new Promise((r) => setTimeout(r, 0));

      expect(saveWorkspaceProfileMock).toHaveBeenCalledTimes(1);
      expect(saveWorkspaceProfileMock).toHaveBeenCalledWith({
        id: undefined,
        name: 'selected-project',
        workspaceRoot: pickedDir,
        vaultRoot: null,
        setActive: true,
      });
    } finally {
      internals.H = prevDispatcher;
    }

    // Verify static markup rendering
    vi.restoreAllMocks();
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation(
      (_subscribe: any, getSnapshot: any) => getSnapshot()
    );
    const panelHtml = renderToStaticMarkup(React.createElement(WorkspaceProfilePanel));
    expect(panelHtml).toContain('data-slot="workspace-profile-panel"');
    expect(panelHtml).toContain('[ + SELECT WORKSPACE ]');
    expect(panelHtml).toContain('[ SAVE PROFILE ]');
    expect(panelHtml).toContain('[ CHECK UPDATES ]');

    const onboardingHtml = renderToStaticMarkup(React.createElement(LlmOnboardingModal));
    expect(onboardingHtml).toContain('[ WORKSPACE &amp; SECOND BRAIN VAULT (OPTIONAL) ]');
    expect(onboardingHtml).toContain('[ SELECT PROJECT FOLDER ]');
    expect(onboardingHtml).toContain('[ SELECT MARKDOWN/OBSIDIAN VAULT ]');
  });

  it('3. AppUpdateService compares semver (AVAILABLE / UP_TO_DATE) and handles network timeout cleanly', async () => {
    // 2.2.1 vs 2.3.0 -> AVAILABLE
    const availableService = new AppUpdateService({
      isPackaged: true,
      currentVersion: '2.2.1',
      fetchImpl: vi.fn(async () => ({
        ok: true,
        json: async () => ({
          tag_name: 'v2.3.0',
          html_url: 'https://github.com/code-thiago/kalinar-agent-galaxy-os/releases/tag/v2.3.0',
        }),
      })) as any,
    });
    const availableRes = await availableService.checkForUpdates();
    expect(availableRes.status).toBe('AVAILABLE');
    expect(availableRes.latestVersion).toBe('2.3.0');
    expect(availableRes.releaseUrl).toBe(
      'https://github.com/code-thiago/kalinar-agent-galaxy-os/releases/tag/v2.3.0'
    );

    // 2.3.0 vs 2.3.0 -> UP_TO_DATE
    const upToDateService = new AppUpdateService({
      isPackaged: true,
      currentVersion: '2.3.0',
      fetchImpl: vi.fn(async () => ({
        ok: true,
        json: async () => ({
          tag_name: 'v2.3.0',
          html_url: 'https://github.com/code-thiago/kalinar-agent-galaxy-os/releases/tag/v2.3.0',
        }),
      })) as any,
    });
    const upToDateRes = await upToDateService.checkForUpdates();
    expect(upToDateRes.status).toBe('UP_TO_DATE');
    expect(upToDateRes.latestVersion).toBe('2.3.0');

    // Network timeout / failure -> ERROR (NETWORK_UNAVAILABLE)
    const timeoutService = new AppUpdateService({
      isPackaged: true,
      currentVersion: '2.3.0',
      timeoutMs: 10,
      fetchImpl: vi.fn(
        (_url: any, init: any) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('Aborted'));
            });
          })
      ) as any,
    });
    const timeoutRes = await timeoutService.checkForUpdates();
    expect(timeoutRes.status).toBe('ERROR');
    expect(timeoutRes.error).toBe('NETWORK_UNAVAILABLE');
  });
});
