import { describe, it, expect, vi } from 'vitest';
import {
  DaemonServerPushAlertSchema,
  TelegramInlineCommandResultSchema,
  type DaemonServerPushAlert,
} from '../src/types/kalinar.js';
import {
  TelegramNotifier,
  formatPointerPayload,
  startTelegramPollingWithBackoff,
} from '../electron/daemon/TelegramNotifier.js';
import { KalinarDaemon } from '../electron/daemon/KalinarDaemon.js';
import { KalinarSqliteStore } from '../electron/db/sqliteStore.js';
import { KalinarEventBus } from '../src/core/KalinarEventBus.js';

describe('v2.3.0-phase3a: Contracts, TelegramNotifier & Push Bridge', () => {
  it('validates DaemonServerPushAlertSchema and TelegramInlineCommandResultSchema', () => {
    const alert = DaemonServerPushAlertSchema.parse({
      id: 'alert-1',
      timestamp: Date.now(),
      severity: 'INFO',
      category: 'TASK_COMPLETED',
      badge: '[TASK_OK]',
      title: 'Step 1 completed cleanly',
      pointerPath: 'src/core/KalinarEventBus.ts',
      wikilinks: ['[[00_INDEX]]', '[[ADR-001]]'],
      agentId: '@agent-software-engineer',
    });
    expect(alert.badge).toBe('[TASK_OK]');
    expect(alert.wikilinks).toHaveLength(2);

    const cmd = TelegramInlineCommandResultSchema.parse({
      ok: true,
      command: '/status',
      decision: 'AUTO_ALLOW',
      replyText: '[TASK_OK] Standby',
    });
    expect(cmd.command).toBe('/status');
  });

  it('formats Pointer-over-Payload strictly ASCII, strips diffs/emojis, caps 2 wikilinks and 600 chars', () => {
    const alert: DaemonServerPushAlert = {
      id: 'alert-2',
      timestamp: Date.now(),
      severity: 'WARN',
      category: 'CORTEX_INDEXED',
      badge: '[CORTEX_INDEXED]',
      title: 'Indexed note\ndiff --git a/x b/x\n+added secret line\n-removed line\nSummary ready',
      pointerPath: '02_PADROES/ADR-001.md',
      wikilinks: ['[[00_INDEX]]', '[[ADR-001]]'],
      agentId: '@agent-orchestrator',
    };

    const formatted = formatPointerPayload(alert);
    expect(formatted).toContain('[CORTEX_INDEXED]');
    expect(formatted).toContain('POINTER: 02_PADROES/ADR-001.md');
    expect(formatted).toContain('LINKS: [[00_INDEX]], [[ADR-001]]');
    expect(formatted).not.toContain('diff --git');
    expect(formatted).not.toContain('+added secret line');
    expect(formatted.length).toBeLessThanOrEqual(600);
    for (let i = 0; i < formatted.length; i++) {
      const code = formatted.charCodeAt(i);
      expect(code === 10 || (code >= 32 && code <= 126)).toBe(true);
    }
  });

  it('handles Telegram 409 Conflict with exponential backoff 2000ms -> 30000ms without crashing', async () => {
    const logs: string[] = [];
    const delays: number[] = [];
    let attempts = 0;

    await startTelegramPollingWithBackoff(
      async () => {
        attempts += 1;
        if (attempts <= 6) {
          const err = new Error('409 Conflict: terminated by other getUpdates request') as Error & {
            status: number;
          };
          err.status = 409;
          throw err;
        }
      },
      {
        minDelayMs: 2000,
        maxDelayMs: 30000,
        maxRetries: 6,
        logger: (msg) => logs.push(msg),
        sleep: async (ms) => {
          delays.push(ms);
        },
      }
    );

    expect(attempts).toBe(7);
    expect(logs.every((l) => l === '[Daemon][WARN] Telegram 409 conflict; backing off')).toBe(true);
    expect(delays).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it('enforces Zero-Trust allowedChatIds and per-chat minIntervalMs rate limit', async () => {
    const sent: Array<{ chatId: string; text: string }> = [];
    const emittedAlerts: DaemonServerPushAlert[] = [];
    let clock = 10000;

    const notifier = new TelegramNotifier({
      allowedChatIds: ['1001'],
      minIntervalMs: 1500,
      now: () => clock,
      sendMessage: async (chatId, text) => {
        sent.push({ chatId, text });
      },
      onEmitPushAlert: (alert) => {
        emittedAlerts.push(alert);
      },
    });

    const unauth = await notifier.handleTelegramCommand('9999', '/status');
    expect(unauth.ok).toBe(false);
    expect(unauth.decision).toBe('HARD_BLOCK');
    expect(sent).toHaveLength(0);
    expect(emittedAlerts[0]?.badge).toBe('[FIREWALL_BLOCK]');

    const okRes = await notifier.handleTelegramCommand('1001', '/status');
    expect(okRes.ok).toBe(true);
    expect(okRes.decision).toBe('AUTO_ALLOW');
    expect(sent).toHaveLength(1);
    expect(emittedAlerts.some((a) => a.badge === '[TELEGRAM_DISPATCH]')).toBe(true);

    // Rate-limited within 1500ms
    clock += 500;
    const throttled = await notifier.sendOutboundMessage('1001', 'second message');
    expect(throttled.throttled).toBe(true);
    expect(throttled.sent).toBe(false);
    expect(sent).toHaveLength(1);

    // Allowed after 1500ms
    clock += 1200;
    const allowedAgain = await notifier.sendOutboundMessage('1001', 'third message');
    expect(allowedAgain.sent).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('evaluates /swarm, /vault, and /pause via evaluateGuard', async () => {
    const sent: Array<{ chatId: string; text: string }> = [];
    const evaluateGuard = vi.fn(async ({ command }) => {
      if (command === '/pause') {
        return { decision: 'REQUIRE_APPROVAL' as const, reason: 'Step-by-step gate active' };
      }
      return { decision: 'AUTO_ALLOW' as const };
    });

    let clock = 50000;
    const notifier = new TelegramNotifier({
      allowedChatIds: ['42'],
      minIntervalMs: 1500,
      now: () => {
        clock += 2000;
        return clock;
      },
      sendMessage: async (chatId, text) => {
        sent.push({ chatId, text });
      },
      evaluateGuard,
      getSwarmSummary: () => '[TASK_OK] 7 agents online',
      queryVault: (q) => `[CORTEX_INDEXED] Match for ${q}`,
    });

    const swarmRes = await notifier.handleTelegramCommand('42', '/swarm');
    expect(swarmRes.ok).toBe(true);
    expect(swarmRes.replyText).toContain('7 agents online');

    const vaultRes = await notifier.handleTelegramCommand('42', '/vault adr-001');
    expect(vaultRes.ok).toBe(true);
    expect(vaultRes.replyText).toContain('Match for adr-001');

    const pauseRes = await notifier.handleTelegramCommand('42', '/pause @agent-qa');
    expect(pauseRes.ok).toBe(false);
    expect(pauseRes.decision).toBe('REQUIRE_APPROVAL');
    expect(evaluateGuard).toHaveBeenCalledTimes(3);
  });

  it('keeps KalinarDaemon cleanly in standby when TELEGRAM_BOT_TOKEN is unset', async () => {
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_BOT_TOKEN;

    const store = new KalinarSqliteStore({ inMemory: true });
    const bus = KalinarEventBus.getInstance();
    const daemon = new KalinarDaemon({ workspacePath: process.cwd() }, store, bus);

    await daemon.start();
    expect(daemon.getTelegramNotifier()).toBeNull();
    await daemon.stop();
    store.close();

    if (prevToken !== undefined) {
      process.env.TELEGRAM_BOT_TOKEN = prevToken;
    }
  });
});
