# 02_TRD.md — KALINAR SINGULARITY TECHNICAL REQUIREMENTS & ARCHITECTURE (v1.4.0 LOCK)

> **Document ID:** `DOC-02-TRD-KALINAR-v1.4.0`  
> **Lead Agents:** `@agent-software-engineer` + `@agent-orchestrator`  
> **Co-Authors:** `@human-developer`, `@agent-cybersecurity`, `@agent-design`, `@agent-data`, `@agent-qa`  
> **Gate Status:** `APPROVED_BY_SWARM_LOCKED_V1_4_0`  
> **Release Baseline:** `v1.4.0-singularity-verified` (`13ca02f`)  
> **Visual Constraint:** `STRICT ZERO-EMOJI ENFORCEMENT — ASCII & MONOSPACE TELEMETRY ONLY`

---

## Collaborative Sign-Off Header Table

| Participant | Domain Role | Review Focus | Status | Timestamp (UTC) | Cryptographic / Msg Ref |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `@human-developer` | Sovereign Principal Architect | Technical Strategy, 4-Layer Decoupling, Release v1.3.0 Lock | `APPROVED` | `2026-11-06T16:30:00Z` | `PO-APPROVAL-TRD-130` |
| `@agent-software-engineer` | Full-Stack Architect & Author | Obsidian Canvas 1.0 Sync, Second Brain RAG, SQLite Generic Ref | `APPROVED` | `2026-11-06T16:30:10Z` | `SIG-ENGR-TRD-130` |
| `@agent-orchestrator` | Swarm Facilitator & Technical Lead | 4-Layer Decoupling, Loop Suppression, Latency Budgets | `APPROVED` | `2026-11-06T16:30:20Z` | `SIG-ORCH-TRD-130` |
| `@agent-cybersecurity` | DevSecOps & PID Gatekeeper | Zero-Trust Path Traversal (../), ELECTRON_IPC_CHANNELS Whitelist | `APPROVED` | `2026-11-06T16:30:30Z` | `SIG-CSEC-TRD-130` |
| `@agent-design` | UI/UX & Design System Architect | 262k GPGPU, Monospace DSP Acoustic Telemetry, WCAG AAA | `APPROVED` | `2026-11-06T16:30:40Z` | `SIG-DSGN-TRD-130` |
| `@agent-data` | Decision Engine Specialist | 5 GoRules ZEN Graphs (< 0.45ms), Second Brain Cortex Evaluator | `APPROVED` | `2026-11-06T16:30:50Z` | `SIG-DATA-TRD-130` |
| `@agent-qa` | QA & Traceability Auditor | 17 Vitest Suites Pass (122 / 122 Tests), Headless Electron E2E Gate | `APPROVED` | `2026-11-10T18:03:00Z` | `SIG-QATE-TRD-140` |

---

## 1. Canonical Version Lock & Runtime Topology

