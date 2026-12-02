/**
 * KALINAR v2.3.0-phase3 — BEHAVIORAL TDD GATE
 * Covers:
 * 1. startTelegramPollingWithBackoff 409 Conflict retry without throwing
 * 2. formatPointerPayload emoji/diff stripping and max 2 [[Wikilinks]]
 * 3. Unauthorized chatId -> HARD_BLOCK + [FIREWALL_BLOCK]
 * 4. Rate limiter throttling 10 rapid alerts within 1500ms
 * 5. HUD synaptic-feed-stream rendering (#F87171 / #AA88FF), wikilink click -> openSecondBrainNoteReader, and 50-entry ring buffer cap
 * Strictly Zero Emojis
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  TelegramNotifier,
  formatPointerPayload,
  startTelegramPollingWithBackoff,
} from '../electron/daemon/TelegramNotifier.js';
import { useKalinarStore } from '../src/store/useKalinarStore.js';
import {
  RightSingularityColumn,
  SynapticFeedStream,
} from '../src/components/hud/RightSingularityColumn.js';
import type { DaemonServerPushAlert } from '../src/types/kalinar.js';

function findElementsBySlot(node: React.ReactNode, slot: string): React.ReactElement[] {
  const results: React.ReactElement[] = [];
  const walk = (item: React.ReactNode) => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      item.forEach(walk);
      return;
    }
    if (React.isValidElement(item)) {
      const props = item.props as Record<string, any>;
      if (props['data-slot'] === slot) {
        results.push(item);
      }
      if (props.children) {
        walk(props.children);
      }
    }
  };
  walk(node);
  return results;
}

describe('v2.3.0-phase3: Telegram Push Alerts, Store & Synaptic Feed HUD', () => {
  beforeEach(() => {
    useKalinarStore.getState().resetToStandby();
  });

  it('1. startTelegramPollingWithBackoff catches simulated 409 Conflict and retries without throwing', async () => {
    const warnings: string[] = [];
    const delays: number[] = [];
    let calls = 0;

    await expect(
      startTelegramPollingWithBackoff(
        async () => {
          calls += 1;
          if (calls <= 2) {
            const err = new Error('409 Conflict') as Error & { status: number };
            err.status = 409;
            throw err;
          }
        },
        {
          minDelayMs: 2000,
          maxDelayMs: 30000,
          maxRetries: 3,
          logger: (msg) => warnings.push(msg),
          sleep: async (ms) => {
            delays.push(ms);
          },
        }
      )
    ).resolves.toBeUndefined();

    expect(calls).toBe(3);
    expect(warnings).toEqual([
      '[Daemon][WARN] Telegram 409 conflict; backing off',
      '[Daemon][WARN] Telegram 409 conflict; backing off',
    ]);
    expect(delays).toEqual([2000, 4000]);
  });

  it('2. formatPointerPayload strips emojis and raw git diff blocks, enforces max 2 [[Wikilinks]]', () => {
    const emojiAlert: DaemonServerPushAlert = {
      id: 'fmt-1',
      timestamp: Date.now(),
      severity: 'INFO',
      category: 'CORTEX_INDEXED',
      badge: '[CORTEX_INDEXED]',
      title: `Indexed \uD83D\uDE80\ndiff --git a/foo.ts b/foo.ts\n@@ -1,2 +1,2 @@\n-old\n+new\nClean summary`,
      pointerPath: '02_PADROES/ADR-001.md',
      wikilinks: ['[[00_INDEX]]', '[[ADR-001]]'],
    };

    const output = formatPointerPayload(emojiAlert);
    expect(output).toContain('[CORTEX_INDEXED]');
    expect(output).toContain('Clean summary');
    expect(output).toContain('POINTER: 02_PADROES/ADR-001.md');
    expect(output).toContain('LINKS: [[00_INDEX]], [[ADR-001]]');
    expect(output).not.toContain('diff --git');
    expect(output).not.toContain('+new');
    expect(output).not.toContain('\uD83D\uDE80');
  });

  it('3. Unauthorized chatId returns HARD_BLOCK and emits [FIREWALL_BLOCK]', async () => {
    const emitted: DaemonServerPushAlert[] = [];
    const sendMessage = vi.fn(async () => {});

    const notifier = new TelegramNotifier({
      allowedChatIds: ['12345'],
      sendMessage,
      onEmitPushAlert: (alert) => emitted.push(alert),
    });

    const result = await notifier.handleTelegramCommand('99999', '/status');
    expect(result.ok).toBe(false);
    expect(result.decision).toBe('HARD_BLOCK');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].badge).toBe('[FIREWALL_BLOCK]');
    expect(emitted[0].severity).toBe('CRITICAL');
  });

  it('4. Rate limiter throttles 10 rapid alerts within minIntervalMs (1500ms)', async () => {
    let currentNow = 10000;
    const sendMessage = vi.fn(async () => {});
    const notifier = new TelegramNotifier({
      allowedChatIds: ['12345'],
      minIntervalMs: 1500,
      now: () => currentNow,
      sendMessage,
    });

    let delivered = 0;
    let throttled = 0;

    for (let i = 0; i < 10; i++) {
      currentNow += 100; // total span 1000ms < 1500ms
      const res = await notifier.notifyPushAlert({
        id: `rapid-${i}`,
        timestamp: currentNow,
        severity: 'INFO',
        category: 'TASK_COMPLETED',
        badge: '[TASK_OK]',
        title: `Rapid alert ${i}`,
        wikilinks: [],
      });
      delivered += res.deliveredCount;
      throttled += res.throttledCount;
    }

    expect(delivered).toBe(1);
    expect(throttled).toBe(9);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('5. HUD renders CRITICAL (#F87171) and INFO (#AA88FF) alerts, wikilink click triggers openSecondBrainNoteReader, and ring buffer caps at 50', () => {
    const emptyMarkup = renderToStaticMarkup(<RightSingularityColumn />);
    expect(emptyMarkup).toContain('data-slot="synaptic-feed-stream"');
    expect(emptyMarkup).toContain('[SYNAPTIC_FEED: IDLE]');

    // Push 65 alerts into the store and verify 50-entry cap (newest first)
    for (let i = 1; i <= 65; i++) {
      useKalinarStore.getState().pushDaemonAlert({
        id: `alert-${i}`,
        timestamp: 1000 + i,
        severity: i % 2 === 0 ? 'CRITICAL' : 'INFO',
        category: i % 2 === 0 ? 'CIRCUIT_BREAKER_TRIPPED' : 'TELEGRAM_DISPATCH',
        badge: i % 2 === 0 ? '[HALTED]' : '[TELEGRAM_DISPATCH]',
        title: `Alert message ${i}`,
        pointerPath: `src/file-${i}.ts`,
        wikilinks: ['[[00_INDEX]]', '[[zen-engine]]'],
      });
    }

    const alerts = useKalinarStore.getState().synapticFeedAlerts;
    expect(alerts).toHaveLength(50);
    expect(alerts[0].id).toBe('alert-65');
    expect(alerts[49].id).toBe('alert-16');

    const openSpy = vi.fn();
    const populatedMarkup = renderToStaticMarkup(
      <SynapticFeedStream alerts={alerts} onOpenNote={openSpy} />
    );
    expect(populatedMarkup).toContain('data-slot="synaptic-feed-stream"');
    expect(populatedMarkup).toContain('#F87171');
    expect(populatedMarkup).toContain('#AA88FF');
    expect(populatedMarkup).toContain('[HALTED]');
    expect(populatedMarkup).toContain('[TELEGRAM_DISPATCH]');
    expect(populatedMarkup).toContain('POINTER: src/file-65.ts');
    expect(populatedMarkup).toContain('[[00_INDEX]]');

    // Verify wikilink click invokes openSecondBrainNoteReader
    const tree = SynapticFeedStream({
      alerts: alerts.slice(0, 1),
      onOpenNote: openSpy,
    });
    const buttons = findElementsBySlot(tree, 'synaptic-feed-wikilink');
    expect(buttons).toHaveLength(2);
    (buttons[0].props as { onClick: () => void }).onClick();
    expect(openSpy).toHaveBeenCalledWith('00_INDEX', '[[00_INDEX]]');
  });
});
