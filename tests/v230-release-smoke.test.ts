/**
 * KALINAR v2.3.0-rc1 E2E RELEASE SMOKE SUITE
 * Verifies:
 * 1. Clean STANDBY_READY boot with 0 active agents and 0 fake telemetry increments over 5000ms
 * 2. WorkspaceProfileStore create/switch + dynamic VaultIpcRouter read + path traversal block
 * 3. Live daemon:server_push_alert ingestion into useKalinarStore.synapticFeedAlerts (max 2 wikilinks, zero emojis, cap 50)
 * 4. AppUpdateService semver comparison + timeout fallback
 * Strictly Zero Emojis
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '2.3.0',
  },
}));

import { useKalinarStore } from '../src/store/useKalinarStore.js';
import {
  DaemonServerPushAlertSchema,
  type DaemonServerPushAlert,
} from '../src/types/kalinar.js';
import { KalinarEventBus } from '../src/core/KalinarEventBus.js';
import { DaemonClient } from '../electron/daemon/DaemonClient.js';
import { KalinarSqliteStore } from '../electron/db/sqliteStore.js';
import { handleQuerySecondBrainVault } from '../electron/daemon/VaultIpcRouter.js';
import { WorkspaceProfileStore } from '../electron/workspace/WorkspaceProfileStore.js';
import { AppUpdateService, isNewerSemver } from '../electron/updater/AppUpdateService.js';

const EMOJI_REGEX =
  /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe('v2.3.0-rc1 E2E Release Smoke Suite', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kalinar-v230-smoke-'));
    useKalinarStore.setState({
      agents: [],
      telemetry: [],
      synapticFeedAlerts: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp file cleanup race
    }
  });

  it('1. boots in clean STANDBY_READY with 0 active agents and 0 fake telemetry increments over 5000ms', () => {
    vi.useFakeTimers();

    const initial = useKalinarStore.getState();
    expect(initial.systemState).toBe('STANDBY_READY');
    expect(initial.singularity.activeDirective).toBe('STANDBY_READY');
    expect(initial.agents).toHaveLength(0);
    expect(initial.telemetry).toHaveLength(0);

    const initialTokens = initial.totalTokensUsed;
    const initialOps = initial.totalOpsPerSec;

    vi.advanceTimersByTime(5000);

    const after5s = useKalinarStore.getState();
    expect(after5s.systemState).toBe('STANDBY_READY');
    expect(after5s.agents).toHaveLength(0);
    expect(after5s.telemetry).toHaveLength(0);
    expect(after5s.totalTokensUsed).toBe(initialTokens);
    expect(after5s.totalOpsPerSec).toBe(initialOps);
  });

  it('2. supports WorkspaceProfileStore create/switch + dynamic VaultIpcRouter read and blocks path traversal', () => {
    const userDataDir = path.join(tempRoot, 'userData');
    const wsAlpha = path.join(tempRoot, 'ws-alpha');
    const vaultAlpha = path.join(tempRoot, 'vault-alpha');
    const wsBeta = path.join(tempRoot, 'ws-beta');
    const vaultBeta = path.join(tempRoot, 'vault-beta');

    for (const dir of [userDataDir, wsAlpha, vaultAlpha, wsBeta, vaultBeta]) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const profileStore = new WorkspaceProfileStore({ userDataDir });
    const createA = profileStore.saveProfile({
      id: 'profile-alpha',
      name: 'Alpha Workspace',
      workspaceRoot: wsAlpha,
      vaultRoot: vaultAlpha,
      setActive: true,
    });
    expect(createA.ok).toBe(true);
    expect(profileStore.getActiveWorkspaceRoot()).toBe(path.resolve(wsAlpha));
    expect(profileStore.getActiveVaultRoot()).toBe(path.resolve(vaultAlpha));

    const createB = profileStore.saveProfile({
      id: 'profile-beta',
      name: 'Beta Workspace',
      workspaceRoot: wsBeta,
      vaultRoot: vaultBeta,
      setActive: false,
    });
    expect(createB.ok).toBe(true);

    const switched = profileStore.setActiveProfile('profile-beta');
    expect(switched.ok).toBe(true);
    expect(profileStore.getActiveWorkspaceRoot()).toBe(path.resolve(wsBeta));
    expect(profileStore.getActiveVaultRoot()).toBe(path.resolve(vaultBeta));

    const dbPath = path.join(tempRoot, 'smoke-vault.db');
    const writerStore = new KalinarSqliteStore(dbPath);
    writerStore.insertSecondBrainNote({
      id: 'smoke-note-1',
      title: 'Beta Release Note',
      file_path: '01_PROJETOS/beta-release.md',
      wikilink: '[[Beta-Release]]',
      domain: '01_PROJETOS',
      tags: JSON.stringify(['#release']),
      frontmatter_json: JSON.stringify({ title: 'Beta Release Note' }),
      wikilinks_json: JSON.stringify(['[[00_INDEX]]']),
      excerpt: 'Dynamic VaultIpcRouter verification note.',
      content: '# Beta Release Note',
    });
    writerStore.close();

    const readOnlyStore = new KalinarSqliteStore({ dbPath, readOnly: true });
    try {
      const dynamicRes = handleQuerySecondBrainVault(
        { targetPath: '01_PROJETOS/beta-release.md' },
        {
          sqliteStore: readOnlyStore,
          resolveVaultRoot: () => profileStore.getActiveVaultRoot(),
        }
      );
      expect(dynamicRes.success).toBe(true);
      expect(dynamicRes.notes).toHaveLength(1);
      expect(dynamicRes.notes[0].title).toBe('Beta Release Note');

      const traversalRes = handleQuerySecondBrainVault(
        { targetPath: '../../Windows/win.ini' },
        {
          sqliteStore: readOnlyStore,
          resolveVaultRoot: () => profileStore.getActiveVaultRoot(),
        }
      );
      expect(traversalRes.success).toBe(false);
      expect(traversalRes.error).toContain('[SECURITY_VIOLATION]');
    } finally {
      readOnlyStore.close();
    }
  });

  it('3. ingests live daemon:server_push_alert into useKalinarStore.synapticFeedAlerts (max 2 wikilinks, zero emojis, cap 50)', async () => {
    const pipePath = `\\\\.\\pipe\\kalinar-v230-smoke-${process.pid}-${Date.now()}`;
    const pipeClients = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      pipeClients.add(socket);
      socket.on('close', () => pipeClients.delete(socket));
      socket.on('error', () => pipeClients.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(pipePath, resolve));

    const bus = new KalinarEventBus();
    const daemonClient = new DaemonClient({
      pipePath,
      wsUrl: 'ws://127.0.0.1:1',
      autoReconnect: false,
      eventBus: bus,
    });

    const unsubDaemon = daemonClient.onDaemonPushAlert((alert) => {
      useKalinarStore.getState().pushDaemonAlert(alert);
    });

    try {
      await daemonClient.connect();
      expect(daemonClient.isConnected()).toBe(true);

      await new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const waitConn = () => {
          if (pipeClients.size >= 1) {
            resolve();
            return;
          }
          if (Date.now() - start > 2000) {
            reject(new Error('Timed out waiting for server pipe connection'));
            return;
          }
          setTimeout(waitConn, 10);
        };
        waitConn();
      });

      // Push 55 valid alerts over Named Pipe -> ring buffer must cap at 50
      for (let i = 1; i <= 55; i++) {
        const alert: DaemonServerPushAlert = DaemonServerPushAlertSchema.parse({
          id: `smoke-alert-${i}`,
          timestamp: Date.now() + i,
          severity: 'INFO',
          category: 'TASK_COMPLETED',
          badge: '[TASK_OK]',
          title: `Smoke alert ${i}`,
          pointerPath: `src/step-${i}.ts`,
          wikilinks: ['[[00_INDEX]]', '[[ADR-001]]'],
          agentId: '@agent-orchestrator',
        });
        const wire = JSON.stringify({
          type: 'SERVER_PUSH',
          event: 'daemon:server_push_alert',
          timestamp: Date.now(),
          payload: alert,
        });
        for (const s of pipeClients) {
          s.write(wire + '\n');
        }
      }

      await new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          const feed = useKalinarStore.getState().synapticFeedAlerts;
          if (feed.length === 50 && feed[0]?.id === 'smoke-alert-55') {
            resolve();
            return;
          }
          if (Date.now() - start > 3000) {
            reject(new Error(`Timed out waiting for 50 synapticFeedAlerts (got ${feed.length})`));
            return;
          }
          setTimeout(check, 15);
        };
        check();
      });

      const alerts = useKalinarStore.getState().synapticFeedAlerts;
      expect(alerts).toHaveLength(50);
      expect(alerts[0].id).toBe('smoke-alert-55');
      for (const alert of alerts) {
        expect(alert.wikilinks.length).toBeLessThanOrEqual(2);
        expect(EMOJI_REGEX.test(alert.title)).toBe(false);
        expect(EMOJI_REGEX.test(alert.badge)).toBe(false);
      }
    } finally {
      unsubDaemon();
      daemonClient.disconnect();
      for (const s of pipeClients) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('4. verifies AppUpdateService semver comparison and timeout fallback', async () => {
    expect(isNewerSemver('v2.4.0', '2.3.0')).toBe(true);
    expect(isNewerSemver('2.3.1', '2.3.0')).toBe(true);
    expect(isNewerSemver('2.3.0', '2.3.0')).toBe(false);
    expect(isNewerSemver('2.2.9', '2.3.0')).toBe(false);

    const devService = new AppUpdateService({
      isPackaged: false,
      currentVersion: '2.3.0',
    });
    expect(await devService.checkForUpdates()).toEqual({
      currentVersion: '2.3.0',
      status: 'UNAVAILABLE_DEV',
    });

    const availableService = new AppUpdateService({
      isPackaged: true,
      currentVersion: '2.3.0',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v2.4.0',
            html_url: 'https://github.com/code-thiago/kalinar-agent-galaxy-os/releases/tag/v2.4.0',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    const availRes = await availableService.checkForUpdates();
    expect(availRes.status).toBe('AVAILABLE');
    expect(availRes.latestVersion).toBe('2.4.0');

    // Timeout abort fallback -> ERROR / NETWORK_UNAVAILABLE
    const timeoutService = new AppUpdateService({
      isPackaged: true,
      currentVersion: '2.3.0',
      timeoutMs: 25,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        }),
    });
    const timeoutRes = await timeoutService.checkForUpdates();
    expect(timeoutRes).toEqual({
      currentVersion: '2.3.0',
      status: 'ERROR',
      error: 'NETWORK_UNAVAILABLE',
    });
  });
});