| Architectural Layer | Selected Technology | Exact Version / Mode | Rationale & Architectural Invariant |
| :--- | :--- | :--- | :--- |
| **Desktop Runtime & OS Shell** | Electron + Node.js 22/24 LTS | `Electron ^35.x` / `Node.js 22/24 LTS` | Native frameless desktop container (`electron/main.ts` + `electron/preload.ts`) with `Menu.setApplicationMenu(null)`, `autoHideMenuBar: true`, `titleBarStyle: 'hidden'`, `titleBarOverlay: { color: '#000000', symbolColor: '#AA88FF', height: 32 }`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. |
| **Frontend UI & Build Pipeline** | React 19 + TypeScript + Vite | `React ^19.0.0`, `TS ^5.8.x`, `Vite ^6.x` | Isolated `React.memo` HUD islands (`KalinarCommandPalette`, `KalinarBottomDock`, `SingularityHudColumn`) over a locked `100vw x 100vh` `#000000` canvas; zero layout thrashing. |
| **Styling & Token System** | Tailwind CSS v4 | `Tailwind v4.x` + 3-Tier CSS Tokens | `--ds-surface-singularity-void: #000000`, `--ds-accent-singularity: #AA88FF`, `--ds-text-secondary: #9A9A9A` (`7.45:1` WCAG AAA). |
| **3D Singularity & Galaxy Engine** | Three.js / `@react-three/fiber` | `three ^0.187.0` + GPGPU Float Ping-Pong | `262,144` GPGPU accretion disk particles (`512x512` float RGBA buffer) + Navier-Stokes 2D cursor fluid (`256x256`) + `50,000` `THREE.InstancedMesh` nodes partitioned by `SpatialOctreeLOD.ts` (`maxDepth: 4`, `maxPerLeaf: 1024`, `< 4ms` frustum culling, 3-level LOD: `lod0 < 800`, `800 <= lod1 < 1800`, `lod2 >= 1800`). |
| **Sub-ms Decision Firewall** | GoRules ZEN Engine | `@gorules/zen-engine ^2.1.9` | Pre-warmed in-memory WASM/native evaluation (`< 0.45ms`, zero LLM token cost) across 5 canonical JDM graphs. |
| **State & Telemetry Persistence** | Native `node:sqlite` | `DatabaseSync` (`PRAGMA journal_mode = WAL`) | Zero C++ rebuild friction; `busy_timeout = 5000`; append-only triggers on `telemetry_logs`; historical hydration for Tab 2 charts. |
| **Workspace File Watcher** | `chokidar` | `chokidar ^4.0.3` (`300ms` debounce) | Sliding-window `300ms` debounce + `.kalinar-lock` single-writer token suppressing internal agent write loops. |
| **Native OS Shell & Process Gate** | `node-pty` / `powershell.exe` | `powershell.exe -NoProfile` / `node-pty` | Real OS command execution via `kalinar:execute_shell_command` guarded by `os-execution-firewall.jdm.json` and `PID > 100` zero-trust check. |
| **Multi-Model Heavy LLM Swarm** | Argon / Claude / Gemini Router | `llm-model-router.jdm.json` | Grants KALINAR full access to **Argon**, **Claude**, and **Gemini** (`Pro`/`Flash`) models with Atomic Git Checkpoints and automatic hot-swap failover. |
| **Obsidian Canvas 1.0 Synchronization** | Obsidian JSON Canvas 1.0 Spec | `KALINAR_GALAXY.canvas` | Bidirectional topology sync: 3D [x,y,z] <-> 2D (x*4, z*4); AgentNode = "5" (Cyan), SecondBrainNode = "6" (Purple), Artifact = "3" (Amber); stored in SQLite `canvas_nodes` (generic reference, no FK constraint). |
| **Live Second Brain Vault RAG & Ingest** | Markdown + Frontmatter Parser | `second_brain_notes` WAL | Zero-trust path traversal protection blocking `../`, frontmatter metadata extraction, max 2 `[[Wikilinks]]` per Graph Pointer, excerpts < 250 characters, and 3D logarithmic spiral galaxy spawning. |

---

## 2. 4-Layer Voice & Execution Decoupling Architecture

