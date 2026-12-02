/**
 * KALINAR EMBEDDED TELEGRAM NOTIFIER (v2.3.0-phase3a)
 * Pointer-over-Payload, Zero-Trust Allowed Chat Guard, Per-Chat Rate Limit & 409 Conflict Backoff
 * Strictly Zero Emojis (ASCII-only)
 */

import {
  DaemonServerPushAlert,
  DaemonServerPushAlertSchema,
  TelegramInlineCommandResult,
  TelegramInlineCommandResultSchema,
} from '../../src/types/kalinar.js';

export type TelegramSupportedCommand = '/status' | '/swarm' | '/vault' | '/pause';
export type TelegramGuardDecision = 'AUTO_ALLOW' | 'REQUIRE_APPROVAL' | 'HARD_BLOCK';

export interface TelegramBackoffOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  logger?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface TelegramGuardInput {
  command: TelegramSupportedCommand;
  arg: string;
  chatId: string;
  rawText: string;
}

export interface TelegramGuardVerdict {
  decision: TelegramGuardDecision;
  reason?: string;
}

export interface TelegramNotifierOptions {
  sendMessage: (chatId: string, text: string) => Promise<void>;
  allowedChatIds: ReadonlyArray<string | number>;
  evaluateGuard?: (
    input: TelegramGuardInput
  ) => TelegramGuardVerdict | Promise<TelegramGuardVerdict>;
  minIntervalMs?: number;
  onEmitPushAlert?: (alert: DaemonServerPushAlert) => void;
  getStatusSummary?: () => string | Promise<string>;
  getSwarmSummary?: () => string | Promise<string>;
  queryVault?: (query: string) => string | Promise<string>;
  pauseAgent?: (agentId: string) => string | Promise<string>;
  now?: () => number;
}

const DEFAULT_MIN_BACKOFF_MS = 2000;
const DEFAULT_MAX_BACKOFF_MS = 30000;
const DEFAULT_MIN_INTERVAL_MS = 1500;
const MAX_POINTER_PAYLOAD_CHARS = 600;
const MAX_TELEGRAM_REPLY_CHARS = 1200;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export function isTelegramConflictError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (
      record.status === 409 ||
      record.statusCode === 409 ||
      record.error_code === 409 ||
      record.code === 409 ||
      record.code === '409'
    ) {
      return true;
    }
    const response = record.response as Record<string, unknown> | undefined;
    if (response && (response.status === 409 || response.statusCode === 409)) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\b409\b/i.test(msg) || /conflict/i.test(msg);
}

/**
 * Strips non-ASCII characters (including all emojis) and raw git diff hunks.
 */
export function sanitizeAsciiPointerText(input: string): string {
  const withoutDiffLines = input
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trimStart();
      if (
        trimmed.startsWith('diff --git ') ||
        trimmed.startsWith('index ') ||
        trimmed.startsWith('@@ ') ||
        trimmed.startsWith('+++ ') ||
        trimmed.startsWith('--- ')
      ) {
        return false;
      }
      if (/^[+-](?!\s*\[)/.test(line) && line.length > 2 && !line.startsWith('---')) {
        return false;
      }
      return true;
    })
    .join('\n');

  let ascii = '';
  for (let i = 0; i < withoutDiffLines.length; i++) {
    const code = withoutDiffLines.charCodeAt(i);
    if (code === 10 || (code >= 32 && code <= 126)) {
      ascii += withoutDiffLines[i];
    }
  }
  return ascii.replace(/[ \t]{2,}/g, ' ').trim();
}

