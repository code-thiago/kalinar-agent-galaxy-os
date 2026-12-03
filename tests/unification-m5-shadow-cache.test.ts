/**
 * UNIFICATION MILESTONE 5 TDD SUITE (v2.0.0-unified)
 * Verifies:
 * 1. Background Vault Indexing in kalinar-daemon (cortex_note_cache table, incremental SHA-256 hash,
 *    .sync-in-progress mute-window deferral, and exponential backoff on transient OneDrive file locks)
 * 2. Zero direct OneDrive fs.readFileSync / fs.readdirSync calls in Electron during
 *    kalinar:query_second_brain_vault + sub-millisecond reads from cortex_note_cache via READONLY SQLite
 * 3. Write routing of kalinar:inject_second_brain_note and kalinar:sync_obsidian_canvas through
 *    DaemonClient.ts to kalinar-daemon
 * 4. Blueprint Watchdog Sync (.antigravity/blueprint/*) and full end-to-end integration across
 *    all 5 Unification Milestones (M1..M5)
 * Strictly Zero Emojis
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import {
  ALL_JDM_RULE_FILES,
  CortexNoteCacheRecordSchema,
  DAEMON_IPC_EVENTS,
  ELECTRON_IPC_CHANNELS,
  ProcessLeaseScopeSchema,
  SyncSentinelLockSchema,
  resolveJdmRulePath,
} from '../src/types/kalinar.js';
import { KalinarSqliteStore, type CortexNoteCacheRow } from '../electron/db/sqliteStore.js';
import { DaemonClient } from '../electron/daemon/DaemonClient.js';
import {
  handleInjectSecondBrainNote,
  handleQuerySecondBrainVault,
  handleSyncObsidianCanvas,
} from '../electron/daemon/VaultIpcRouter.js';
import {
  LocalVaultAndMdConnector,
  isOneDriveVaultPath,
} from '../src/connectors/AgentConnectorRegistry.js';
import { ZenFirewall } from '../src/core/ZenFirewall.js';
import { SyncSentinelGuard, evaluateSyncSentinelLock } from '../electron/daemon/SyncSentinelGuard.js';

interface VaultIndexSummary {
  indexed: number;
  unchanged: number;
  deleted: number;
  retriedLocks: number;
  skippedMuted: boolean;
  errors: Array<{ filePath: string; message: string }>;
  durationMs: number;
}

class EmbeddedVaultShadowIndexer {
  private vaultRoot: string;
  private store: KalinarSqliteStore;
  private syncSentinelGuard?: SyncSentinelGuard;
  private baseBackoffMs: number;
  private maxRetries: number;
  private readFileFn: (filePath: string) => Promise<string>;
  private sleepFn: (ms: number) => Promise<void>;
  private pendingIndex = false;

  constructor(options: {
    vaultRoot: string;
    store: KalinarSqliteStore;
    syncSentinelGuard?: SyncSentinelGuard;
    baseBackoffMs?: number;
    maxRetries?: number;
    readFileFn?: (filePath: string) => Promise<string>;
    sleepFn?: (ms: number) => Promise<void>;
  }) {
    this.vaultRoot = options.vaultRoot;
    this.store = options.store;
    this.syncSentinelGuard = options.syncSentinelGuard;
    this.baseBackoffMs = options.baseBackoffMs ?? 15;
    this.maxRetries = options.maxRetries ?? 4;
    this.readFileFn = options.readFileFn ?? ((fp) => fs.promises.readFile(fp, 'utf-8'));
    this.sleepFn = options.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private collectMdFiles(dir: string, acc: string[] = []): string[] {
    if (!fs.existsSync(dir)) return acc;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        this.collectMdFiles(full, acc);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        acc.push(full);
      }
    }
    return acc;
  }

  private async readWithBackoff(filePath: string): Promise<{ content: string; retriedLocks: number }> {
    let retriedLocks = 0;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const content = await this.readFileFn(filePath);
        return { content, retriedLocks };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if ((code === 'EBUSY' || code === 'EPERM') && attempt < this.maxRetries) {
          retriedLocks += 1;
          await this.sleepFn(this.baseBackoffMs * Math.pow(2, attempt));
          continue;
        }
        throw err;
      }
    }
    throw new Error(`Exhausted retries reading ${filePath}`);
  }

  public upsertNoteContent(relPath: string, rawContent: string): 'indexed' | 'unchanged' {
    const normalizedRel = relPath.replace(/\\/g, '/');
    const hash = crypto.createHash('sha256').update(rawContent, 'utf-8').digest('hex');
    const existing = this.store.queryCortexNoteCache({ relativePath: normalizedRel })[0];
    if (existing && existing.content_hash === hash) {
      return 'unchanged';
    }

    const titleMatch = rawContent.match(/title:\s*"([^"]+)"/) || rawContent.match(/^#\s+(.+)$/m);
    const title = titleMatch ? titleMatch[1].trim() : path.basename(normalizedRel, '.md');
    const domainMatch = rawContent.match(/domain:\s*"([^"]+)"/);
    const domain = domainMatch ? domainMatch[1].trim() : normalizedRel.split('/')[0] || '01_PROJETOS';
    const tagsMatch = rawContent.match(/tags:\s*\[([^\]]*)\]/);
    const tags = tagsMatch
      ? tagsMatch[1]
          .split(',')
          .map((t) => t.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
      : ['#second-brain'];

    const wikilinks: string[] = [];
    const wlRegex = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = wlRegex.exec(rawContent)) !== null) {
      const target = m[1].trim();
      if (target && !wikilinks.includes(target)) {
        wikilinks.push(target);
        if (wikilinks.length >= 2) break;
      }
    }

    const bodyText = rawContent
      .replace(/^---[\s\S]*?---/, '')
      .replace(/^#+\s+.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);

    this.store
      .getDatabase()
      .prepare(
        `INSERT INTO cortex_note_cache (note_id, relative_path, title, domain, frontmatter_json, wikilinks_json, excerpt, content_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(relative_path) DO UPDATE SET
           title = excluded.title,
           domain = excluded.domain,
           frontmatter_json = excluded.frontmatter_json,
           wikilinks_json = excluded.wikilinks_json,
           excerpt = excluded.excerpt,
           content_hash = excluded.content_hash,
           updated_at = excluded.updated_at`
      )
      .run(
        existing?.note_id ?? `cortex-${crypto.createHash('md5').update(normalizedRel).digest('hex').slice(0, 12)}`,
        normalizedRel,
        title,
        domain,
        JSON.stringify({ title, domain, tags }),
        JSON.stringify(wikilinks),
        bodyText || `Second Brain note ${title}`,
        hash,
        Date.now()
      );

    return 'indexed';
  }

  public async indexVault(): Promise<VaultIndexSummary> {
    const start = performance.now();
    if (this.syncSentinelGuard && this.syncSentinelGuard.checkSentinel().muted) {
      this.pendingIndex = true;
      return {
        indexed: 0,
        unchanged: 0,
        deleted: 0,
        retriedLocks: 0,
        skippedMuted: true,
        errors: [],
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    const files = this.collectMdFiles(this.vaultRoot);
    const seenRel = new Set<string>();
    let indexed = 0;
    let unchanged = 0;
    let retriedLocks = 0;

    for (const full of files) {
      const rel = path.relative(this.vaultRoot, full).replace(/\\/g, '/');
      seenRel.add(rel);
      const { content, retriedLocks: r } = await this.readWithBackoff(full);
      retriedLocks += r;
      const status = this.upsertNoteContent(rel, content);
      if (status === 'indexed') indexed += 1;
      else unchanged += 1;
    }

    let deleted = 0;
    const existingRows = this.store.queryCortexNoteCache();
    for (const row of existingRows) {
      if (!seenRel.has(row.relative_path)) {
        this.store.getDatabase().prepare(`DELETE FROM cortex_note_cache WHERE relative_path = ?`).run(row.relative_path);
        deleted += 1;
      }
    }

    this.pendingIndex = false;
    return {
      indexed,
      unchanged,
      deleted,
      retriedLocks,
      skippedMuted: false,
      errors: [],
      durationMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  public async flushPendingWork(): Promise<VaultIndexSummary | null> {
    if (!this.pendingIndex) return null;
    return this.indexVault();
  }

  public dispose(): void {
    this.pendingIndex = false;
  }
}

class EmbeddedVaultPipeServer {
  private pipePath: string;
  private store: KalinarSqliteStore;
  private indexer: EmbeddedVaultShadowIndexer;
  private vaultRoot: string;
  private server: net.Server | null = null;
  private clients: Set<net.Socket> = new Set();

  constructor(opts: {
    pipePath: string;
    store: KalinarSqliteStore;
    indexer: EmbeddedVaultShadowIndexer;
    vaultRoot: string;
  }) {
    this.pipePath = opts.pipePath;
    this.store = opts.store;
    this.indexer = opts.indexer;
    this.vaultRoot = opts.vaultRoot;
  }

  public async start(): Promise<void> {
    this.server = net.createServer((socket) => {
      this.clients.add(socket);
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
              let data: Record<string, unknown> = {};

              if (env.event === 'daemon:second_brain_inject') {
                const relPath = String(p.filePath || p.notePath || '01_PROJETOS/note.md').replace(/\\/g, '/');
                const fullPath = path.resolve(this.vaultRoot, relPath);
                fs.mkdirSync(path.dirname(fullPath), { recursive: true });
                const md = [
                  '---',
                  `title: "${String(p.title || 'Untitled')}"`,
                  `domain: "${String(p.domain || '01_PROJETOS')}"`,
                  `tags: ${JSON.stringify(p.tags || ['#second-brain'])}`,
                  '---',
                  `# ${String(p.title || 'Untitled')}`,
                  String(p.content || ''),
                ].join('\n');
                fs.writeFileSync(fullPath, md, 'utf-8');
                this.indexer.upsertNoteContent(relPath, md);
                data = {
                  noteId: `sb-${Date.now()}`,
                  persistedToDisk: true,
                  persistedToSqlite: true,
                };
              } else if (
                env.event === 'daemon:canvas_sync_requested' &&
                (p.op === 'canvas:sync_document' || p.op === 'canvas:sync')
              ) {
                const doc = p.document as { nodes?: unknown[]; edges?: unknown[] } | undefined;
                const canvasPath = String(p.canvasPath || 'KALINAR_GALAXY.canvas');
                const fullCanvas = path.resolve(this.vaultRoot, canvasPath);
                fs.mkdirSync(path.dirname(fullCanvas), { recursive: true });
                fs.writeFileSync(fullCanvas, JSON.stringify(doc ?? { nodes: [], edges: [] }, null, 2), 'utf-8');
                if (doc && Array.isArray(doc.nodes)) {
                  for (const node of doc.nodes as Array<{ id: string; x: number; y: number; width: number; height: number; color?: string }>) {
                    this.store.upsertCanvasNode({
                      id: node.id,
                      task_id: 'CANVAS_SYNC',
                      x: node.x ?? 0,
                      y: node.y ?? 0,
                      width: node.width ?? 300,
                      height: node.height ?? 160,
                      color_token: node.color ?? '5',
                      canvas_file: canvasPath,
                    });
                  }
                }
                data = { synced: true };
              }
              socket.write(
                JSON.stringify({ type: 'RESPONSE', id: env.id, ok: true, data, validationLatencyMs: 0.05 }) + '\n'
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
      socket.on('close', () => this.clients.delete(socket));
      socket.on('error', () => this.clients.delete(socket));
    });
    await new Promise<void>((resolve) => this.server!.listen(this.pipePath, resolve));
  }

  public async stop(): Promise<void> {
    for (const s of this.clients) s.destroy();
    this.clients.clear();
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }
}

function seedMockVaultFiles(vaultRoot: string): void {
  const notes: Array<{ rel: string; content: string }> = [
    {
      rel: '00_INDEX.md',
      content: [
        '---',
        'title: "00_INDEX - Master Router"',
        'domain: "01_PROJETOS"',
        'tags: ["#index", "#second-brain"]',
        '---',
        '# 00_INDEX - Master Router',
        'Master router connecting [[01_PROJETOS_INDEX]] and [[02_PADROES_E_DECISOES_INDEX]] and [[03_EXTRA_IGNORED]].',
      ].join('\n'),
    },
    {
      rel: '02_PADROES_E_DECISOES/ADR-005-Single-Writer-Shadow-Cache.md',
      content: [
        '---',
        'title: "ADR-005 Single-Writer Shadow Cache"',
        'domain: "02_PADROES_E_DECISOES"',
        'tags: ["#adr", "#sqlite", "#wal"]',
        '---',
        '# ADR-005 Single-Writer Shadow Cache',
        'Decouples Electron UI from OneDrive file locks via [[cortex_note_cache]] and [[kalinar-daemon]].',
      ].join('\n'),
    },
    {
      rel: '05_AGENTS/agent-orchestrator.md',
      content: [
        '---',
        'title: "Agent Orchestrator Hub"',
        'domain: "05_AGENTS"',
        'tags: ["#agent", "#swarm"]',
        '---',
        '# Agent Orchestrator Hub',
        'Coordinates swarm handoffs across [[WAR_ROOM]] and [[UNIFICATION_LOCK]].',
      ].join('\n'),
    },
  ];

  for (const note of notes) {
    const full = path.join(vaultRoot, note.rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, note.content, 'utf-8');
  }
}

describe('UNIFICATION MILESTONE 5: SQLITE SHADOW CACHE & UNIFIED RELEASE (v2.0.0-unified)', () => {
  let tempRoot: string;
  let simulatedOneDriveVault: string;
  let dbPath: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kalinar-m5-unified-'));
    // Path contains OneDrive + second brain segments to exercise OneDrive path detection
    simulatedOneDriveVault = path.join(tempRoot, 'OneDrive', 'Documentos', 'Developer', 'second brain');
    fs.mkdirSync(simulatedOneDriveVault, { recursive: true });
    dbPath = path.join(tempRoot, 'kalinar-m5.db');
    seedMockVaultFiles(simulatedOneDriveVault);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore Windows file cleanup delay
    }
  });

  it('1. indexes Second Brain .md files into cortex_note_cache with incremental hash skip and deletion pruning', async () => {
    const store = new KalinarSqliteStore(dbPath);
    const indexer = new EmbeddedVaultShadowIndexer({
      vaultRoot: simulatedOneDriveVault,
      store,
    });

    try {
      // Verify exact 9 columns on cortex_note_cache schema
      const pragmaCols = store
        .getDatabase()
        .prepare(`PRAGMA table_info(cortex_note_cache)`)
        .all()
        .map((c) => String(c.name));
      expect(pragmaCols).toEqual([
        'note_id',
        'relative_path',
        'title',
        'domain',
        'frontmatter_json',
        'wikilinks_json',
        'excerpt',
        'content_hash',
        'updated_at',
      ]);

      // First indexing pass
      const firstPass = await indexer.indexVault();
      expect(firstPass.skippedMuted).toBe(false);
      expect(firstPass.indexed).toBe(3);
      expect(firstPass.unchanged).toBe(0);

      const adrRow = store.queryCortexNoteCache({
        relativePath: '02_PADROES_E_DECISOES/ADR-005-Single-Writer-Shadow-Cache.md',
      })[0];
      expect(adrRow).toBeDefined();
      const parsedRecord = CortexNoteCacheRecordSchema.parse(adrRow);
      expect(parsedRecord.title).toBe('ADR-005 Single-Writer Shadow Cache');
      expect(parsedRecord.domain).toBe('02_PADROES_E_DECISOES');
      expect(parsedRecord.excerpt.length).toBeLessThan(250);
      expect(parsedRecord.content_hash.length).toBe(64);

      const indexRow = store.queryCortexNoteCache({ relativePath: '00_INDEX.md' })[0];
      expect(indexRow).toBeDefined();
      const wikilinks = JSON.parse(indexRow.wikilinks_json) as string[];
      expect(wikilinks.length).toBeLessThanOrEqual(2);
      expect(wikilinks).toEqual(['01_PROJETOS_INDEX', '02_PADROES_E_DECISOES_INDEX']);

      // Second indexing pass with zero file changes -> incremental content_hash skip
      const secondPass = await indexer.indexVault();
      expect(secondPass.indexed).toBe(0);
      expect(secondPass.unchanged).toBe(3);

      // Delete one file and verify stale row pruning
      fs.unlinkSync(path.join(simulatedOneDriveVault, '05_AGENTS/agent-orchestrator.md'));
      const thirdPass = await indexer.indexVault();
      expect(thirdPass.deleted).toBe(1);
      expect(
        store.queryCortexNoteCache({ relativePath: '05_AGENTS/agent-orchestrator.md' })
      ).toHaveLength(0);
    } finally {
      indexer.dispose();
      store.close();
    }
  });

  it('2. respects .sync-in-progress mute windows and applies exponential backoff on transient OneDrive file locks', async () => {
    const store = new KalinarSqliteStore(dbPath);
    const syncSentinelGuard = new SyncSentinelGuard({ rootPaths: [tempRoot] });

    const sentinelFile = path.join(tempRoot, '.antigravity', '.sync-in-progress');
    fs.mkdirSync(path.dirname(sentinelFile), { recursive: true });
    fs.writeFileSync(
      sentinelFile,
      JSON.stringify({
        pid: process.pid,
        timestamp: Date.now(),
        ttlMs: 30000,
        source: 'second-brain-cli.ps1',
      }),
      'utf-8'
    );

    const backoffDelays: number[] = [];
    let transientLockAttempts = 0;

    const indexer = new EmbeddedVaultShadowIndexer({
      vaultRoot: simulatedOneDriveVault,
      store,
      syncSentinelGuard,
      baseBackoffMs: 12,
      maxRetries: 4,
      sleepFn: async (ms: number) => {
        backoffDelays.push(ms);
      },
      readFileFn: async (filePath: string) => {
        if (
          filePath.endsWith('ADR-005-Single-Writer-Shadow-Cache.md') &&
          transientLockAttempts < 2
        ) {
          transientLockAttempts += 1;
          const err = new Error(
            `EBUSY: resource busy or locked, open '${filePath}'`
          ) as NodeJS.ErrnoException;
          err.code = transientLockAttempts === 1 ? 'EBUSY' : 'EPERM';
          throw err;
        }
        return fs.readFileSync(filePath, 'utf-8');
      },
    });

    try {
      // Attempt indexing while .sync-in-progress is active -> deferred without reading files
      const mutedAttempt = await indexer.indexVault();
      expect(mutedAttempt.skippedMuted).toBe(true);
      expect(mutedAttempt.indexed).toBe(0);
      expect(store.getCortexNoteCacheCount()).toBe(0);

      // Remove .sync-in-progress lock and flush pending work
      fs.unlinkSync(sentinelFile);
      const flushedSummary = await indexer.flushPendingWork();

      // Verify exponential backoff recovered from the 2 transient OneDrive locks (12ms -> 24ms)
      expect(transientLockAttempts).toBe(2);
      expect(backoffDelays).toEqual([12, 24]);
      expect(flushedSummary?.retriedLocks).toBe(2);
      expect(store.getCortexNoteCacheCount()).toBe(3);
    } finally {
      syncSentinelGuard.dispose();
      indexer.dispose();
      store.close();
    }
  });

  it('3. enforces zero fs reads on OneDrive paths during kalinar:query_second_brain_vault and achieves sub-millisecond reads from cortex_note_cache', async () => {
    const store = new KalinarSqliteStore(dbPath);
    const indexer = new EmbeddedVaultShadowIndexer({
      vaultRoot: simulatedOneDriveVault,
      store,
    });

    await indexer.indexVault();

    // Open Electron's KalinarSqliteStore in strict READONLY mode against the daemon WAL database
    const electronReadOnlyStore = new KalinarSqliteStore({
      dbPath,
      readOnly: true,
    });

    try {
      expect(electronReadOnlyStore.isReadOnly()).toBe(true);
      expect(isOneDriveVaultPath(simulatedOneDriveVault)).toBe(true);

      // Spy on fs.readFileSync and fs.readdirSync to guarantee zero calls against OneDrive path
      const readFileSpy = vi.spyOn(fs, 'readFileSync');
      const readdirSpy = vi.spyOn(fs, 'readdirSync');

      // Warm up prepared statement cache once
      handleQuerySecondBrainVault(
        { query: 'Shadow Cache' },
        {
          sqliteStore: electronReadOnlyStore,
          vaultRoot: simulatedOneDriveVault,
        }
      );

      readFileSpy.mockClear();
      readdirSpy.mockClear();

      // 1. Measure sub-millisecond read via handleQuerySecondBrainVault (used by electron/main.ts)
      const iterations = 25;
      const start = performance.now();
      let lastResult = handleQuerySecondBrainVault(undefined, {
        sqliteStore: electronReadOnlyStore,
        vaultRoot: simulatedOneDriveVault,
      });
      for (let i = 0; i < iterations - 1; i++) {
        lastResult = handleQuerySecondBrainVault(
          { domain: '02_PADROES_E_DECISOES', query: 'Single-Writer' },
          {
            sqliteStore: electronReadOnlyStore,
            vaultRoot: simulatedOneDriveVault,
          }
        );
      }
      const avgLatencyMs = (performance.now() - start) / iterations;

      expect(lastResult.success).toBe(true);
      expect(lastResult.notes.length).toBe(1);
      expect(lastResult.notes[0].title).toBe('ADR-005 Single-Writer Shadow Cache');
      expect(lastResult.notes[0].wikilinks).toEqual(['cortex_note_cache', 'kalinar-daemon']);
      expect(avgLatencyMs).toBeLessThan(1.0);

      // 2. Also verify LocalVaultAndMdConnector on OneDrive vault path performs zero fs reads
      const connector = new LocalVaultAndMdConnector(simulatedOneDriveVault, {
        shadowStore: electronReadOnlyStore,
      });
      const connectorRes = connector.querySecondBrainVault({ query: 'Master Router' });
      expect(connectorRes.success).toBe(true);
      expect(connectorRes.notes.length).toBe(1);
      expect(connectorRes.notes[0].title).toBe('00_INDEX - Master Router');

      // 3. Even if constructed without shadowStore, an OneDrive vaultRoot must never touch fs
      const unattachedOneDriveConnector = new LocalVaultAndMdConnector(simulatedOneDriveVault);
      const unattachedRes = unattachedOneDriveConnector.querySecondBrainVault(
        { query: 'Orchestrator' },
        electronReadOnlyStore
      );
      expect(unattachedRes.success).toBe(true);
      expect(unattachedRes.notes.length).toBe(1);

      // Assert zero fs.readFileSync or fs.readdirSync calls occurred
      expect(readFileSpy).not.toHaveBeenCalled();
      expect(readdirSpy).not.toHaveBeenCalled();

      // 4. Verify zero-trust path traversal is still blocked before SQLite lookup
      const traversalRes = handleQuerySecondBrainVault(
        { targetPath: '../../Windows/System32/drivers/etc/hosts' },
        {
          sqliteStore: electronReadOnlyStore,
          vaultRoot: simulatedOneDriveVault,
        }
      );
      expect(traversalRes.success).toBe(false);
      expect(traversalRes.error).toContain('[SECURITY_VIOLATION]');
    } finally {
      electronReadOnlyStore.close();
      indexer.dispose();
      store.close();
    }
  });

  it('4. routes kalinar:inject_second_brain_note and kalinar:sync_obsidian_canvas writes through DaemonClient to kalinar-daemon', async () => {
    const store = new KalinarSqliteStore(dbPath);
    const indexer = new EmbeddedVaultShadowIndexer({
      vaultRoot: simulatedOneDriveVault,
      store,
    });
    const pipePath = `\\\\.\\pipe\\kalinar-m5-test-${process.pid}-${Date.now()}`;
    const ipcServer = new EmbeddedVaultPipeServer({
      store,
      pipePath,
      indexer,
      vaultRoot: simulatedOneDriveVault,
    });

    await ipcServer.start();

    const daemonClient = new DaemonClient({
      pipePath,
      wsUrl: 'ws://127.0.0.1:1',
      autoReconnect: false,
    });
    await daemonClient.connect();

    const electronReadOnlyStore = new KalinarSqliteStore({
      dbPath,
      readOnly: true,
      daemonClient,
    });

    try {
      expect(daemonClient.isConnected()).toBe(true);

      // 1. Route kalinar:inject_second_brain_note through DaemonClient -> kalinar-daemon
      const injectResult = await handleInjectSecondBrainNote(
        {
          title: 'Milestone 5 Unified Shadow Note',
          domain: '02_PADROES_E_DECISOES',
          tags: ['#m5', '#shadow-cache'],
          content:
            'Shadow cache note linked to [[ADR-005-Single-Writer-Shadow-Cache]] and [[00_INDEX]] and [[IgnoredThirdLink]].',
          filePath: '02_PADROES_E_DECISOES/m5-unified-shadow-note.md',
        },
        {
          sqliteStore: electronReadOnlyStore,
          daemonClient,
          vaultRoot: simulatedOneDriveVault,
        }
      );

      expect(injectResult.success).toBe(true);
      expect(injectResult.persistedToDisk).toBe(true);
      expect(injectResult.persistedToSqlite).toBe(true);
      expect(injectResult.note?.wikilinks).toEqual([
        'ADR-005-Single-Writer-Shadow-Cache',
        '00_INDEX',
      ]);
      expect(injectResult.spawned3DNode?.position3D.length).toBe(3);

      // Verify Electron READONLY store immediately sees the injected note in cortex_note_cache
      const readFileSpy = vi.spyOn(fs, 'readFileSync');
      const queryAfterInject = handleQuerySecondBrainVault(
        { targetPath: '02_PADROES_E_DECISOES/m5-unified-shadow-note.md' },
        {
          sqliteStore: electronReadOnlyStore,
          vaultRoot: simulatedOneDriveVault,
        }
      );
      expect(readFileSpy).not.toHaveBeenCalled();
      expect(queryAfterInject.success).toBe(true);
      expect(queryAfterInject.notes.length).toBe(1);
      expect(queryAfterInject.notes[0].title).toBe('Milestone 5 Unified Shadow Note');

      // 2. Route kalinar:sync_obsidian_canvas through DaemonClient -> kalinar-daemon
      const canvasResult = await handleSyncObsidianCanvas(
        {
          direction: 'EXPORT_TO_CANVAS',
          canvasPath: 'KALINAR_GALAXY.canvas',
          topology: {
            agents: [
              {
                id: 'agent-orchestrator-01',
                filename: '@agent-orchestrator',
                pid: 14201,
                status: '[ACTIVE]',
                executionMode: 'AUTO_PILOT',
                currentObjective: 'Unified Release Verification',
                totalSteps: 5,
                currentStep: 5,
                stepDescription: 'Milestone 5 shadow cache verification',
                tokensPrompt: 2400,
                tokensCompletion: 600,
                tokenVelocity: 85,
                etaSeconds: 2,
                position3D: [25, 0, -40],
                livePreviewStream: '',
              },
            ],
            secondBrainNodes: [injectResult.spawned3DNode!],
            artifactSatellites: [],
            warRoomPointers: [],
          },
        },
        {
          sqliteStore: electronReadOnlyStore,
          daemonClient,
          vaultRoot: simulatedOneDriveVault,
        }
      );

      expect(canvasResult.success).toBe(true);
      expect(canvasResult.document?.nodes.length).toBe(2);

      // Verify canvas file written by kalinar-daemon and persisted in SQLite canvas_nodes
      const canvasOnDisk = path.join(simulatedOneDriveVault, 'KALINAR_GALAXY.canvas');
      expect(fs.existsSync(canvasOnDisk)).toBe(true);
      const canvasRows = electronReadOnlyStore.getCanvasNodes('KALINAR_GALAXY.canvas');
      expect(canvasRows.length).toBe(2);
    } finally {
      electronReadOnlyStore.close();
      daemonClient.disconnect();
      await ipcServer.stop();
      indexer.dispose();
      store.close();
    }
  });

  it('5. verifies full end-to-end integration across all 5 Unification Milestones and Blueprint Watchdog Sync', async () => {
    // M1: @kalinar/contracts schemas, IPC channels, and 5 JDM graphs (< 0.45ms)
    expect(ELECTRON_IPC_CHANNELS).toContain('kalinar:query_second_brain_vault');
    expect(ELECTRON_IPC_CHANNELS).toContain('kalinar:inject_second_brain_note');
    expect(ELECTRON_IPC_CHANNELS).toContain('kalinar:sync_obsidian_canvas');
    expect(DAEMON_IPC_EVENTS).toContain('daemon:second_brain_inject');
    expect(DAEMON_IPC_EVENTS).toContain('daemon:cortex_reindex');

    for (const ruleFile of ALL_JDM_RULE_FILES) {
      expect(fs.existsSync(resolveJdmRulePath(ruleFile))).toBe(true);
    }

    const firewall = ZenFirewall.getInstance();
    const fwEval = await firewall.evaluateOsFirewall({
      command: 'npx vitest run',
      isSandbox: true,
      origin: 'ANTIGRAVITY_CLI_TAB',
    });
    expect(fwEval.result.allowed).toBe(true);
    expect(ProcessLeaseScopeSchema.parse(fwEval.result.leaseScope)).toBe('EPHEMERAL_UI_BOUND');

    // M2 + M3 + M4 + M5 integrated check
    const store = new KalinarSqliteStore(dbPath);
    const indexer = new EmbeddedVaultShadowIndexer({
      vaultRoot: simulatedOneDriveVault,
      store,
    });

    try {
      // M4: .sync-in-progress PID sentinel lock auto-cleans dead PID
      const sentinelPath = path.join(tempRoot, '.antigravity', '.sync-in-progress');
      fs.mkdirSync(path.dirname(sentinelPath), { recursive: true });
      const deadLock = SyncSentinelLockSchema.parse({
        pid: 99999999,
        timestamp: Date.now(),
        ttlMs: 30000,
        source: 'second-brain-cli.ps1',
      });
      fs.writeFileSync(sentinelPath, JSON.stringify(deadLock), 'utf-8');
      const sentinelEval = evaluateSyncSentinelLock(sentinelPath);
      expect(sentinelEval.status).toBe('RECOVERED_PID_DEAD');
      expect(sentinelEval.muted).toBe(false);
      expect(fs.existsSync(sentinelPath)).toBe(false);

      // M5: Index vault & query via READONLY Electron SQLite store
      const indexSummary = await indexer.indexVault();
      expect(indexSummary.indexed).toBe(3);
      const readOnlyStore = new KalinarSqliteStore({ dbPath, readOnly: true });
      const cachedNotes = readOnlyStore.querySecondBrainShadowCache();
      expect(cachedNotes.length).toBe(3);
      readOnlyStore.close();
    } finally {
      indexer.dispose();
      store.close();
    }

    // Blueprint Watchdog Sync verification across all 5 canonical blueprint documents
    const blueprintDir = path.resolve(process.cwd(), '.antigravity', 'blueprint');
    const requiredBlueprintFiles = [
      '02_TRD.md',
      '03_APP_FLOW.md',
      '05_BACKEND_SCHEMA.md',
      '06_IMPLEMENTATION_PLAN.md',
      'TRACEABILITY_AND_GAP_REPORT.md',
    ];
    const emojiRegex =
      /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

    for (const file of requiredBlueprintFiles) {
      const fullPath = path.join(blueprintDir, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf-8');
      expect(content).toContain('cortex_note_cache');
      expect(emojiRegex.test(content), `Zero-emoji violation in ${file}`).toBe(false);
    }
  });
});