```mermaid
flowchart TB
    subgraph Layer1["LAYER 1: Conversational Control Plane (Zero Raw Log Ingestion)"]
        VoiceSvc["kalinarVoiceService.ts<br/>- 90s Hot WebSocket Window<br/>- Local pt-BR Wake Listener on Hibernate<br/>- EngageMicInterlock + 400ms Reverb Decay<br/>- < 10ms Esc / Core Click Kill-Switch"]
        SingularityBrain["kalinarSingularityBrain.ts<br/>- Two-Phase Ack (STATUS_DISPATCHED vs STATUS_VERIFIED)<br/>- Speech Arbitration Rule B (PendingVoiceQueue)<br/>- [singularity_core] 18ms/char #AA88FF Stream"]
    end

    subgraph Layer2["LAYER 2: Sub-Millisecond Deterministic JDM Firewall (< 0.45ms | 0 Tokens)"]
        JDM1["daemon-event-router.jdm.json"]
        JDM2["os-execution-firewall.jdm.json"]
        JDM3["voice-command-guard.jdm.json"]
        JDM4["execution-gate.jdm.json"]
        JDM5["llm-model-router.jdm.json"]
    end

    subgraph Layer3["LAYER 3: Daemon Stream-to-Digest & Single-Writer SQLite WAL"]
        RingBuf["KalinarDaemon.ts<br/>- 200-Entry O(1) Ring Buffer<br/>- Chokidar 300ms Debounce + .kalinar-lock"]
        DigestExt["Regex / AST Deterministic Extractor<br/>- < 150 Token Structured Digest<br/>(exitCode, filePath:line:col, errorSignature)"]
        SQLiteWAL["node:sqlite WAL Store (sqliteStore.ts)<br/>- Append-Only telemetry_logs<br/>- Busy Agent FIFO Queue"]
    end

    subgraph Layer4["LAYER 4: Multi-Model Heavy LLM Swarm & Local OS Infrastructure"]
        ModelRouter["Multi-Model Execution Pool<br/>- Argon / Claude / Gemini (Pro & Flash)<br/>- Automatic Hot-Swap on HTTP 429 / Timeout"]
        GitCheckpoint["Atomic Git Checkpoint Manager<br/>- Pre-Edit Snapshot<br/>- Clean Rollback of Dirty Partial Files"]
        OSInfra["OS Process & Shell Controller<br/>- validatePidSafety (PID > 100)<br/>- SIGSTOP / SIGTERM / taskkill<br/>- powershell.exe -NoProfile / node-pty"]
    end

    VoiceSvc <--> SingularityBrain
    SingularityBrain -->|"1. Candidate Intent / Task"| Layer2
    Layer2 -->|"2. Gated Dispatch (< 0.45ms)"| Layer3
    RingBuf -->|"3. Async Full Log"| SQLiteWAL
    RingBuf -->|"4. Raw Stream"| DigestExt
    DigestExt -->|"5. < 150 Token Digest"| SingularityBrain
    Layer3 -->|"6. Routed Agent Turn"| Layer4
    ModelRouter -->|"7. Pre-Mutation Lock"| GitCheckpoint
    GitCheckpoint -->|"8. Verified Write / Rollback"| OSInfra
    OSInfra -->|"9. Exit Code + stdout/stderr"| RingBuf
```

### 2.1 Layer 1 — Conversational Control Plane (`kalinarSingularityBrain.ts`, `kalinarVoiceService.ts` & `KalinarCommandPalette.tsx`)
* **90-Second Hot WebSocket Window & Proactive Server-Push Bridge:** Active voice sessions maintain a `90s` hot connection window (`HOT_WINDOW_MS = 90_000`) for immediate `< 50ms` turn-taking. After `90s` of operator silence, the session hibernates to `[VOICE_HIBERNATE]` and hands off to a zero-cost local `pt-BR` wake-word listener. On step completion or agent halt, `KalinarDaemon` (`processStreamOutput` / `confirmTurnWithChokidarDebounce`) emits `daemon:server_push_alert` on `KalinarEventBus`, which `electron/main.ts` forwards over `mainWindow.webContents.send('telemetry:stream', alert)` to `App.tsx` (`onTelemetryStream`) and `kalinarVoiceService.handleServerPushAlert()` for proactive Phase 2 voice alerts.
* **Acoustic Interlock & Hardware Kill-Switch:** `EngageMicInterlock` hardware-mutes microphone capture throughout TTS synthesis and enforces a mandatory `400ms` post-TTS room reverb decay window (`MIC_INTERLOCK_DECAY_MS = 400`, tracked via `interlockDecayTimer` and `speechGeneration` cancellation guard) before re-arming `[LISTENING PT-BR]`. Pressing `Esc` or clicking the central Black Hole Singularity (isolated from HUD panels and `KalinarCommandPalette`) executes a `< 10ms` hardware audio abort and flushes the TTS buffer.
* **Global Tactical Command Palette (`KalinarCommandPalette.tsx`):** Mounted inside `.kalinar-hud` via `Ctrl+K` / `Cmd+K` or `[ CTRL+K ]` in `TopRightTrigger.tsx`, providing unified dispatch to all 7 `@agent-*` (Law 4 + Law 6 FIFO), Argon/Claude/Gemini hot-swap (Law 7), Second Brain Gravitational RAG pull, and `toggleVoiceLink()` / `< 10ms` kill-switch control.
* **Two-Phase Truthful Ack & Speech Arbitration Rule B:**
  - **Phase 1 (`STATUS_DISPATCHED`):** Immediate `< 50ms` acknowledgement when a command passes JDM gating and enters the daemon/FIFO queue.
  - **Phase 2 (`STATUS_VERIFIED`):** Spoken/rendered only after the underlying OS process returns `exitCode === 0` and `node:sqlite` commits the turn (`confirmTurnWithChokidarDebounce` + `TURN_END`).
  - **Speech Arbitration Rule B:** While the operator is actively speaking (`[LISTENING PT-BR]`), non-emergency agent announcements are held in `PendingVoiceQueue`. Only `[HALTED]` circuit trips or `HARD_BLOCK` firewall violations may preempt active operator speech.
