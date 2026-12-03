/**
 * UNIFICATION MILESTONE 3 TDD SUITE (v1.7.0-beta)
 * Verifies:
 * 1. GoRules ZEN Engine os-execution-firewall.jdm.json deterministic leaseScope classification
 * 2. Survival of EPHEMERAL_UI_BOUND across < 5000ms HMR reconnect (unit fake timers + live Named Pipe & OS PID)
 * 3. Clean process tree termination after > 5000ms disconnect (Windows taskkill /F /T & POSIX -pid SIGTERM/SIGKILL)
 * 4. Uninterrupted survival of DETACHED_DAEMON_SERVICE across UI disconnect & grace expiry
 * 5. Electron main / DaemonClient wiring & strict zero-emoji governance
 * Strictly Zero Emojis
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { ZenEngine } from '@gorules/zen-engine';
import {
  CANONICAL_JDM_RULES,
  PROCESS_LEASE_GRACE_WINDOW_MS,
  ProcessLeaseScopeSchema,
  resolveJdmRulePath,
  type ProcessLeaseScope,
} from '@kalinar/contracts';
import { ZenFirewall } from '../src/core/ZenFirewall.js';
import { DaemonClient } from '../electron/daemon/DaemonClient.js';
import { ProcessController } from '../electron/daemon/ProcessController.js';

interface PtyLeaseEntry {
  pid: number;
  leaseScope: ProcessLeaseScope;
  uiClientId: string | null;
  graceDeadlineMs: number | null;
  command?: string;
  origin?: string;
  registeredAt: number;
  status: 'ACTIVE' | 'GRACE_PERIOD' | 'TERMINATED';
}

interface ProcessTreeTerminationResult {
  pid: number;
  terminated: boolean;
  method: string;
  reason: string;
}

class EmbeddedProcessLeaseManager {
  private leases: Map<number, PtyLeaseEntry> = new Map();
  private graceTimers: Map<number, NodeJS.Timeout> = new Map();
  private graceWindowMs: number;
  private terminateProcessTree: (pid: number) => Promise<ProcessTreeTerminationResult> | ProcessTreeTerminationResult;

  constructor(opts?: {
    graceWindowMs?: number;
    terminateProcessTree?: (pid: number) => Promise<ProcessTreeTerminationResult> | ProcessTreeTerminationResult;
  }) {
    this.graceWindowMs = opts?.graceWindowMs ?? PROCESS_LEASE_GRACE_WINDOW_MS;
    this.terminateProcessTree =
      opts?.terminateProcessTree ??
      (async (pid: number) => {
        const res = await ProcessController.getInstance().killProcessTree(pid);
        return {
          pid: res.pid,
          terminated: res.success,
          method: process.platform === 'win32' ? 'taskkill_tree' : 'posix_pgid_sigterm_sigkill',
          reason: res.message,
        };
      });
  }

  public getGraceWindowMs(): number {
    return this.graceWindowMs;
  }

  public registerLease(params: {
    pid: number;
    leaseScope: ProcessLeaseScope;
    uiClientId?: string | null;
    command?: string;
    origin?: string;
  }): PtyLeaseEntry {
    ProcessController.getInstance().registerManagedPid(params.pid);
    const entry: PtyLeaseEntry = {
      pid: params.pid,
      leaseScope: params.leaseScope,
      uiClientId: params.uiClientId ?? null,
      graceDeadlineMs: null,
      command: params.command,
      origin: params.origin,
      registeredAt: Date.now(),
      status: 'ACTIVE',
    };
    this.leases.set(params.pid, entry);
    return entry;
  }

  public releaseLease(pid: number): boolean {
    const t = this.graceTimers.get(pid);
    if (t) {
      clearTimeout(t);
      this.graceTimers.delete(pid);
    }
    ProcessController.getInstance().unregisterManagedPid(pid);
    return this.leases.delete(pid);
  }

  public getLease(pid: number): PtyLeaseEntry | undefined {
    return this.leases.get(pid);
  }

  public handleUiClientDisconnect(uiClientId?: string): PtyLeaseEntry[] {
    const affected: PtyLeaseEntry[] = [];
    const now = Date.now();
    for (const entry of this.leases.values()) {
      if (entry.leaseScope !== 'EPHEMERAL_UI_BOUND' || entry.status === 'TERMINATED') continue;
      if (uiClientId && entry.uiClientId && entry.uiClientId !== uiClientId) continue;
      entry.status = 'GRACE_PERIOD';
      entry.graceDeadlineMs = now + this.graceWindowMs;
      affected.push(entry);
      const existing = this.graceTimers.get(entry.pid);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(async () => {
        this.graceTimers.delete(entry.pid);
        if (entry.status === 'GRACE_PERIOD') {
          await this.terminateProcessTree(entry.pid);
          entry.status = 'TERMINATED';
        }
      }, this.graceWindowMs);
      this.graceTimers.set(entry.pid, timer);
    }
    return affected;
  }

  public handleUiClientReconnect(uiClientId?: string): number[] {
    const rescued: number[] = [];
    for (const entry of this.leases.values()) {
      if (entry.status !== 'GRACE_PERIOD') continue;
      if (uiClientId && entry.uiClientId && entry.uiClientId !== uiClientId) continue;
      const timer = this.graceTimers.get(entry.pid);
      if (timer) {
        clearTimeout(timer);
        this.graceTimers.delete(entry.pid);
      }
      entry.status = 'ACTIVE';
      entry.graceDeadlineMs = null;
      rescued.push(entry.pid);
    }
    return rescued;
  }

  public dispose(): void {
    for (const timer of this.graceTimers.values()) {
      clearTimeout(timer);
    }
    this.graceTimers.clear();
  }
}

class EmbeddedLeasePipeServer {
  private pipePath: string;
  private leaseManager: EmbeddedProcessLeaseManager;
  private server: net.Server | null = null;
  private socketClientIds: Map<net.Socket, string> = new Map();

  constructor(opts: { pipePath: string; leaseManager: EmbeddedProcessLeaseManager }) {
    this.pipePath = opts.pipePath;
    this.leaseManager = opts.leaseManager;
  }

  public async start(): Promise<void> {
    this.server = net.createServer((socket) => {
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf-8');
        let nl = buf.indexOf('\n');
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) {
            try {
              const env = JSON.parse(line) as {
                id?: string;
                event?: string;
                payload?: Record<string, unknown>;
              };
              const p = env.payload ?? {};
              if (env.event === 'daemon:ui_client_hello' && typeof p.uiClientId === 'string') {
                this.socketClientIds.set(socket, p.uiClientId);
                this.leaseManager.handleUiClientReconnect(p.uiClientId);
              } else if (env.event === 'daemon:pty_lease_register') {
                const uiClientId = typeof p.uiClientId === 'string' ? p.uiClientId : null;
                if (uiClientId) this.socketClientIds.set(socket, uiClientId);
                this.leaseManager.registerLease({
                  pid: Number(p.pid),
                  leaseScope: ProcessLeaseScopeSchema.parse(p.leaseScope),
                  uiClientId,
                  command: typeof p.command === 'string' ? p.command : undefined,
                  origin: typeof p.origin === 'string' ? p.origin : undefined,
                });
              } else if (env.event === 'daemon:pty_lease_release') {
                this.leaseManager.releaseLease(Number(p.pid));
              } else if (env.event === 'daemon:ui_client_disconnect') {
                const cid =
                  typeof p.uiClientId === 'string' ? p.uiClientId : this.socketClientIds.get(socket);
                this.leaseManager.handleUiClientDisconnect(cid);
              }
              socket.write(
                JSON.stringify({ type: 'RESPONSE', id: env.id, ok: true, validationLatencyMs: 0.05 }) + '\n'
              );
            } catch (err) {
              socket.write(
                JSON.stringify({ type: 'RESPONSE', ok: false, error: String(err), validationLatencyMs: 0 }) + '\n'
              );
            }
          }
          nl = buf.indexOf('\n');
        }
      });
      socket.on('close', () => {
        const cid = this.socketClientIds.get(socket);
        this.socketClientIds.delete(socket);
        if (cid) {
          this.leaseManager.handleUiClientDisconnect(cid);
        }
      });
      socket.on('error', () => {
        this.socketClientIds.delete(socket);
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(this.pipePath, resolve));
  }

  public async stop(): Promise<void> {
    for (const s of this.socketClientIds.keys()) s.destroy();
    this.socketClientIds.clear();
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
    this.leaseManager.dispose();
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

function forceCleanupPid(pid: number): void {
  if (!isPidAlive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Ignore
      }
    }
  }
}

function waitForCondition(predicate: () => boolean, timeoutMs = 6000, stepMs = 20): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for condition`));
        return;
      }
      setTimeout(tick, stepMs);
    };
    tick();
  });
}

describe('Unification M3: Deterministic node-pty Process Lease Scopes', () => {
  const spawnedPids = new Set<number>();
  const clientsToDisconnect: DaemonClient[] = [];
  let tempDir: string;
  let pipePath: string;
  let ipcServer: EmbeddedLeasePipeServer | null = null;

  function spawnIdleWorker(): number {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
      windowsHide: true,
      stdio: 'ignore',
      detached: process.platform !== 'win32',
    });
    if (!child.pid) {
      throw new Error('Failed to spawn test child process');
    }
    spawnedPids.add(child.pid);
    return child.pid;
  }

  async function spawnParentWithChildWorker(): Promise<{ parentPid: number; childPid: number }> {
    const script = [
      "const { spawn } = require('node:child_process');",
      "const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { windowsHide: true, stdio: 'ignore' });",
      "console.log('CHILD_PID=' + gc.pid);",
      'setInterval(() => {}, 1000);',
    ].join(' ');

    const parent = spawn(process.execPath, ['-e', script], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });

    if (!parent.pid) {
      throw new Error('Failed to spawn parent worker process');
    }
    spawnedPids.add(parent.pid);

    const childPid = await new Promise<number>((resolve, reject) => {
      let stdout = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timed out reading child PID. stdout=${stdout}`));
      }, 4000);

      parent.stdout?.on('data', (chunk) => {
        stdout += chunk.toString('utf-8');
        const match = stdout.match(/CHILD_PID=(\d+)/);
        if (match) {
          clearTimeout(timer);
          resolve(Number.parseInt(match[1], 10));
        }
      });

      parent.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    spawnedPids.add(childPid);
    return { parentPid: parent.pid, childPid };
  }

  beforeEach(() => {
    const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kalinar-m3-'));
    pipePath = `\\\\.\\pipe\\kalinar-daemon-m3-${uid}`;
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const c of clientsToDisconnect) {
      c.disconnect();
    }
    clientsToDisconnect.length = 0;

    if (ipcServer) {
      await ipcServer.stop();
      ipcServer = null;
    }

    for (const pid of spawnedPids) {
      forceCleanupPid(pid);
    }
    spawnedPids.clear();

    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  });

  it('1. GoRules ZEN Engine os-execution-firewall.jdm.json classifies DETACHED_DAEMON_SERVICE vs EPHEMERAL_UI_BOUND deterministically in < 0.45ms', async () => {
    const jdmPath = resolveJdmRulePath(CANONICAL_JDM_RULES.OS_EXECUTION_FIREWALL);
    const engine = new ZenEngine();
    const decision = engine.createDecision(await fs.promises.readFile(jdmPath));

    const detachedCases: Array<{ command: string; isSandbox: boolean; origin: string }> = [
      { command: 'npm run build', isSandbox: false, origin: 'UI_CLI' },
      { command: 'npm run desktop:build', isSandbox: true, origin: 'ELECTRON_UI' },
      { command: 'vite build', isSandbox: false, origin: '' },
      { command: 'npx hyperframes render src/index.html', isSandbox: false, origin: 'ELECTRON_UI' },
      { command: 'npx hyperframes preview --background', isSandbox: false, origin: 'UI_CLI' },
      { command: 'git status', isSandbox: false, origin: 'TELEGRAM' },
      { command: 'pytest -q', isSandbox: false, origin: 'TELEGRAM_TASK' },
      { command: 'node dist/daemon.js', isSandbox: false, origin: '' },
      { command: 'echo worker', isSandbox: false, origin: 'DAEMON_WORKER' },
    ];

    for (const tc of detachedCases) {
      const res = await decision.evaluate(tc);
      const out = res.result as Record<string, unknown>;
      expect(out.allowed, `Expected allowed=true for ${JSON.stringify(tc)}`).toBe(true);
      expect(
        ProcessLeaseScopeSchema.parse(out.leaseScope),
        `Expected DETACHED_DAEMON_SERVICE for ${JSON.stringify(tc)}`
      ).toBe('DETACHED_DAEMON_SERVICE');
    }

    const ephemeralCases: Array<{ command: string; isSandbox: boolean; origin: string }> = [
      { command: 'powershell.exe -NoProfile', isSandbox: true, origin: 'ANTIGRAVITY_CLI_TAB' },
      { command: 'git status', isSandbox: true, origin: 'ANTIGRAVITY_CLI_TAB' },
      { command: 'tsc --noEmit', isSandbox: true, origin: 'UI_CLI' },
      { command: 'dir', isSandbox: true, origin: 'INTERACTIVE_SHELL' },
      { command: 'git diff --stat', isSandbox: true, origin: '' },
    ];

    for (const tc of ephemeralCases) {
      const res = await decision.evaluate(tc);
      const out = res.result as Record<string, unknown>;
      expect(out.allowed, `Expected allowed=true for ${JSON.stringify(tc)}`).toBe(true);
      expect(
        ProcessLeaseScopeSchema.parse(out.leaseScope),
        `Expected EPHEMERAL_UI_BOUND for ${JSON.stringify(tc)}`
      ).toBe('EPHEMERAL_UI_BOUND');
    }

    // Destructive commands remain blocked even under TELEGRAM or DAEMON_WORKER origin
    for (const cmd of [
      'rm -rf /',
      'format c:',
      'DROP DATABASE kalinar',
      'kill -9 1',
      'taskkill /f /pid 4',
    ]) {
      const res = await decision.evaluate({ command: cmd, isSandbox: false, origin: 'TELEGRAM' });
      const out = res.result as Record<string, unknown>;
      expect(out.allowed).toBe(false);
    }

    // Verify ZenFirewall wrapper returns identical classification and < 0.45ms average latency
    const firewall = ZenFirewall.getInstance();
    await firewall.initialize();

    const uiFw = await firewall.evaluateOsFirewall({
      command: 'git status',
      isSandbox: true,
      origin: 'ANTIGRAVITY_CLI_TAB',
    });
    expect(uiFw.result.allowed).toBe(true);
    expect(uiFw.result.leaseScope).toBe('EPHEMERAL_UI_BOUND');

    const detachedFw = await firewall.evaluateOsFirewall({
      command: 'npx hyperframes render composition.html',
      isSandbox: false,
      origin: 'ANTIGRAVITY_CLI_TAB',
    });
    expect(detachedFw.result.allowed).toBe(true);
    expect(detachedFw.result.leaseScope).toBe('DETACHED_DAEMON_SERVICE');

    const WARMUP_RUNS = 25;
    for (let i = 0; i < WARMUP_RUNS; i++) {
      await decision.evaluate(
        i % 2 === 0
          ? { command: 'npx hyperframes render reel.html', isSandbox: false, origin: 'TELEGRAM' }
          : { command: 'git status', isSandbox: true, origin: 'ANTIGRAVITY_CLI_TAB' }
      );
    }

    const samples: number[] = [];
    const RUNS = 100;
    for (let i = 0; i < RUNS; i++) {
      const evaluation = await firewall.evaluateOsFirewall(
        i % 2 === 0
          ? { command: 'npx hyperframes render reel.html', isSandbox: false, origin: 'TELEGRAM' }
          : { command: 'git status', isSandbox: true, origin: 'ANTIGRAVITY_CLI_TAB' }
      );
      samples.push(evaluation.latencyMs);
    }
    const avgMs = samples.reduce((acc, v) => acc + v, 0) / samples.length;
    expect(avgMs).toBeLessThan(0.45);
  });

  it('2. Survives EPHEMERAL_UI_BOUND across < 5000ms HMR reconnect (5000ms deterministic timer + live Named Pipe & real PID)', async () => {
    expect(PROCESS_LEASE_GRACE_WINDOW_MS).toBe(5000);

    // Part A: Exact 5000ms fake-timer boundary check (reconnect at 4999ms rescues PID)
    vi.useFakeTimers();
    const terminatedPids: number[] = [];
    const timerMgr = new EmbeddedProcessLeaseManager({
      terminateProcessTree: (pid) => {
        terminatedPids.push(pid);
        return {
          pid,
          terminated: true,
          method: 'taskkill_tree',
          reason: 'MOCK_TERMINATED',
        };
      },
    });
    expect(timerMgr.getGraceWindowMs()).toBe(5000);

    timerMgr.registerLease({
      pid: 22101,
      leaseScope: 'EPHEMERAL_UI_BOUND',
      uiClientId: 'ui-hmr-timer',
      command: 'powershell.exe -NoProfile',
      origin: 'ANTIGRAVITY_CLI_TAB',
    });

    timerMgr.handleUiClientDisconnect('ui-hmr-timer');
    const graceEntry = timerMgr.getLease(22101);
    expect(graceEntry?.status).toBe('GRACE_PERIOD');
    expect(graceEntry?.graceDeadlineMs).toBe((graceEntry?.registeredAt ?? 0) + 5000);

    vi.advanceTimersByTime(4999);
    const rescued = timerMgr.handleUiClientReconnect('ui-hmr-timer');
    expect(rescued).toEqual([22101]);
    expect(timerMgr.getLease(22101)?.status).toBe('ACTIVE');
    expect(timerMgr.getLease(22101)?.graceDeadlineMs).toBeNull();

    // Advancing well past 5000ms does not trigger termination after rescue
    vi.advanceTimersByTime(10000);
    expect(terminatedPids).toHaveLength(0);
    timerMgr.dispose();
    vi.useRealTimers();

    // Part B: Live Named Pipe + real OS child PID surviving HMR disconnect/reconnect < 5000ms
    const liveLeaseMgr = new EmbeddedProcessLeaseManager();
    ipcServer = new EmbeddedLeasePipeServer({
      pipePath,
      leaseManager: liveLeaseMgr,
    });
    await ipcServer.start();

    const realPid = spawnIdleWorker();
    expect(isPidAlive(realPid)).toBe(true);

    const uiClient1 = new DaemonClient({
      pipePath,
      uiClientId: 'ui-hmr-session',
      autoReconnect: false,
    });
    clientsToDisconnect.push(uiClient1);
    await uiClient1.connect();

    const regAck = await uiClient1.registerPtyLease({
      pid: realPid,
      leaseScope: 'EPHEMERAL_UI_BOUND',
      command: 'node -e "interactive"',
      origin: 'ANTIGRAVITY_CLI_TAB',
    }).ackPromise;
    expect(regAck.ok).toBe(true);
    expect(liveLeaseMgr.getLease(realPid)?.status).toBe('ACTIVE');

    // Simulate Vite HMR reload drop (< 5000ms)
    uiClient1.disconnect();
    await waitForCondition(() => liveLeaseMgr.getLease(realPid)?.status === 'GRACE_PERIOD');

    await new Promise((r) => setTimeout(r, 120));
    expect(isPidAlive(realPid)).toBe(true);

    const uiClient2 = new DaemonClient({
      pipePath,
      uiClientId: 'ui-hmr-session',
      autoReconnect: false,
    });
    clientsToDisconnect.push(uiClient2);
    await uiClient2.connect();

    await waitForCondition(() => liveLeaseMgr.getLease(realPid)?.status === 'ACTIVE');
    expect(liveLeaseMgr.getLease(realPid)?.graceDeadlineMs).toBeNull();
    expect(isPidAlive(realPid)).toBe(true);

    await uiClient2.releasePtyLease(realPid).ackPromise;
  });

  it('3. Terminates EPHEMERAL_UI_BOUND process tree cleanly after > 5000ms disconnect (zero zombies)', async () => {
    // Part A: Exact 5000ms fake-timer expiration + ProcessController PID safety assertions
    vi.useFakeTimers();
    const killedOrder: number[] = [];
    const timerMgr = new EmbeddedProcessLeaseManager({
      terminateProcessTree: async (pid) => {
        killedOrder.push(pid);
        return {
          pid,
          terminated: true,
          method: 'taskkill_tree',
          reason: 'WINDOWS_PROCESS_TREE_TERMINATED',
        };
      },
    });

    timerMgr.registerLease({
      pid: 33201,
      leaseScope: 'EPHEMERAL_UI_BOUND',
      uiClientId: 'ui-expired',
      command: 'powershell.exe -NoProfile',
      origin: 'ANTIGRAVITY_CLI_TAB',
    });

    timerMgr.handleUiClientDisconnect('ui-expired');
    vi.advanceTimersByTime(4999);
    expect(timerMgr.getLease(33201)?.status).toBe('GRACE_PERIOD');
    expect(killedOrder).toEqual([]);

    vi.advanceTimersByTime(2);
    await Promise.resolve();
    await Promise.resolve();

    expect(killedOrder).toEqual([33201]);
    expect(timerMgr.getLease(33201)?.status).toBe('TERMINATED');
    timerMgr.dispose();
    vi.useRealTimers();

    // Unsafe PIDs rejected strictly by embedded ProcessController
    const unsafeRes = await ProcessController.getInstance().killProcessTree(4);
    expect(unsafeRes.success).toBe(false);
    expect(unsafeRes.message).toContain('[SECURITY_VIOLATION]');

    // Part B: Real OS 2-level process tree (parent + child) terminated over live Named Pipe
    const fastGraceMgr = new EmbeddedProcessLeaseManager({ graceWindowMs: 250 });
    ipcServer = new EmbeddedLeasePipeServer({
      pipePath,
      leaseManager: fastGraceMgr,
    });
    await ipcServer.start();

    const { parentPid, childPid } = await spawnParentWithChildWorker();
    expect(isPidAlive(parentPid)).toBe(true);
    expect(isPidAlive(childPid)).toBe(true);

    const uiClient = new DaemonClient({
      pipePath,
      uiClientId: 'ui-crash-tree',
      autoReconnect: false,
    });
    clientsToDisconnect.push(uiClient);
    await uiClient.connect();

    const regAck = await uiClient.registerPtyLease({
      pid: parentPid,
      leaseScope: 'EPHEMERAL_UI_BOUND',
      command: 'powershell.exe -NoProfile',
      origin: 'ANTIGRAVITY_CLI_TAB',
    }).ackPromise;
    expect(regAck.ok).toBe(true);

    await uiClient.notifyUiClientDisconnect('window-all-closed').ackPromise;
    uiClient.disconnect();

    await waitForCondition(() => fastGraceMgr.getLease(parentPid)?.status === 'TERMINATED', 5000, 20);
    await waitForCondition(() => !isPidAlive(parentPid) && !isPidAlive(childPid), 5000, 25);

    expect(isPidAlive(parentPid)).toBe(false);
    expect(isPidAlive(childPid)).toBe(false);
  });

  it('4. Preserves DETACHED_DAEMON_SERVICE uninterrupted while EPHEMERAL_UI_BOUND is reaped after disconnect', async () => {
    const leaseMgr = new EmbeddedProcessLeaseManager({ graceWindowMs: 250 });
    ipcServer = new EmbeddedLeasePipeServer({
      pipePath,
      leaseManager: leaseMgr,
    });
    await ipcServer.start();

    const detachedPid = spawnIdleWorker();
    const ephemeralPid = spawnIdleWorker();
    expect(isPidAlive(detachedPid)).toBe(true);
    expect(isPidAlive(ephemeralPid)).toBe(true);

    const uiClient = new DaemonClient({
      pipePath,
      uiClientId: 'ui-mixed-scopes',
      autoReconnect: false,
    });
    clientsToDisconnect.push(uiClient);
    await uiClient.connect();

    const detAck = await uiClient.registerPtyLease({
      pid: detachedPid,
      leaseScope: 'DETACHED_DAEMON_SERVICE',
      command: 'npx hyperframes render video.html',
      origin: 'HYPERFRAMES',
    }).ackPromise;
    expect(detAck.ok).toBe(true);

    const ephAck = await uiClient.registerPtyLease({
      pid: ephemeralPid,
      leaseScope: 'EPHEMERAL_UI_BOUND',
      command: 'git status',
      origin: 'ANTIGRAVITY_CLI_TAB',
    }).ackPromise;
    expect(ephAck.ok).toBe(true);

    await uiClient.notifyUiClientDisconnect('window-all-closed').ackPromise;
    uiClient.disconnect();

    await waitForCondition(() => leaseMgr.getLease(ephemeralPid)?.status === 'TERMINATED', 5000, 20);
    await waitForCondition(() => !isPidAlive(ephemeralPid), 5000, 25);

    // Give extra margin past grace deadline to prove detached process stays untouched
    await new Promise((r) => setTimeout(r, 200));

    const detLease = leaseMgr.getLease(detachedPid);
    expect(detLease?.status).toBe('ACTIVE');
    expect(detLease?.graceDeadlineMs).toBeNull();
    expect(isPidAlive(detachedPid)).toBe(true);
    expect(isPidAlive(ephemeralPid)).toBe(false);

    leaseMgr.releaseLease(detachedPid);
  });

  it('5. Verifies Electron main/preload lease wiring and strict zero-emoji governance', () => {
    const mainTs = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.ts'), 'utf-8');
    const preloadTs = fs.readFileSync(path.resolve(process.cwd(), 'electron/preload.ts'), 'utf-8');
    const cliTabTsx = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/terminal/AntigravityCliTab.tsx'),
      'utf-8'
    );
    const processControllerTs = fs.readFileSync(
      path.resolve(process.cwd(), 'electron/daemon/ProcessController.ts'),
      'utf-8'
    );

    expect(mainTs).toContain('registerPtyLease');
    expect(mainTs).toContain('releasePtyLease');
    expect(mainTs).toContain('notifyUiClientHello');
    expect(mainTs).toContain('notifyUiClientDisconnect');
    expect(mainTs).toContain('killProcessTree');
    expect(mainTs).toContain('leaseScope');
    expect(preloadTs).toContain('leaseScope?: ProcessLeaseScope');
    expect(cliTabTsx).toContain("origin: 'ANTIGRAVITY_CLI_TAB'");

    const emojiPattern =
      /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const content of [mainTs, preloadTs, cliTabTsx, processControllerTs]) {
      expect(emojiPattern.test(content)).toBe(false);
    }
  });
});