export function formatPointerPayload(alert: DaemonServerPushAlert): string {
  const parsed = DaemonServerPushAlertSchema.parse(alert);
  const cleanTitle = sanitizeAsciiPointerText(parsed.title).replace(/\n+/g, ' ');
  const cleanPointer = parsed.pointerPath
    ? sanitizeAsciiPointerText(parsed.pointerPath).replace(/\n+/g, ' ')
    : 'none';
  const cleanLinks = parsed.wikilinks
    .slice(0, 2)
    .map((w) => sanitizeAsciiPointerText(w))
    .filter((w) => /^\[\[[^\]]+\]\]$/.test(w));

  const linksLine = cleanLinks.length > 0 ? cleanLinks.join(', ') : 'none';
  const formatted = `${parsed.badge} ${cleanTitle}\nPOINTER: ${cleanPointer || 'none'}\nLINKS: ${linksLine}`;

  if (formatted.length <= MAX_POINTER_PAYLOAD_CHARS) {
    return formatted;
  }
  return `${formatted.slice(0, MAX_POINTER_PAYLOAD_CHARS - 3)}...`;
}

/**
 * Resilient Telegram polling wrapper that catches 409 Conflict errors,
 * logs "[Daemon][WARN] Telegram 409 conflict; backing off", and retries with
 * exponential backoff (2000ms -> 30000ms) without crashing Electron/KalinarDaemon.
 */
export async function startTelegramPollingWithBackoff(
  startFn: () => Promise<void>,
  opts: TelegramBackoffOptions = {}
): Promise<void> {
  const minDelayMs = opts.minDelayMs ?? DEFAULT_MIN_BACKOFF_MS;
  const maxDelayMs = opts.maxDelayMs ?? DEFAULT_MAX_BACKOFF_MS;
  const maxRetries = opts.maxRetries ?? Number.POSITIVE_INFINITY;
  const logger = opts.logger ?? ((msg: string) => console.warn(msg));
  const sleep = opts.sleep ?? defaultSleep;

  let attempt = 0;

  while (!opts.signal?.aborted) {
    try {
      await startFn();
      return;
    } catch (err) {
      if (opts.signal?.aborted) {
        return;
      }

      if (isTelegramConflictError(err)) {
        logger('[Daemon][WARN] Telegram 409 conflict; backing off');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        logger(`[Daemon][WARN] Telegram polling error; backing off: ${sanitizeAsciiPointerText(msg)}`);
      }

      if (attempt >= maxRetries) {
        return;
      }

      const delay = Math.min(maxDelayMs, minDelayMs * Math.pow(2, attempt));
      attempt += 1;
      await sleep(delay);
    }
  }
}

export class TelegramNotifier {
  private sendMessage: (chatId: string, text: string) => Promise<void>;
  private allowedChatIds: Set<string>;
  private evaluateGuard?: (
    input: TelegramGuardInput
  ) => TelegramGuardVerdict | Promise<TelegramGuardVerdict>;
  private minIntervalMs: number;
  private onEmitPushAlert?: (alert: DaemonServerPushAlert) => void;
  private getStatusSummary: () => string | Promise<string>;
  private getSwarmSummary: () => string | Promise<string>;
  private queryVault: (query: string) => string | Promise<string>;
  private pauseAgent: (agentId: string) => string | Promise<string>;
  private now: () => number;
  private lastSentAtByChat: Map<string, number> = new Map();
  private alertSeq = 0;