* **Strict Token Isolation:** Layer 1 **never** ingests raw compiler dumps, stack traces, or unbounded terminal buffers; it receives exclusively `< 150 token` structured digests (`StreamDigestSchema`) from Layer 3.

### 2.2 Layer 2 — Sub-Millisecond Deterministic JDM Firewall (`ZenFirewall.ts`)
All 5 canonical JSON Decision Models are pre-loaded into `jdmBufferCache` at startup and warmed up to guarantee `< 0.45ms` evaluation latency with zero LLM token consumption:
1. [`daemon-event-router.jdm.json`](file:///c:/Kalinar/src/rules/daemon-event-router.jdm.json): Routes Chokidar file events, suppresses `.kalinar-lock` self-writes, enforces audit cycle caps (`auditCycle >= 3` -> `HALT_AUDIT_CYCLE_CAP`), and maps workspace paths to Second Brain domains.
2. [`os-execution-firewall.jdm.json`](file:///c:/Kalinar/src/rules/os-execution-firewall.jdm.json): Screens every CLI/shell command before process creation; blocks destructive patterns (`rm -rf /`, `Format-Volume`, `del /f /s /q`, credential exfiltration) with `riskLevel: CRITICAL`.
3. [`voice-command-guard.jdm.json`](file:///c:/Kalinar/src/rules/voice-command-guard.jdm.json): Validates spoken `pt-BR` intents (`ACTIVATE_SECOND_BRAIN`, `GET_SWARM_STATUS`, `CONTROL_AGENT`, `DISPATCH_ANTIGRAVITY`) and gates destructive actions behind explicit confirmation.
4. [`execution-gate.jdm.json`](file:///c:/Kalinar/src/rules/execution-gate.jdm.json): Governs `AUTO_PILOT`, `STEP_BY_STEP_GATE`, and `SANDBOX_DRY_RUN` modes, requiring single-writer locks and human diff approval in `NodeInspectorDrawer` when configured.
5. `llm-model-router.jdm.json`: Deterministically selects the primary and fallback model tier (**Argon**, **Claude**, or **Gemini Pro/Flash**) based on task domain, complexity, token budget, and provider health status (`HTTP 429` / latency telemetry).

### 2.3 Layer 3 — Daemon `Stream-to-Digest` & Single-Writer SQLite WAL (`KalinarDaemon.ts` & `sqliteStore.ts`)
* **200-Entry Ring Buffer:** Raw `stdout`/`stderr` streams from `node-pty`, `powershell.exe`, and `chokidar` are captured in a fixed-capacity 200-entry circular buffer ($O(1)$ insertion, zero heap bloat).
* **Deterministic Regex/AST Digest (`< 150 tokens`):** Before notifying Layer 1 or waking an agent, the daemon extracts a compact JSON digest containing `{ exitCode, filePath, line, col, errorSignature, summary }` strictly capped below `150 tokens`.
* **Asynchronous SQLite WAL Ledger:** Full execution logs, prompt/completion token metrics, and JDM latencies are written asynchronously to `node:sqlite` (`telemetry_logs`) using `PRAGMA journal_mode = WAL` and `PRAGMA busy_timeout = 5000`.
* **Busy Agent FIFO Queueing:** When a target `@agent-*` is `[RUNNING]`, incoming directives are enqueued in a deterministic FIFO queue backed by SQLite and mirrored to `.antigravity/comms/WAR_ROOM.md` without dropping or colliding with the active turn.

### 2.4 Layer 4 — Multi-Model Heavy LLM Swarm & Local OS Infrastructure
* **Multi-Model Swarm Access (`Argon`, `Claude`, `Gemini`):** KALINAR orchestrates the 7 specialist agents (`@agent-orchestrator`, `@agent-software-engineer`, `@agent-design`, `@agent-content`, `@agent-data`, `@agent-cybersecurity`, `@agent-qa`) with full routing access across **Argon**, **Claude**, and **Gemini** models.
* **Atomic Git Checkpoints & Dirty-File Rollback:** Prior to any agent file mutation, Layer 4 creates an Atomic Git Checkpoint (`git stash create` / working-tree snapshot). If an LLM stream fails mid-write due to network drop, timeout, or `HTTP 429` rate limit:
  1. All dirty or partially written files are immediately rolled back to the clean pre-turn checkpoint.
  2. Exponential backoff with jitter is applied.
  3. `llm-model-router.jdm.json` hot-swaps the task to the next healthy model tier (**Argon** <-> **Claude** <-> **Gemini**) and replays the turn cleanly.
* **Zero-Trust OS Process Controller (`OsProcessController.ts`):** Enforces `validatePidSafety(pid)` (`Number.isInteger(pid) && pid > 100`) before dispatching `SIGSTOP`, `SIGCONT`, `SIGTERM`, or `taskkill /PID <pid> /T /F`.

---

## 3. Strict Electron IPC Channel Whitelist (`ELECTRON_IPC_CHANNELS`)

All communication between the sandboxed React 19 renderer and the Electron 35 main process is restricted to the following canonical whitelist in [`electron/preload.ts`](file:///c:/Kalinar/electron/preload.ts) and [`electron/main.ts`](file:///c:/Kalinar/electron/main.ts). Arbitrary `ipcRenderer.send` or unvalidated channels are rejected at the bridge boundary:

```typescript
export const ELECTRON_IPC_CHANNELS = [
  'daemon:fs-event',                  // Chokidar 300ms debounced workspace file event stream
  'daemon:war-room-pointer',          // WAR_ROOM.md inter-agent handoff pointer stream
  'daemon:pty-telemetry',             // Ring buffer & < 150 token Stream-to-Digest telemetry
  'kalinar:execute_shell_command',    // Real OS shell execution gated by os-execution-firewall.jdm.json (< 0.45ms)
  'kalinar:get_historical_telemetry', // node:sqlite historical telemetry_logs query for Tab 2 charts
  'kalinar:get_evolution_summary',    // Aggregated step/latency/agent distribution from node:sqlite
  'kalinar:control_process_pid',      // Zero-Trust OS process gate (PID > 100: SIGSTOP / SIGTERM / taskkill)
  'kalinar:enqueue_agent_fifo',       // Enqueue directive into SQLite / WAR_ROOM.md FIFO queue when agent is busy
  'kalinar:switch_llm_model',         // Manual or JDM-triggered hot-swap across Argon, Claude, and Gemini models
  'kalinar:sync_obsidian_canvas',     // Bidirectional Obsidian Canvas 1.0 JSON serialization & deserialization
  'kalinar:query_second_brain_vault', // Vault RAG query with YAML frontmatter, max 2 wikilinks, excerpt < 250 chars
  'kalinar:inject_second_brain_note', // Markdown note injection with disk/SQLite persistence & 3D entity spawning
] as const;

export type AllowedKalinarIpcChannel = (typeof ELECTRON_IPC_CHANNELS)[number];
```

| IPC Channel | Direction | Security Gate / Invariant | Handler Responsibility |
| :--- | :---: | :--- | :--- |
| `daemon:fs-event` | `Main -> Renderer` | `.kalinar-lock` loop filter + `daemon-event-router.jdm.json` | Emits reconciled workspace file modifications to HUD and Galaxy. |
| `daemon:war-room-pointer` | `Main -> Renderer` | Max 2 `[[Wikilinks]]` cap (`WAR_ROOM.md` contract) | Streams inter-agent handoffs to Tab 4 Wiretap and orbital beams. |
| `daemon:pty-telemetry` | `Main -> Renderer` | 200-entry Ring Buffer + `< 150 token` digest cap | Streams structured step digests and token velocity (`TOK/S`). |
| `kalinar:execute_shell_command` | `Renderer -> Main` | `os-execution-firewall.jdm.json` (`< 0.45ms`) | Executes `powershell.exe -NoProfile` / `/bin/sh` and logs to SQLite. |
| `kalinar:get_historical_telemetry` | `Renderer -> Main` | Parameterized SQLite `LIMIT ?` query (WAL mode) | Returns ordered historical rows from `telemetry_logs`. |
| `kalinar:get_evolution_summary` | `Renderer -> Main` | Read-only SQLite aggregation | Hydrates Tab 2 `EvolutionChartsView` with total events and avg latency. |
| `kalinar:control_process_pid` | `Renderer -> Main` | `validatePidSafety(pid)` (`PID > 100` integer check) | Pauses (`SIGSTOP`), resumes (`SIGCONT`), or kills (`SIGTERM`/`taskkill`) agent PID. |
| `kalinar:enqueue_agent_fifo` | `Renderer -> Main` | Single-writer SQLite transaction + `execution-gate.jdm.json` | Enqueues task in FIFO order when target `@agent-*` is `[RUNNING]`. |
| `kalinar:switch_llm_model` | `Renderer -> Main` | `llm-model-router.jdm.json` + Atomic Git Checkpoint check | Hot-swaps active LLM provider between **Argon**, **Claude**, and **Gemini**. |
| `kalinar:sync_obsidian_canvas` | `Renderer <-> Main` | Obsidian Canvas 1.0 JSON format + loop suppression | Routes canvas mutations through `DaemonClient` to `kalinar-daemon` (`daemon:canvas_sync_requested`). |
| `kalinar:query_second_brain_vault` | `Renderer -> Main` | Zero-trust path traversal (`sanitizeWorkspaceFilePath`) + `SQLITE_READONLY` | Queries `cortex_note_cache` and `second_brain_notes` via Electron's `READONLY` SQLite connection with zero direct OneDrive `fs` reads. |
| `kalinar:inject_second_brain_note` | `Renderer -> Main` | Zero-trust path traversal + `DaemonClient` IPC transaction | Routes Markdown note injection to `kalinar-daemon` (`daemon:second_brain_inject`), updating disk, `second_brain_notes`, and `cortex_note_cache`. |

### 3.1 Unification v2.0.0-unified Architecture: `@kalinar/contracts`, Single-Writer Daemon, Lease Scopes, Sentinel Lock & Shadow Cache

1. **Shared Contracts Package (`@kalinar/contracts` / `C:\Dev\kalinar-contracts`):**
   - Canonical single source of truth for Zod schemas (`AgentTurnOutputSchema`, `AgentIdSchema`, `FifoQueueItemSchema`, `TaskRecordSchema`, `ProcessLeaseScopeSchema`, `SingularityCoreStateSchema`, `StreamDigestSchema`, `TwoPhaseVoiceAckSchema`, `LlmModelRouteSchema`, `SyncSentinelLockSchema`, `CortexNoteCacheRecordSchema`), `ELECTRON_IPC_CHANNELS`, `DAEMON_IPC_EVENTS` (`\\.\pipe\kalinar-daemon` primary / `ws://127.0.0.1:4949` fallback), and the 5 `.jdm.json` GoRules ZEN graphs (`resolveJdmRulePath`).
2. **Daemon Single-Writer Authority vs. Electron `READONLY`:**
   - `kalinar-daemon` (`C:\Dev\kalinar-daemon`) is the sole `READWRITE` owner of the canonical SQLite WAL database (`C:\Dev\kalinar-daemon\data\kalinar.db`).
   - Electron (`C:\Kalinar`) opens `KalinarSqliteStore` in strict `SQLITE_OPEN_READONLY` (`readOnly: true`) mode for sub-millisecond `SELECT` queries and dispatches all state mutations over `DaemonClient` IPC.
3. **`node-pty` Process Lease Scopes (`EPHEMERAL_UI_BOUND` vs. `DETACHED_DAEMON_SERVICE`):**
   - `os-execution-firewall.jdm.json` assigns a deterministic `leaseScope` (`ProcessLeaseScopeSchema`) to every command.
   - On Electron `window-all-closed` (`daemon:ui_client_disconnect`), `ProcessLeaseManager` terminates only `EPHEMERAL_UI_BOUND` PIDs while keeping `DETACHED_DAEMON_SERVICE` swarm tasks alive in the background.
4. **`.antigravity/.sync-in-progress` PID Sentinel Lock (`ttlMs: 30000`):**
   - Validated via `SyncSentinelLockSchema` (`{ pid, timestamp, ttlMs: 30000, source }`).
   - Both `KalinarDaemon` and `kalinar-daemon` enter `SYNC_MUTE_WINDOW` during active Robocopy `/PURGE` mirror bursts, coalesce events into a single post-sync reconciliation pass, and automatically clean up orphaned locks when the lock holder PID is dead (`process.kill(pid, 0)`) or age exceeds `30000ms`.
5. **SQLite Shadow Cache (`cortex_note_cache`) & Zero Direct OneDrive `fs` Reads in Electron:**
   - `kalinar-daemon` (`VaultShadowIndexer`) indexes Second Brain `.md` files in the background into `cortex_note_cache` (respecting `.sync-in-progress` mute windows) with exponential backoff on transient OneDrive file locks (`EBUSY`, `EPERM`, `EACCES`).
   - Electron (`VaultIpcRouter.ts`, `electron/main.ts`, `AgentConnectorRegistry.ts`) serves `kalinar:query_second_brain_vault` exclusively from `cortex_note_cache` and `second_brain_notes` via `READONLY` SQLite with zero `fs.readFileSync` / `fs.readdirSync` calls against OneDrive vault paths.

---

## 4. Performance, Latency & Memory Invariant Budgets

| Subsystem Metric | Canonical Target | Hard Ceiling | Enforcement Mechanism |
| :--- | :--- | :--- | :--- |
| **WebGL Singularity & Galaxy Frame Rate** | `60 FPS` (`16.6ms`) | `>= 55 FPS` | `262,144` GPGPU float buffer + `50,000` `THREE.InstancedMesh` + `React.memo` HUD isolation. |
| **Spatial Octree Frustum Query** | `< 2.5ms` | `< 4.0ms` | Bounding-sphere octree traversal on camera lerp/zoom (`FLOW-GALAXY-LOD-01`). |
| **GoRules ZEN JDM Evaluation (5 Graphs)** | `< 0.38ms` | `< 0.45ms` | Pre-loaded `jdmBufferCache` + startup graph warm-up loops in `ZenFirewall.initialize()`. |
| **Phase 1 Voice Dispatch Ack** | `< 25ms` | `< 50ms` | Immediate local intent classification + `STATUS_DISPATCHED` event emission. |
| **Voice Hardware Kill-Switch (`Esc` / Click)** | `< 5ms` | `< 10ms` | Direct audio graph disconnect + TTS queue flush + `EngageMicInterlock` release. |
| **Post-TTS Acoustic Reverb Decay** | `400ms` exact | `450ms` | Mandatory mute hold timer after `utterance.onend` before `[LISTENING PT-BR]`. |
| **Stream-to-Digest Payload Size** | `< 100 tokens` | `< 150 tokens` | 200-entry Ring Buffer + deterministic regex/AST truncation before Layer 1 handoff. |
| **SQLite WAL Turn Commit** | `< 4ms` | `< 12ms` | Native `node:sqlite` `DatabaseSync` with `PRAGMA journal_mode = WAL; synchronous = NORMAL;`. |
| **Obsidian Canvas 1.0 JSON Sync** | `< 15ms` | `< 30ms` | Direct streaming JSON serialization with coordinate transform [x*4, z*4]. |
| **Second Brain Vault RAG Query** | `< 20ms` | `< 50ms` | In-memory frontmatter regex extraction with max 2 wikilinks cap and excerpt < 250 chars. |

---

## 5. Content Security Policy (CSP) & Desktop Hardening

```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss: https://generativelanguage.googleapis.com https://api.anthropic.com; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';
```

* **Zero External Navigation:** `mainWindow.webContents.on('will-navigate')` blocks all non-local origins and routes external links to `shell.openExternal`.
* **Zero Plaintext Credentials in Telemetry:** API keys (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `ARGON_API_KEY`) are read exclusively in the Electron main process and stripped by regex before any SQLite or ring-buffer write.


---

## v2.2.0 Update — Technical Architecture & IPC Contracts

- **Canal `kalinar:read_second_brain_note`:** Validação obrigatória via `sanitizeWorkspaceFilePath` (bloqueio `PATH_TRAVERSAL_BLOCKED`), leitura prioritária em `cortex_note_cache` (SQLite READONLY) e fallback estrito dentro da raiz `vaultRoot`.
- **Stores Zustand:** `VisionBWorkspaceSlice` e `SovereignControlsSlice` com `openSecondBrainNoteReader`, `openAgentDiffInspector`, `executeDiffGateDecision`, `hotSwapAgentModel` e `injectNoteIntoAgentContext`.
- **Empacotamento Desktop:** `package.json` `version: "2.2.0"`, build Vite + Electron TypeScript e empacotador `electron-builder --win` (`dist-desktop/`).

---

## v3.0.0 Technical Boundary Synchronization (`Kalinar` Control Plane <-> `sky-forge` Software Factory)

### Canonical 3-System Separation Contract

```text
1. second-brain (Knowledge & Governance Vault)
   - Path: C:\Users\thiag\OneDrive\Documentos\Developer\second brain
   - Owns: Obsidian notes, ADRs, 7 Canonical Agent Hubs (05_AGENTS/), Skills.
2. sky-forge (Headless Vendor-Agnostic Software Factory)
   - Path: C:\Dev\sky-forge | Repo: code-thiago/sky-forge | Service: SkyForgeSwarmDaemon
   - Owns: Hexagonal Ports (StateStorePort, TaskSourcePort, WorkspacePort, CollectorPort),
           Git Worktree Build Lane (400-line cap, WIP-PARTIAL, root-cause-hash, Draft PR),
           Super-Review Gate (review_findings R1..Rn, Over-Engineering non-blocking rule,
           Adversarial Truth-Check MIN >= 70, SHA-pinned Merge Gate), Audit Telemetry Ledger.
3. Kalinar (Sovereign Control Plane UI)
   - Owns: LLM model connections (Argon/Claude/Gemini), command dispatch, real-time notifications,
           agent execution timelines, modified file diffs, QA test reports, GitHub PR/deploy audit,
           and token/cost analytics read from sky-forge StateStorePort.
```

### Technical Architecture Alignment
* **Daemon Cutover (`kalinar-daemon` -> `sky-forge`):** The legacy `C:\Dev\kalinar-daemon` runtime is superseded by `sky-forge` (`C:\Dev\sky-forge`, Windows service `SkyForgeSwarmDaemon`).
* **Hexagonal Ports Ownership (`sky-forge`):** `sky-forge` encapsulates all vendor-agnostic execution behind four hexagonal ports: `StateStorePort`, `TaskSourcePort`, `WorkspacePort`, and `CollectorPort`.
* **Read-Only Control Plane Integration (`Kalinar`):** `Kalinar` reads agent execution timelines, modified file diffs, QA test reports, GitHub PR/deploy audit records, and token/cost analytics from `sky-forge` `StateStorePort` (`SQLITE_OPEN_READONLY` on `data/sky-forge-state.db`), while managing LLM model connections (`Argon`, `Claude`, `Gemini`), command dispatch, and real-time notifications.


---

## v2.3.0 Release Sync (Embedded Daemon Alignment & Multi-User Runtime)

- **Embedded Daemon & `TelegramNotifier`:** `electron/daemon/TelegramNotifier.ts` runs inside `KalinarDaemon` with `409` polling backoff (`2000ms -> 30000ms`), Pointer-over-Payload sanitization, and live `daemon:server_push_alert` -> `useKalinarStore.synapticFeedAlerts` (ring buffer cap 50).
- **Dynamic Workspace & Vault Routing:** `WorkspaceProfileStore` (`userData/workspace-profiles.json`) feeds `VaultIpcRouter` (`resolveVaultRoot`) with `sanitizeWorkspaceFilePath` path-traversal rejection (`[SECURITY_VIOLATION]`).
- **Opt-In `AppUpdateService`:** `electron/updater/AppUpdateService.ts` performs manual GitHub Releases semver checks with a `3000ms` abort timeout fallback (`UNAVAILABLE_DEV`, `AVAILABLE`, `UP_TO_DATE`, `ERROR`).
- **Clean v2.2.1 Singularity Viewport:** Scattered background particles removed from the Three.js Singularity scene.
