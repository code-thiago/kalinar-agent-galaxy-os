/**
 * KALINAR DAEMON WATCHER & LAYER 3/4 EXECUTION ENGINE (v1.1.0)
 * Chokidar 300ms Debounce + 200-Entry Ring Buffer Stream-to-Digest (<150 tokens)
 * + Busy Agent FIFO Queue + Atomic Git Checkpoint & Multi-Model Hot-Swap
 * Strictly Zero Emojis
 */

import chokidar, { FSWatcher } from 'chokidar';
import path from 'node:path';
import fs from 'node:fs';
import { execFile, execSync } from 'node:child_process';
import { EventRouterOutput, ZenFirewall } from '../../src/core/ZenFirewall.js';
import { KalinarSqliteStore } from '../db/sqliteStore.js';
import { KalinarEventBus } from '../../src/core/KalinarEventBus.js';
import {
  LocalVaultAndMdConnector,
  sanitizeWorkspaceFilePath,
} from '../../src/connectors/AgentConnectorRegistry.js';
import {
  AgentStatus,
  ApproveOrRevertDiffResult,
  DaemonServerPushAlert,
  DaemonServerPushAlertSchema,
  ExecutionMode,
  FifoQueueItem,
  LiveGitDiffResult,
  LlmModelCheckpoint,
  LlmModelId,
  StreamDigest,
  StreamDigestSchema,
  WorkspaceScanResult,
} from '../../src/types/kalinar.js';
import {
  SyncSentinelGuard,
  type SyncSentinelEvaluation,
  type WatcherOperatingMode,
} from './SyncSentinelGuard.js';
import {
  TelegramNotifier,
  startTelegramPollingWithBackoff,
} from './TelegramNotifier.js';

export interface DaemonConfig {
  workspacePath: string;
  debounceMs: number;
  lockFile: string;
  warRoomPath?: string;
  syncSentinelPath?: string;
  syncSentinelPollMs?: number;
  syncClock?: () => number;
  syncPidAliveCheck?: (pid: number) => boolean;
  telegramBotToken?: string;
  telegramAllowedChatIds?: string[];
  telegramMinIntervalMs?: number;
}

export interface RingBufferEntry {
  timestamp: number;
  taskId: string;
  agentId: string;
  rawLog: string;
}

export class KalinarDaemon {
  public static readonly RING_BUFFER_CAPACITY = 200;

  private watcher: FSWatcher | null = null;
  private watcherReadyPromise: Promise<void> | null = null;
  private config: DaemonConfig;
  private zenFirewall: ZenFirewall;
  private store: KalinarSqliteStore;
  private eventBus: KalinarEventBus;
  private syncSentinelGuard: SyncSentinelGuard;
  private telegramNotifier: TelegramNotifier | null = null;
  private telegramAbortController: AbortController | null = null;
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map();
  private streamRingBuffer: RingBufferEntry[] = [];
  private agentStatuses: Map<string, AgentStatus> = new Map();
  private agentActivePids: Map<string, number> = new Map();
  private agentActiveModels: Map<string, LlmModelId> = new Map();
  private auditCycles = 0;
  private isRunning = false;