  constructor(options: TelegramNotifierOptions) {
    this.sendMessage = options.sendMessage;
    this.allowedChatIds = new Set(
      options.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)
    );
    this.evaluateGuard = options.evaluateGuard;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.onEmitPushAlert = options.onEmitPushAlert;
    this.getStatusSummary =
      options.getStatusSummary ?? (() => '[TASK_OK] Daemon online in standby.');
    this.getSwarmSummary =
      options.getSwarmSummary ?? (() => '[TASK_OK] Swarm summary unavailable.');
    this.queryVault =
      options.queryVault ?? ((q) => `[CORTEX_INDEXED] Vault query: ${q || 'all'}`);
    this.pauseAgent =
      options.pauseAgent ?? ((agentId) => `[HALTED] Pause requested for ${agentId || 'none'}`);
    this.now = options.now ?? (() => Date.now());
  }

  private nextAlertId(prefix: string): string {
    this.alertSeq += 1;
    return `${prefix}-${this.now()}-${this.alertSeq}`;
  }

  private emitAlert(alert: DaemonServerPushAlert): void {
    const parsed = DaemonServerPushAlertSchema.safeParse(alert);
    if (parsed.success && this.onEmitPushAlert) {
      this.onEmitPushAlert(parsed.data);
    }
  }

  public isChatAllowed(chatId: string | number): boolean {
    const normalized = String(chatId).trim();
    return normalized.length > 0 && this.allowedChatIds.has(normalized);
  }

  public async sendOutboundMessage(
    chatId: string | number,
    rawText: string
  ): Promise<{ sent: boolean; throttled: boolean; blocked: boolean }> {
    const normalizedChatId = String(chatId).trim();
    if (!this.isChatAllowed(normalizedChatId)) {
      this.emitAlert({
        id: this.nextAlertId('fw-block'),
        timestamp: this.now(),
        severity: 'CRITICAL',
        category: 'FIREWALL_BLOCKED',
        badge: '[FIREWALL_BLOCK]',
        title: `Blocked outbound Telegram send to unauthorized chat ${normalizedChatId || 'unknown'}`,
        wikilinks: ['[[ADR-001-Seguranca-Sessao-Server-Side-Auth]]'],
      });
      return { sent: false, throttled: false, blocked: true };
    }

    const currentNow = this.now();
    const lastSent = this.lastSentAtByChat.get(normalizedChatId);
    if (lastSent !== undefined && currentNow - lastSent < this.minIntervalMs) {
      return { sent: false, throttled: true, blocked: false };
    }

    const cleanText = sanitizeAsciiPointerText(rawText).slice(0, MAX_TELEGRAM_REPLY_CHARS);
    this.lastSentAtByChat.set(normalizedChatId, currentNow);
    await this.sendMessage(normalizedChatId, cleanText);
    return { sent: true, throttled: false, blocked: false };
  }

  public async notifyPushAlert(
    alert: DaemonServerPushAlert,
    targetChatIds?: ReadonlyArray<string | number>
  ): Promise<{ deliveredCount: number; throttledCount: number }> {
    const payload = formatPointerPayload(alert);
    const recipients = targetChatIds
      ? targetChatIds.map((id) => String(id).trim())
      : Array.from(this.allowedChatIds);

    let deliveredCount = 0;
    let throttledCount = 0;

    for (const chatId of recipients) {
      const result = await this.sendOutboundMessage(chatId, payload);
      if (result.sent) {
        deliveredCount += 1;
      } else if (result.throttled) {
        throttledCount += 1;
      }
    }

    return { deliveredCount, throttledCount };
  }

  private parseCommand(rawText: string): {
    command: TelegramSupportedCommand | null;
    arg: string;
  } {
    const trimmed = sanitizeAsciiPointerText(rawText).trim();
    if (!trimmed.startsWith('/')) {
      return { command: null, arg: '' };
    }
    const spaceIdx = trimmed.indexOf(' ');
    const head = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
    const baseCommand = head.split('@')[0];
    const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

    if (
      baseCommand === '/status' ||
      baseCommand === '/swarm' ||
      baseCommand === '/vault' ||
      baseCommand === '/pause'
    ) {
      return { command: baseCommand, arg };
    }
    return { command: null, arg };
  }

  public async handleTelegramCommand(
    chatId: string | number,
    rawText: string
  ): Promise<TelegramInlineCommandResult> {
    const normalizedChatId = String(chatId).trim();
    const { command, arg } = this.parseCommand(rawText);
    const resolvedCommand: TelegramSupportedCommand = command ?? '/status';

    if (!this.isChatAllowed(normalizedChatId)) {
      this.emitAlert({
        id: this.nextAlertId('tg-fw-block'),
        timestamp: this.now(),
        severity: 'CRITICAL',
        category: 'FIREWALL_BLOCKED',
        badge: '[FIREWALL_BLOCK]',
        title: `Unauthorized Telegram command from chat ${normalizedChatId || 'unknown'}`,
        wikilinks: ['[[ADR-001-Seguranca-Sessao-Server-Side-Auth]]'],
      });
      return TelegramInlineCommandResultSchema.parse({
        ok: false,
        command: resolvedCommand,
        decision: 'HARD_BLOCK',
        replyText: '[FIREWALL_BLOCK] Unauthorized chatId.',
      });
    }

    if (!command) {
      return TelegramInlineCommandResultSchema.parse({
        ok: false,
        command: '/status',
        decision: 'HARD_BLOCK',
        replyText: '[FIREWALL_BLOCK] Unsupported Telegram command.',
      });
    }

    const guardVerdict: TelegramGuardVerdict = this.evaluateGuard
      ? await this.evaluateGuard({
          command,
          arg,
          chatId: normalizedChatId,
          rawText,
        })
      : { decision: 'AUTO_ALLOW' };

    if (guardVerdict.decision === 'HARD_BLOCK') {
      const reason = sanitizeAsciiPointerText(guardVerdict.reason || 'Blocked by ZenFirewall');
      this.emitAlert({
        id: this.nextAlertId('tg-guard-block'),
        timestamp: this.now(),
        severity: 'CRITICAL',
        category: 'FIREWALL_BLOCKED',
        badge: '[FIREWALL_BLOCK]',
        title: `Telegram ${command} blocked: ${reason}`.slice(0, 120),
        wikilinks: [],
        agentId: command === '/pause' && arg ? arg : undefined,
      });
      const replyText = `[FIREWALL_BLOCK] ${reason}`.slice(0, MAX_TELEGRAM_REPLY_CHARS);
      await this.sendOutboundMessage(normalizedChatId, replyText);
      return TelegramInlineCommandResultSchema.parse({
        ok: false,
        command,
        decision: 'HARD_BLOCK',
        replyText,
      });
    }

    if (guardVerdict.decision === 'REQUIRE_APPROVAL') {
      const reason = sanitizeAsciiPointerText(
        guardVerdict.reason || 'Operator approval required'
      );
      this.emitAlert({
        id: this.nextAlertId('tg-dispatch-approval'),
        timestamp: this.now(),
        severity: 'WARN',
        category: 'TELEGRAM_DISPATCH',
        badge: '[TELEGRAM_DISPATCH]',
        title: `Telegram ${command} requires approval`.slice(0, 120),
        wikilinks: [],
        agentId: command === '/pause' && arg ? arg : undefined,
      });
      const replyText = `[WARN] ${command} requires approval: ${reason}`.slice(
        0,
        MAX_TELEGRAM_REPLY_CHARS
      );
      await this.sendOutboundMessage(normalizedChatId, replyText);
      return TelegramInlineCommandResultSchema.parse({
        ok: false,
        command,
        decision: 'REQUIRE_APPROVAL',
        replyText,
      });
    }

    let rawReply = '';
    if (command === '/status') {
      rawReply = await this.getStatusSummary();
    } else if (command === '/swarm') {
      rawReply = await this.getSwarmSummary();
    } else if (command === '/vault') {
      rawReply = await this.queryVault(arg);
    } else if (command === '/pause') {
      rawReply = await this.pauseAgent(arg);
    }

    const replyText = sanitizeAsciiPointerText(rawReply).slice(0, MAX_TELEGRAM_REPLY_CHARS) || '[OK]';
    await this.sendOutboundMessage(normalizedChatId, replyText);

    this.emitAlert({
      id: this.nextAlertId('tg-dispatch'),
      timestamp: this.now(),
      severity: 'INFO',
      category: 'TELEGRAM_DISPATCH',
      badge: '[TELEGRAM_DISPATCH]',
      title: `Telegram ${command} dispatched for chat ${normalizedChatId}`.slice(0, 120),
      agentId: command === '/pause' && arg ? arg : undefined,
      wikilinks: command === '/vault' ? ['[[00_INDEX]]'] : [],
    });

    return TelegramInlineCommandResultSchema.parse({
      ok: true,
      command,
      decision: 'AUTO_ALLOW',
      replyText,
    });
  }
}