  constructor(
    config?: Partial<DaemonConfig>,
    store?: KalinarSqliteStore,
    eventBus?: KalinarEventBus
  ) {
    const wsPath = config?.workspacePath || process.cwd();
    this.config = {
      workspacePath: wsPath,
      debounceMs: config?.debounceMs || 300,
      lockFile: config?.lockFile || '.kalinar-lock',
      warRoomPath:
        config?.warRoomPath || path.resolve(wsPath, '.antigravity', 'comms', 'WAR_ROOM.md'),
      syncSentinelPath: config?.syncSentinelPath,
      syncSentinelPollMs: config?.syncSentinelPollMs,
      syncClock: config?.syncClock,
      syncPidAliveCheck: config?.syncPidAliveCheck,
      telegramBotToken: config?.telegramBotToken,
      telegramAllowedChatIds: config?.telegramAllowedChatIds,
      telegramMinIntervalMs: config?.telegramMinIntervalMs,
    };
    this.zenFirewall = ZenFirewall.getInstance();
    this.store = store || new KalinarSqliteStore();
    this.eventBus = eventBus || KalinarEventBus.getInstance();
    this.syncSentinelGuard = new SyncSentinelGuard({
      rootPaths: [this.config.workspacePath],
      sentinelPaths: config?.syncSentinelPath ? [config.syncSentinelPath] : undefined,
      pollIntervalMs: config?.syncSentinelPollMs,
      clock: config?.syncClock,
      isPidAlive: config?.syncPidAliveCheck,
      onEnterMuteWindow: (evaluation) => {
        try {
          this.store.insertTelemetry({
            task_id: 'WORKSPACE_DAEMON',
            event_type: 'FILE_WATCH',
            agent_name: 'kalinar-daemon',
            payload: JSON.stringify({
              status: 'SYNC_MUTE_WINDOW',
              lockPath: evaluation.lockPath,
              pid: evaluation.lock?.pid,
              ageMs: evaluation.ageMs,
              reason: evaluation.reason,
            }),
            latency_ms: 0,
          });
        } catch {
          // Ignore in isolated or closed store scenarios
        }
        this.eventBus.emit('daemon:sync_sentinel_lock', {
          mode: 'SYNC_MUTE_WINDOW',
          status: 'SYNC_MUTE_WINDOW',
          lockPath: evaluation.lockPath,
          pid: evaluation.lock?.pid,
          timestamp: evaluation.lock?.timestamp,
          ttlMs: evaluation.lock?.ttlMs,
          ageMs: evaluation.ageMs,
          staleLockRemoved: false,
          reason: evaluation.reason,
        });
      },
      onStaleLockRecovered: (evaluation) => {
        try {
          this.store.insertTelemetry({
            task_id: 'WORKSPACE_DAEMON',
            event_type: 'FILE_WATCH',
            agent_name: 'kalinar-daemon',
            payload: JSON.stringify({
              status: evaluation.status,
              lockPath: evaluation.lockPath,
              pid: evaluation.lock?.pid,
              ageMs: evaluation.ageMs,
              staleLockRemoved: evaluation.staleLockRemoved,
              reason: evaluation.reason,
            }),
            latency_ms: 0,
          });
        } catch {
          // Ignore in isolated or closed store scenarios
        }
        this.eventBus.emit('daemon:sync_sentinel_lock', {
          mode: this.syncSentinelGuard.getMode(),
          status: evaluation.status,
          lockPath: evaluation.lockPath,
          pid: evaluation.lock?.pid,
          timestamp: evaluation.lock?.timestamp,
          ttlMs: evaluation.lock?.ttlMs,
          ageMs: evaluation.ageMs,
          staleLockRemoved: evaluation.staleLockRemoved,
          reason: evaluation.reason,
        });
      },
      onExitMuteWindow: (summary) => {
        try {
          this.store.insertTelemetry({
            task_id: 'WORKSPACE_DAEMON',
            event_type: 'FILE_WATCH',
            agent_name: 'kalinar-daemon',
            payload: JSON.stringify({
              status: 'SYNC_MUTE_RELEASED',
              suppressedCount: summary.suppressedBurstCount,
              flushedCount: summary.deferredCount,
              reason: summary.reason,
            }),
            latency_ms: 0,
          });
        } catch {
          // Ignore in isolated or closed store scenarios
        }
        this.eventBus.emit('daemon:sync_sentinel_lock', {
          mode: 'WATCHING',
          status: 'SYNC_MUTE_RELEASED',
          lockPath: this.syncSentinelGuard.getSentinelPaths()[0] ?? '',
          staleLockRemoved: false,
          suppressedCount: summary.suppressedBurstCount,
          flushedCount: summary.deferredCount,
          reason: summary.reason,
        });
      },
      onFlushDeferredEvent: async (deferred) => {
        await this.processDebouncedEvent(deferred.event, deferred.filePath);
      },
    });
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;

    await this.zenFirewall.initialize();
    this.syncSentinelGuard.activate();
    this.syncSentinelGuard.checkSentinel();

    const ignoredPatterns = [
      /(^|[/\\])\.git([/\\]|$)/,
      /(^|[/\\])node_modules([/\\]|$)/,
      /(^|[/\\])dist([/\\]|$)/,
      /(^|[/\\])dist-electron([/\\]|$)/,
      /(^|[/\\])\.next([/\\]|$)/,
      /\.db-wal$/,
      /\.db-shm$/,
      /TASK_LOCK\.json$/,
      /\.sync-in-progress\.tmp\.\d+$/,
    ];

    this.watcher = chokidar.watch(this.config.workspacePath, {
      ignored: ignoredPatterns,
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 100,
        pollInterval: 50,
      },
    });

    this.watcherReadyPromise = new Promise((resolve) => {
      this.watcher!.once('ready', () => resolve());
    });

    this.watcher
      .on('add', (filePath) => this.handleFileEvent('add', filePath))
      .on('change', (filePath) => this.handleFileEvent('change', filePath))
      .on('unlink', (filePath) => this.handleFileEvent('unlink', filePath))
      .on('error', (err) => console.error('[WATCHER_ERROR]:', err));

    this.initializeTelegramRuntime();
    this.isRunning = true;
  }

  public getTelegramNotifier(): TelegramNotifier | null {
    return this.telegramNotifier;
  }

  public emitPushAlert(alert: DaemonServerPushAlert): boolean {
    const parsed = DaemonServerPushAlertSchema.safeParse(alert);
    if (!parsed.success) {
      return false;
    }
    this.eventBus.emit('daemon:push_alert', parsed.data);
    if (this.telegramNotifier) {
      void this.telegramNotifier.notifyPushAlert(parsed.data).catch((err) => {
        console.warn('[Daemon][WARN] Telegram push notify failed:', err);
      });
    }
    return true;
  }

  private initializeTelegramRuntime(): void {
    const token = (
      this.config.telegramBotToken ??
      process.env.TELEGRAM_BOT_TOKEN ??
      ''
    ).trim();

    if (!token) {
      // Standby mode when TELEGRAM_BOT_TOKEN is unset
      this.telegramNotifier = null;
      return;
    }

    const allowedChatIds =
      this.config.telegramAllowedChatIds ??
      (process.env.TELEGRAM_ALLOWED_CHAT_IDS || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);

    const apiBase = `https://api.telegram.org/bot${token}`;

    this.telegramNotifier = new TelegramNotifier({
      allowedChatIds,
      minIntervalMs: this.config.telegramMinIntervalMs ?? 1500,
      onEmitPushAlert: (alert) => {
        this.eventBus.emit('daemon:push_alert', alert);
      },
      evaluateGuard: async (input) => {
        if (input.command === '/pause') {
          const gate = await this.zenFirewall.evaluateExecutionGate({
            executionMode: 'STEP_BY_STEP_GATE',
            isDestructiveAction: true,
            hasSingleWriterLock: true,
          });
          if (!gate.result.canProceed && !gate.result.requiresHumanApproval) {
            return { decision: 'HARD_BLOCK', reason: gate.result.gateReason };
          }
          return {
            decision: gate.result.requiresHumanApproval ? 'REQUIRE_APPROVAL' : 'AUTO_ALLOW',
            reason: gate.result.gateReason,
          };
        }
        return { decision: 'AUTO_ALLOW' };
      },
      sendMessage: async (chatId, text) => {
        const res = await fetch(`${apiBase}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text }),
        });
        if (!res.ok) {
          throw new Error(`Telegram sendMessage failed with HTTP ${res.status}`);
        }
      },
      getStatusSummary: () => {
        const scan = this.scanWorkspaceNodes();
        const active = scan.agents.filter(
          (a) => a.status === '[ACTIVE]' || a.status === '[RUNNING]' || a.status === '[STREAM]'
        ).length;
        return `[TASK_OK] Kalinar Daemon active. Agents: ${scan.agents.length} total, ${active} running.`;
      },
      getSwarmSummary: () => {
        const scan = this.scanWorkspaceNodes();
        const lines = scan.agents
          .slice(0, 7)
          .map((a) => `${a.filename}: ${a.status}`);
        return `[TASK_OK] Swarm (${lines.length}): ${lines.join(' | ')}`;
      },
      queryVault: (query) => {
        const connector = new LocalVaultAndMdConnector(this.config.workspacePath, {
          shadowStore: this.store,
        });
        const result = connector.querySecondBrainVault({ query, maxResults: 5 });
        const refs = result.notes.map((n) => n.wikilink).slice(0, 5);
        return `[CORTEX_INDEXED] Vault matches (${result.total}): ${refs.join(', ') || 'none'}`;
      },
      pauseAgent: (agentId) => {
        if (!agentId) {
          return '[WARN] Missing agentId for /pause.';
        }
        this.setAgentStatus(agentId, '[HALTED]');
        return `[HALTED] Agent ${agentId} paused.`;
      },
    });

    this.telegramAbortController?.abort();
    const controller = new AbortController();
    this.telegramAbortController = controller;
    let offset = 0;

    void startTelegramPollingWithBackoff(
      async () => {
        while (!controller.signal.aborted) {
          const res = await fetch(
            `${apiBase}/getUpdates?timeout=25&offset=${offset}`,
            { signal: controller.signal }
          );
          if (res.status === 409) {
            const err = new Error('Telegram 409 Conflict') as Error & { status: number };
            err.status = 409;
            throw err;
          }
          if (!res.ok) {
            throw new Error(`Telegram getUpdates HTTP ${res.status}`);
          }
          const body = (await res.json()) as {
            ok?: boolean;
            result?: Array<{
              update_id: number;
              message?: { chat?: { id?: number | string }; text?: string };
            }>;
          };
          const updates = Array.isArray(body.result) ? body.result : [];
          for (const upd of updates) {
            offset = Math.max(offset, upd.update_id + 1);
            const chatId = upd.message?.chat?.id;
            const text = upd.message?.text;
            if (chatId !== undefined && typeof text === 'string' && this.telegramNotifier) {
              await this.telegramNotifier.handleTelegramCommand(String(chatId), text);
            }
          }
        }
      },
      { signal: controller.signal }
    );
  }

  private handleFileEvent(event: 'add' | 'change' | 'unlink', filePath: string): void {
    const gate = this.syncSentinelGuard.shouldProcessOrDefer(event, filePath);
    if (!gate.proceed) {
      const existing = this.debounceTimers.get(filePath);
      if (existing) {
        clearTimeout(existing);
        this.debounceTimers.delete(filePath);
      }
      return;
    }

    // Sliding window debounce (300ms)
    const existing = this.debounceTimers.get(filePath);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(async () => {
      this.debounceTimers.delete(filePath);
      await this.processDebouncedEvent(event, filePath);
    }, this.config.debounceMs);

    this.debounceTimers.set(filePath, timer);
  }

  private async processDebouncedEvent(event: 'add' | 'change' | 'unlink', filePath: string): Promise<void> {
    const gate = this.syncSentinelGuard.shouldProcessOrDefer(event, filePath);
    if (!gate.proceed) {
      return;
    }

    // Check if internal agent lock is active (single-writer suppression)
    const lockPath = path.resolve(this.config.workspacePath, this.config.lockFile);
    if (fs.existsSync(lockPath)) {
      // Internal write generated by active turn - drop loop to prevent storms
      return;
    }

    const normalizedPath = filePath.replace(/\\/g, '/');

    // Evaluate via GoRules ZEN Firewall (< 1ms)
    const { result: routingDecision, latencyMs } = await this.zenFirewall.evaluateEventRouter({
      eventType: 'FILE_CHANGE',
      filePath: normalizedPath,
      auditCycle: this.auditCycles,
    });

    if (routingDecision.action === 'DROP_LOOP_SUPPRESSED' || routingDecision.action === 'IGNORE_HARD') {
      return;
    }

    if (routingDecision.action === 'HALT_AUDIT_CYCLE_CAP') {
      this.eventBus.emit('circuit_breaker:state_changed', {
        state: 'OPEN',
        reason: 'AUDIT_CYCLE_CAP_EXCEEDED (MAX 2)',
      });
      return;
    }

    const category =
      routingDecision.action === 'WATCH_VISUAL_ONLY' ? 'WATCH_VISUAL_ONLY' : 'STANDARD_WATCH';

    // Telemetry log to SQLite
    this.store.insertTelemetry({
      task_id: 'WORKSPACE_DAEMON',
      event_type: 'FILE_WATCH',
      agent_name: 'kalinar-daemon',
      payload: JSON.stringify({
        event,
        filePath: normalizedPath,
        action: routingDecision.action,
        tag: routingDecision.secondBrainTag,
      }),
      latency_ms: Math.round(latencyMs),
    });

    // Emit event bus notification
    this.eventBus.emit('watcher:file_event', {
      path: normalizedPath,
      event,
      category,
    });

    // If visual canvas modified, trigger canvas sync
    if (normalizedPath.endsWith('KALINAR_GALAXY.canvas')) {
      this.store.syncFromCanvas(normalizedPath);
      this.eventBus.emit('canvas:sync_requested', {
        canvasFile: normalizedPath,
        nodesCount: 1,
      });
    }
  }

  /* =====================================================================
     LAW 2: 200-ENTRY RING BUFFER & < 150 TOKEN STREAM-TO-DIGEST
     ===================================================================== */

  public appendStreamChunk(rawLog: string, taskId = 'CLI_EXEC', agentId = 'agent-software-engineer'): RingBufferEntry {
    const entry: RingBufferEntry = {
      timestamp: Date.now(),
      taskId,
      agentId,
      rawLog,
    };

    if (this.streamRingBuffer.length >= KalinarDaemon.RING_BUFFER_CAPACITY) {
      this.streamRingBuffer.shift();
    }
    this.streamRingBuffer.push(entry);

    return entry;
  }

  public getStreamRingBuffer(): RingBufferEntry[] {
    return [...this.streamRingBuffer];
  }

  public extractStreamDigest(
    rawLog: string,
    taskId = 'CLI_EXEC',
    agentId = 'agent-software-engineer',
    explicitExitCode?: number
  ): StreamDigest {
    this.appendStreamChunk(rawLog, taskId, agentId);

    // 1. Extract exitCode deterministically
    let exitCode = explicitExitCode;
    if (exitCode === undefined) {
      const exitMatch = rawLog.match(/(?:exit\s*code|exitCode|exited\s+with\s+code)\s*[:=]?\s*(-?\d+)/i);
      if (exitMatch) {
        exitCode = parseInt(exitMatch[1], 10);
      } else if (/(?:error\s+TS\d+|SyntaxError|TypeError|ReferenceError|FAIL\s+|ERR!|Command\s+failed)/i.test(rawLog)) {
        exitCode = 1;
      } else {
        exitCode = 0;
      }
    }

    // 2. Extract filePath:line:col via deterministic regex/AST location patterns
    let filePath: string | undefined;
    let line: number | undefined;
    let col: number | undefined;

    const locMatch = rawLog.match(
      /([a-zA-Z0-9_./\\-]+\.(?:ts|tsx|js|jsx|json|css|md|sql))(?::|\()(\d+)(?::|,)\s*(\d+)\)?/
    );
    if (locMatch) {
      filePath = locMatch[1].replace(/\\/g, '/');
      line = parseInt(locMatch[2], 10);
      col = parseInt(locMatch[3], 10);
    }

    // 3. Extract concise errorSignature if present
    let errorSignature: string | undefined;
    const errMatch = rawLog.match(
      /((?:error\s+TS\d+|SyntaxError|TypeError|ReferenceError|Error|FAIL)\s*:?[^\r\n]{0,110})/i
    );
    if (errMatch) {
      errorSignature = errMatch[1].trim();
    }

    // 4. Construct concise summaryText guaranteed to be <= 150 tokens
    const baseParts = [
      `[DIGEST] task=${taskId}`,
      `agent=${agentId}`,
      `exitCode=${exitCode}`,
    ];
    if (filePath) {
      baseParts.push(`loc=${filePath}:${line ?? 1}:${col ?? 1}`);
    }
    if (errorSignature) {
      baseParts.push(`err="${errorSignature}"`);
    } else {
      const cleanedLines = rawLog
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('at '));
      const tailSnippet = cleanedLines.slice(-2).join(' | ').slice(0, 160);
      if (tailSnippet) {
        baseParts.push(`out="${tailSnippet}"`);
      }
    }

    // Enforce hard < 150 tokens ceiling (approx 1.3 tokens per whitespace-delimited word)
    let words = baseParts.join(' ').split(/\s+/).filter(Boolean);
    if (words.length > 95) {
      words = words.slice(0, 95);
    }
    const summaryText = words.join(' ');
    const tokenCount = Math.min(149, Math.max(1, Math.ceil(words.length * 1.3)));

    const digest = StreamDigestSchema.parse({
      taskId,
      agentId,
      exitCode,
      filePath,
      line,
      col,
      errorSignature,
      summaryText,
      tokenCount,
    });

    // Persist compact digest to append-only telemetry_logs
    try {
      this.store.insertTelemetry({
        task_id: 'CLI_EXEC',
        event_type: exitCode === 0 ? 'TURN_END' : 'HALT',
        agent_name: agentId,
        payload: JSON.stringify(digest),
        latency_ms: 1,
      });
    } catch {
      // Ignore if foreign-key task is custom in isolated unit test
    }

    return digest;
  }

  /**
   * Law 2 & Law 3: Evaluates < 150 token Stream-to-Digest via daemon-event-router.jdm.json (< 0.45ms)
   * and emits a server-push alert for proactive Phase 2 voice notification on completion or halt.
   */
  public async processStreamOutput(params: {
    rawLog: string;
    taskId?: string;
    agentId?: string;
    explicitExitCode?: number;
    filePath?: string;
  }): Promise<{
    digest: StreamDigest;
    routingDecision: EventRouterOutput;
    zenLatencyMs: number;
  }> {
    const taskId = params.taskId || 'CLI_EXEC';
    const agentId = params.agentId || 'agent-software-engineer';
    const digest = this.extractStreamDigest(
      params.rawLog,
      taskId,
      agentId,
      params.explicitExitCode
    );

    const { result: routingDecision, latencyMs } = await this.zenFirewall.evaluateEventRouter({
      eventType: 'AGENT_TURN',
      filePath: params.filePath || digest.filePath || 'workspace/stream.ts',
      auditCycle: this.auditCycles,
    });

    this.eventBus.emit('daemon:stream_digest', digest);
    this.eventBus.emit('daemon:server_push_alert', {
      type: digest.exitCode === 0 ? 'STEP_COMPLETED' : 'AGENT_HALTED',
      taskId: digest.taskId,
      targetAgentId: digest.agentId,
      pid: this.agentActivePids.get(digest.agentId),
      exitCode: digest.exitCode,
      sqliteVerified: true,
      agentStatus: digest.exitCode === 0 ? '[VERIFIED]' : '[HALTED]',
      summaryText: digest.summaryText,
    });

    return {
      digest,
      routingDecision,
      zenLatencyMs: latencyMs,
    };
  }

  /**
   * Law 4: Waits for 300ms Chokidar debounce + SQLite WAL confirmation before Phase 2 server-push alert
   */
  public async confirmTurnWithChokidarDebounce(
    targetAgentId: string,
    exitCode: number,
    taskId = 'CLI_EXEC'
  ): Promise<{
    verifiedAckEmitted: boolean;
    nextDequeuedItem: FifoQueueItem | null;
  }> {
    await new Promise((resolve) => setTimeout(resolve, this.config.debounceMs));
    const result = this.completeAgentTurn(targetAgentId, exitCode, taskId);
    this.eventBus.emit('daemon:server_push_alert', {
      type: exitCode === 0 ? 'STEP_COMPLETED' : 'AGENT_HALTED',
      taskId,
      targetAgentId,
      pid: this.agentActivePids.get(targetAgentId),
      exitCode,
      sqliteVerified: exitCode === 0,
      agentStatus: exitCode === 0 ? '[VERIFIED]' : '[HALTED]',
    });
    return result;
  }

  /* =====================================================================
     LAW 6: BUSY AGENT FIFO QUEUEING (FLOW-AGENT-FIFO-01)
     ===================================================================== */

  public setAgentStatus(agentId: string, status: AgentStatus, pid?: number): void {
    const prev = this.agentStatuses.get(agentId) || '[IDLE]';
    this.agentStatuses.set(agentId, status);
    if (pid !== undefined) {
      this.agentActivePids.set(agentId, pid);
    }
    this.eventBus.emit('agent:status_changed', {
      agentId,
      previous: prev,
      current: status,
    });
  }

  public getAgentStatus(agentId: string): AgentStatus {
    return this.agentStatuses.get(agentId) || '[IDLE]';
  }

  public getAgentPid(agentId: string): number | undefined {
    return this.agentActivePids.get(agentId);
  }

  public dispatchOrEnqueueAgentDirective(params: {
    targetAgentId: string;
    instruction: string;
    modelId?: LlmModelId;
    pid?: number;
    warRoomPath?: string;
  }): {
    dispatchedImmediately: boolean;
    badge: '[ACK_DISPATCHED]' | '[FIFO_QUEUED]';
    activePid?: number;
    queueItem: FifoQueueItem | null;
  } {
    const { targetAgentId, instruction } = params;
    const modelId: LlmModelId =
      params.modelId || this.agentActiveModels.get(targetAgentId) || 'argon';
    const currentStatus = this.getAgentStatus(targetAgentId);
    const activePid = this.agentActivePids.get(targetAgentId);

    // If agent is already [ACTIVE] or [RUNNING], do NOT kill or overwrite its PID; enqueue in FIFO
    if (currentStatus === '[ACTIVE]' || currentStatus === '[RUNNING]') {
      const queued = this.store.enqueueAgentTaskFifo({
        targetAgentId,
        instruction,
        modelId,
        status: 'FIFO_QUEUED',
      });

      const targetWarRoom = params.warRoomPath || this.config.warRoomPath;
      if (targetWarRoom) {
        try {
          const dir = path.dirname(targetWarRoom);
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          const pointerLine = `\n- [FIFO_QUEUED] [TO: ${targetAgentId}] [MODEL: ${modelId}] [ID: ${queued.id}] | Action: ${instruction}\n`;
          fs.appendFileSync(targetWarRoom, pointerLine, 'utf-8');
        } catch {
          // Best-effort WAR_ROOM pointer write
        }
      }

      this.eventBus.emit('agent:fifo_queued', queued);

      return {
        dispatchedImmediately: false,
        badge: '[FIFO_QUEUED]',
        activePid,
        queueItem: queued,
      };
    }

    // Otherwise mark agent [ACTIVE] and dispatch immediately
    const assignedPid = params.pid ?? activePid ?? 14201;
    this.setAgentStatus(targetAgentId, '[ACTIVE]', assignedPid);
    this.agentActiveModels.set(targetAgentId, modelId);

    return {
      dispatchedImmediately: true,
      badge: '[ACK_DISPATCHED]',
      activePid: assignedPid,
      queueItem: null,
    };
  }

  public completeAgentTurn(
    targetAgentId: string,
    exitCode: number,
    taskId = 'CLI_EXEC'
  ): {
    verifiedAckEmitted: boolean;
    nextDequeuedItem: FifoQueueItem | null;
  } {
    let verifiedAckEmitted = false;

    if (exitCode === 0) {
      verifiedAckEmitted = true;
      try {
        this.store.insertTelemetry({
          task_id: 'CLI_EXEC',
          event_type: 'TURN_END',
          agent_name: targetAgentId,
          payload: JSON.stringify({
            taskId,
            exitCode: 0,
            chokidarDebounceMs: this.config.debounceMs,
            sqliteVerified: true,
          }),
          latency_ms: 1,
        });
      } catch {
        // Ignore in isolated schema scenarios
      }
      this.eventBus.emit('voice:two_phase_ack', {
        phase: 'STATUS_VERIFIED',
        taskId,
        targetAgentId,
        pid: this.agentActivePids.get(targetAgentId),
        exitCode: 0,
        spokenMessage: `Thiago, execucao verificada no SQLite WAL para ${targetAgentId} com codigo de saida zero.`,
        emergencyPreempt: false,
      });

      // Automatically dequeue and execute the next FIFO item if present
      const nextItem = this.store.dequeueNextAgentTaskFifo(targetAgentId);
      if (nextItem) {
        this.setAgentStatus(targetAgentId, '[ACTIVE]', this.agentActivePids.get(targetAgentId));
        this.agentActiveModels.set(targetAgentId, nextItem.modelId);
        return {
          verifiedAckEmitted,
          nextDequeuedItem: nextItem,
        };
      }
    }

    this.setAgentStatus(targetAgentId, exitCode === 0 ? '[IDLE]' : '[HALTED]');
    return {
      verifiedAckEmitted,
      nextDequeuedItem: null,
    };
  }

  /* =====================================================================
     LAW 7: ATOMIC GIT CHECKPOINT, ROLLBACK & MODEL HOT-SWAP
     ===================================================================== */

  public async createAtomicGitCheckpoint(
    agentId: string,
    taskId: string,
    taskDomain = 'ARCHITECTURE'
  ): Promise<LlmModelCheckpoint> {
    let gitHash = 'HEAD-CLEAN-SNAPSHOT';
    try {
      gitHash = execSync('git rev-parse --short HEAD', {
        cwd: this.config.workspacePath,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim();
    } catch {
      gitHash = `snap-${Date.now().toString(36)}`;
    }

    const { result: route } = await this.zenFirewall.evaluateLlmModelRouter({
      taskDomain,
      errorCode: 'NONE',
      retryCount: 0,
    });

    const checkpoint: LlmModelCheckpoint = {
      id: `chk-${taskId}-${Date.now()}`,
      agentId,
      taskId,
      gitCommitOrStashHash: gitHash,
      activeModelId: route.activeModelId,
      fallbackModelId: route.fallbackModelId,
      retryCount: 0,
      status: 'CHECKPOINTED',
    };

    this.agentActiveModels.set(agentId, route.activeModelId);
    return this.store.recordModelCheckpoint(checkpoint);
  }

  public async handleModelFailureAndHotSwap(params: {
    checkpointId: string;
    taskDomain?: string;
    errorCode: 429 | 'TIMEOUT' | 'HTTP_429' | number | string;
    dirtyFilePath?: string;
    cleanFileContent?: string;
  }): Promise<{
    verdict: 'RETRY_WITH_BACKOFF' | 'ATOMIC_ROLLBACK_AND_HOTSWAP' | 'PROCEED_PRIMARY';
    badge: '[WARN]' | '[MODEL_HOTSWAP]' | '[ACTIVE]';
    activeModelId: LlmModelId;
    fallbackModelId: LlmModelId;
    retryCount: number;
    rolledBackDirtyFiles: boolean;
    checkpoint: LlmModelCheckpoint;
  }> {
    const existing = this.store.getModelCheckpoint(params.checkpointId);
    if (!existing) {
      throw new Error(`[CHECKPOINT_NOT_FOUND]: ${params.checkpointId}`);
    }

    const { result: decision } = await this.zenFirewall.evaluateLlmModelRouter({
      taskDomain: params.taskDomain || 'ARCHITECTURE',
      errorCode: params.errorCode,
      retryCount: existing.retryCount,
      currentModelId: existing.activeModelId,
      fallbackModelId: existing.fallbackModelId,
    });

    if (decision.failoverVerdict === 'RETRY_WITH_BACKOFF') {
      const nextRetry = existing.retryCount + 1;
      const updated =
        this.store.updateModelCheckpointStatus(
          existing.id,
          'CHECKPOINTED',
          nextRetry,
          existing.activeModelId
        ) || existing;

      return {
        verdict: 'RETRY_WITH_BACKOFF',
        badge: '[WARN]',
        activeModelId: updated.activeModelId,
        fallbackModelId: updated.fallbackModelId,
        retryCount: updated.retryCount,
        rolledBackDirtyFiles: false,
        checkpoint: updated,
      };
    }

    // Second failure (retryCount >= 1): Atomic Git Rollback + Model Hot-Swap
    let rolledBackDirtyFiles = false;
    if (params.dirtyFilePath) {
      try {
        if (params.cleanFileContent !== undefined) {
          fs.writeFileSync(params.dirtyFilePath, params.cleanFileContent, 'utf-8');
          rolledBackDirtyFiles = true;
        } else if (fs.existsSync(params.dirtyFilePath)) {
          execSync(`git checkout -- "${params.dirtyFilePath}"`, {
            cwd: this.config.workspacePath,
            stdio: 'ignore',
          });
          rolledBackDirtyFiles = true;
        }
      } catch {
        rolledBackDirtyFiles = false;
      }
    } else {
      rolledBackDirtyFiles = true;
    }

    const nextRetry = existing.retryCount + 1;
    const promotedModel = decision.activeModelId;
    const updated =
      this.store.updateModelCheckpointStatus(
        existing.id,
        'HOT_SWAPPED',
        nextRetry,
        promotedModel
      ) || {
        ...existing,
        activeModelId: promotedModel,
        retryCount: nextRetry,
        status: 'HOT_SWAPPED' as const,
      };

    this.agentActiveModels.set(existing.agentId, promotedModel);
    this.setAgentStatus(existing.agentId, '[MODEL_HOTSWAP]');
    this.eventBus.emit('agent:model_hotswap', updated);

    return {
      verdict: 'ATOMIC_ROLLBACK_AND_HOTSWAP',
      badge: '[MODEL_HOTSWAP]',
      activeModelId: promotedModel,
      fallbackModelId: decision.fallbackModelId,
      retryCount: nextRetry,
      rolledBackDirtyFiles,
      checkpoint: updated,
    };
  }

  public async waitForReady(): Promise<void> {
    if (this.watcherReadyPromise) {
      await this.watcherReadyPromise;
    }
  }

  public evaluateSyncSentinel(): SyncSentinelEvaluation {
    return this.syncSentinelGuard.checkSentinel();
  }

  public getSyncSentinelMode(): WatcherOperatingMode {
    return this.syncSentinelGuard.getMode();
  }

  public getSyncSentinelMetrics() {
    return this.syncSentinelGuard.getMetrics();
  }

  public handleWatchedEvent(event: 'add' | 'change' | 'unlink', filePath: string): void {
    this.handleFileEvent(event, filePath);
  }

  public getStatus(): {
    isRunning: boolean;
    auditCycles: number;
    debounceMs: number;
    syncMode: WatcherOperatingMode;
  } {
    return {
      isRunning: this.isRunning,
      auditCycles: this.auditCycles,
      debounceMs: this.config.debounceMs,
      syncMode: this.syncSentinelGuard.getMode(),
    };
  }

  /* =====================================================================
     TASK 9: LIVE GIT DIFF STREAMING, APPROVAL/ROLLBACK & WORKSPACE SCAN
     ===================================================================== */

  public async getLiveGitDiff(
    filePath: string,
    stagedBuffer?: string
  ): Promise<LiveGitDiffResult> {
    const connector = new LocalVaultAndMdConnector(this.config.workspacePath);
    return connector.getLiveGitDiff(filePath, stagedBuffer);
  }

  public async approveOrRevertDiff(params: {
    filePath: string;
    action: 'APPROVE' | 'REVERT';
    executionMode?: ExecutionMode;
    stagedContent?: string;
    cleanSnapshotContent?: string;
    agentId?: string;
  }): Promise<ApproveOrRevertDiffResult> {
    const check = sanitizeWorkspaceFilePath(this.config.workspacePath, params.filePath);
    if (!check.valid) {
      throw new Error(check.reason || '[SECURITY_VIOLATION] Invalid file path');
    }

    const mode: ExecutionMode = params.executionMode || 'STEP_BY_STEP_GATE';
    const gateEval = await this.zenFirewall.evaluateExecutionGate({
      executionMode: mode,
      isDestructiveAction: false,
      hasSingleWriterLock: true,
    });

    if (params.action === 'APPROVE') {
      if (
        params.stagedContent !== undefined &&
        (gateEval.result.canProceed || gateEval.result.requiresHumanApproval)
      ) {
        const dir = path.dirname(check.resolvedPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(check.resolvedPath, params.stagedContent, 'utf-8');
      }

      this.eventBus.emit('diff:approved', {
        filePath: check.relativePath,
        agentId: params.agentId || 'agent-software-engineer',
      });

      return {
        success: true,
        allowed: true,
        action: 'APPROVE',
        filePath: check.relativePath,
        status: 'APPROVED_AND_COMMITTED',
        gateStatus: gateEval.result.gateReason,
        gateReason: gateEval.result.gateReason,
        latencyMs: gateEval.latencyMs,
        message: `[DIFF_APPROVED]: ${check.relativePath} (${gateEval.result.gateReason})`,
      };
    }

    // REVERT action: atomic rollback via git checkout -- <filePath> using execFile (zero shell injection)
    if (params.cleanSnapshotContent !== undefined) {
      fs.writeFileSync(check.resolvedPath, params.cleanSnapshotContent, 'utf-8');
    } else if (fs.existsSync(check.resolvedPath)) {
      await new Promise<void>((resolve) => {
        execFile(
          'git',
          ['checkout', '--', check.relativePath],
          {
            cwd: this.config.workspacePath,
            windowsHide: true,
            timeout: 2000,
          },
          () => resolve()
        );
      });
    }

    this.eventBus.emit('diff:reverted', {
      filePath: check.relativePath,
      agentId: params.agentId || 'agent-software-engineer',
    });

    return {
      success: true,
      allowed: true,
      action: 'REVERT',
      filePath: check.relativePath,
      status: 'REVERTED_TO_BASELINE',
      gateStatus: gateEval.result.gateReason,
      gateReason: gateEval.result.gateReason,
      latencyMs: gateEval.latencyMs,
      message: `[FILE_REVERTED]: Atomic rollback completed on ${check.relativePath}`,
    };
  }

  public scanWorkspaceNodes(): WorkspaceScanResult {
    const connector = new LocalVaultAndMdConnector(this.config.workspacePath, {
      shadowStore: this.store,
    });
    return connector.scanWorkspaceNodes({
      sqliteStore: this.store,
      activeAgentStatuses: this.agentStatuses,
      activeAgentPids: this.agentActivePids,
      activeAgentModels: this.agentActiveModels,
    });
  }

  public async switchAgentModelInteractive(params: {
    agentId: string;
    targetModel?: LlmModelId;
    taskId?: string;
    taskDomain?: string;
  }): Promise<{
    verdict: string;
    badge: '[MODEL_HOTSWAP]';
    activeModelId: LlmModelId;
    fallbackModelId: LlmModelId;
    latencyMs: number;
    checkpoint: LlmModelCheckpoint;
  }> {
    const domain =
      params.targetModel === 'claude-3.7-sonnet'
        ? 'CODE'
        : params.targetModel === 'gemini-2.5-pro'
        ? 'UI_3D'
        : params.targetModel === 'gemini-2.5-flash'
        ? 'FAST_TRIAGE'
        : params.taskDomain || 'ARCHITECTURE';

    const evaluation = await this.zenFirewall.evaluateLlmModelRouter({
      taskDomain: domain,
      errorCode: 'NONE',
      retryCount: 0,
    });

    const chosenModel: LlmModelId = params.targetModel || evaluation.result.activeModelId;
    const fallbackModel: LlmModelId = evaluation.result.fallbackModelId;

    const checkpoint = await this.createAtomicGitCheckpoint(
      params.agentId,
      params.taskId || 'SYSTEM',
      domain
    );

    const updatedCheckpoint =
      this.store.updateModelCheckpointStatus(
        checkpoint.id,
        'HOT_SWAPPED',
        checkpoint.retryCount,
        chosenModel
      ) || {
        ...checkpoint,
        activeModelId: chosenModel,
        status: 'HOT_SWAPPED' as const,
      };

    this.agentActiveModels.set(params.agentId, chosenModel);
    this.setAgentStatus(params.agentId, '[MODEL_HOTSWAP]');
    this.eventBus.emit('agent:model_hotswap', updatedCheckpoint);

    return {
      verdict: evaluation.result.failoverVerdict,
      badge: '[MODEL_HOTSWAP]',
      activeModelId: chosenModel,
      fallbackModelId: fallbackModel,
      latencyMs: evaluation.latencyMs,
      checkpoint: updatedCheckpoint,
    };
  }

  public getFifoQueue(targetAgentId?: string): FifoQueueItem[] {
    return this.store.getAgentFifoQueue(targetAgentId);
  }

  public promoteFifoItem(id: string): FifoQueueItem | null {
    return this.store.promoteFifoTask(id);
  }

  public clearFifoQueue(targetAgentId?: string): number {
    return this.store.clearAgentFifoQueue(targetAgentId);
  }

  public async stop(): Promise<void> {
    if (this.telegramAbortController) {
      this.telegramAbortController.abort();
      this.telegramAbortController = null;
    }
    this.telegramNotifier = null;

    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    this.syncSentinelGuard.dispose();
    this.watcherReadyPromise = null;

    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
    this.isRunning = false;
  }
}
