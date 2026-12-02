/**
 * KALINAR SECURE ELECTRON PRELOAD BRIDGE (v0.1.0-alpha)
 * Strict Whitelist Bridge - contextIsolation: true, nodeIntegration: false
 * Strictly Zero Emojis
 */

import { contextBridge, ipcRenderer } from 'electron';
import {
  AgentNode,
  AppUpdateStatus,
  ApproveOrRevertDiffResult,
  CanvasSyncRequest,
  CanvasSyncResult,
  DaemonServerPushAlert,
  DirectoryPickerResult,
  DiscoveredLlmProvider,
  ExecutionMode,
  LiveGitDiffResult,
  LlmModelId,
  ProcessLeaseScope,
  SecondBrainInjectPayload,
  SecondBrainInjectResult,
  SecondBrainQueryResult,
  SecondBrainVaultQueryParams,
  SingularityCoreState,
  WorkspaceDirectoryKind,
  WorkspaceProfile,
  WorkspaceProfileMutationResponse,
  WorkspaceProfilesState,
  WorkspaceScanResult,
} from '../src/types/kalinar.js';

export const ELECTRON_IPC_CHANNELS = [
  'kalinar:get_singularity_state',
  'kalinar:get_active_agents',
  'kalinar:invoke_task_action',
  'kalinar:get_historical_telemetry',
  'kalinar:get_evolution_summary',
  'kalinar:execute_shell_command',
  'kalinar:control_process_pid',
  'kalinar:enqueue_agent_fifo',
  'kalinar:manage_fifo_queue',
  'kalinar:switch_llm_model',
  'kalinar:evaluate_zen_rule',
  'kalinar:get_live_git_diff',
  'kalinar:approve_or_revert_diff',
  'kalinar:scan_workspace_nodes',
  'kalinar:sync_obsidian_canvas',
  'kalinar:query_second_brain_vault',
  'kalinar:inject_second_brain_note',
  'kalinar:discover_llm_providers',
  'kalinar:save_llm_provider_key',
  'kalinar:remove_llm_provider_key',
  'kalinar:read_second_brain_note',
  'kalinar:workspace_get_profiles',
  'kalinar:workspace_pick_directory',
  'kalinar:workspace_save_profile',
  'kalinar:workspace_set_active_profile',
  'kalinar:workspace_delete_profile',
  'kalinar:app_check_updates',
  'daemon:server_push_alert',
] as const;

export interface ShellResult {
  allowed: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  leaseScope?: ProcessLeaseScope;
}

export interface ProcessControlBridgeResult {
  success: boolean;
  action: 'SUSPEND' | 'RESUME' | 'KILL';
  pid: number;
  message: string;
}

export interface KalinarApiBridge {
  getSingularityState: () => Promise<SingularityCoreState>;
  getActiveAgents: () => Promise<AgentNode[]>;
  invokeTaskAction: (taskId: string, action: string) => Promise<{ success: boolean; message: string }>;
  getHistoricalTelemetry: (limit?: number) => Promise<any[]>;
  getEvolutionSummary: () => Promise<any>;
  executeShellCommand: (cmd: string, cwd?: string, origin?: string) => Promise<ShellResult>;
  controlProcessPid: (payload: {
    pid: number;
    action: 'SUSPEND' | 'RESUME' | 'KILL';
    agentId?: string;
  }) => Promise<ProcessControlBridgeResult>;
  killProcess: (pid: number, agentId?: string) => Promise<ProcessControlBridgeResult>;
  enqueueAgentFifo: (payload: {
    targetAgentId: string;
    instruction: string;
    modelId?: LlmModelId;
  }) => Promise<any>;
  manageFifoQueue: (payload: {
    action: 'LIST' | 'PROMOTE' | 'CLEAR';
    targetAgentId?: string;
    itemId?: string;
  }) => Promise<any>;
  switchLlmModel: (payload: {
    agentId: string;
    targetModel?: LlmModelId;
    taskId?: string;
    taskDomain?: string;
    checkpointId?: string;
    errorCode?: 429 | 'TIMEOUT' | 'HTTP_429' | 'NONE';
  }) => Promise<any>;
  getLiveGitDiff: (payload: { filePath: string; stagedBuffer?: string }) => Promise<LiveGitDiffResult>;
  approveOrRevertDiff: (payload: {
    filePath: string;
    action: 'APPROVE' | 'REVERT';
    executionMode?: ExecutionMode;
    stagedContent?: string;
    cleanSnapshotContent?: string;
    agentId?: string;
  }) => Promise<ApproveOrRevertDiffResult>;
  scanWorkspaceNodes: () => Promise<WorkspaceScanResult>;
  evaluateZenRule: (graph: string, input: any) => Promise<any>;
  syncObsidianCanvas: (payload?: CanvasSyncRequest) => Promise<CanvasSyncResult>;
  querySecondBrainVault: (params?: SecondBrainVaultQueryParams) => Promise<SecondBrainQueryResult>;
  injectSecondBrainNote: (payload: SecondBrainInjectPayload) => Promise<SecondBrainInjectResult>;
  readSecondBrainNote: (payload: { relativePath: string } | string) => Promise<{
    ok: boolean;
    relativePath?: string;
    title?: string;
    content?: string;
    error?: string;
  }>;
  discoverLlmProviders: () => Promise<{
    providers: DiscoveredLlmProvider[];
    discoveredModels: string[];
    activeLocalModels: string[];
    probedAt: number;
    latencyMs: number;
  }>;
  saveLlmProviderKey: (payload: {
    providerId: string;
    apiKey: string;
    label?: string;
    models?: string[];
  }) => Promise<{
    success: boolean;
    providerId: string;
    available: boolean;
    vaultFilePath: string;
    providers?: DiscoveredLlmProvider[];
    error?: string;
  }>;
  removeLlmProviderKey: (providerId: string) => Promise<{
    success: boolean;
    providerId: string;
    removed: boolean;
    vaultFilePath: string;
    providers?: DiscoveredLlmProvider[];
  }>;
  getWorkspaceProfiles: () => Promise<WorkspaceProfilesState>;
  pickDirectory: (kind: WorkspaceDirectoryKind) => Promise<DirectoryPickerResult>;
  saveWorkspaceProfile: (payload: {
    id?: string;
    name: string;
    workspaceRoot: string;
    vaultRoot?: string | null;
    setActive?: boolean;
  }) => Promise<WorkspaceProfileMutationResponse>;
  setActiveWorkspaceProfile: (profileId: string | null) => Promise<WorkspaceProfileMutationResponse>;
  deleteWorkspaceProfile: (profileId: string) => Promise<WorkspaceProfileMutationResponse>;
  checkForAppUpdates: () => Promise<AppUpdateStatus>;
  onTelemetryStream: (callback: (data: any) => void) => () => void;
  onVoiceStateChange: (callback: (state: any) => void) => () => void;
  onAgentUpdate: (callback: (agent: AgentNode) => void) => () => void;
  onDaemonPushAlert: (cb: (alert: DaemonServerPushAlert) => void) => () => void;
}

const api: KalinarApiBridge = {
  getSingularityState: () => ipcRenderer.invoke('kalinar:get_singularity_state'),
  getActiveAgents: () => ipcRenderer.invoke('kalinar:get_active_agents'),
  invokeTaskAction: (taskId: string, action: string) =>
    ipcRenderer.invoke('kalinar:invoke_task_action', { taskId, action }),
  getHistoricalTelemetry: (limit?: number) =>
    ipcRenderer.invoke('kalinar:get_historical_telemetry', limit),
  getEvolutionSummary: () =>
    ipcRenderer.invoke('kalinar:get_evolution_summary'),
  executeShellCommand: (cmd: string, cwd?: string, origin?: string) =>
    ipcRenderer.invoke('kalinar:execute_shell_command', { cmd, cwd, origin }),
  controlProcessPid: (payload) =>
    ipcRenderer.invoke('kalinar:control_process_pid', payload),
  killProcess: (pid: number, agentId?: string) =>
    ipcRenderer.invoke('kalinar:control_process_pid', { pid, action: 'KILL', agentId }),
  enqueueAgentFifo: (payload) =>
    ipcRenderer.invoke('kalinar:enqueue_agent_fifo', payload),
  manageFifoQueue: (payload) =>
    ipcRenderer.invoke('kalinar:manage_fifo_queue', payload),
  switchLlmModel: (payload) =>
    ipcRenderer.invoke('kalinar:switch_llm_model', payload),
  getLiveGitDiff: (payload) =>
    ipcRenderer.invoke('kalinar:get_live_git_diff', payload),
  approveOrRevertDiff: (payload) =>
    ipcRenderer.invoke('kalinar:approve_or_revert_diff', payload),
  scanWorkspaceNodes: () =>
    ipcRenderer.invoke('kalinar:scan_workspace_nodes'),
  evaluateZenRule: (graph, input) =>
    ipcRenderer.invoke('kalinar:evaluate_zen_rule', { graph, input }),
  syncObsidianCanvas: (payload) =>
    ipcRenderer.invoke('kalinar:sync_obsidian_canvas', payload),
  querySecondBrainVault: (params) =>
    ipcRenderer.invoke('kalinar:query_second_brain_vault', params),
  injectSecondBrainNote: (payload) =>
    ipcRenderer.invoke('kalinar:inject_second_brain_note', payload),
  readSecondBrainNote: (payload) =>
    ipcRenderer.invoke(
      'kalinar:read_second_brain_note',
      typeof payload === 'string' ? { relativePath: payload } : payload
    ),
  discoverLlmProviders: () =>
    ipcRenderer.invoke('kalinar:discover_llm_providers'),
  saveLlmProviderKey: (payload) =>
    ipcRenderer.invoke('kalinar:save_llm_provider_key', payload),
  removeLlmProviderKey: (providerId: string) =>
    ipcRenderer.invoke('kalinar:remove_llm_provider_key', { providerId }),
  getWorkspaceProfiles: () =>
    ipcRenderer.invoke('kalinar:workspace_get_profiles'),
  pickDirectory: (kind: WorkspaceDirectoryKind) =>
    ipcRenderer.invoke('kalinar:workspace_pick_directory', { kind }),
  saveWorkspaceProfile: (payload) =>
    ipcRenderer.invoke('kalinar:workspace_save_profile', payload),
  setActiveWorkspaceProfile: (profileId: string | null) =>
    ipcRenderer.invoke('kalinar:workspace_set_active_profile', { profileId }),
  deleteWorkspaceProfile: (profileId: string) =>
    ipcRenderer.invoke('kalinar:workspace_delete_profile', { profileId }),
  checkForAppUpdates: () =>
    ipcRenderer.invoke('kalinar:app_check_updates'),
  onTelemetryStream: (callback: (data: any) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('telemetry:stream', handler);
    return () => {
      ipcRenderer.removeListener('telemetry:stream', handler);
    };
  },
  onVoiceStateChange: (callback: (state: any) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('voice:state_change', handler);
    return () => {
      ipcRenderer.removeListener('voice:state_change', handler);
    };
  },
  onAgentUpdate: (callback: (agent: AgentNode) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('agent:update', handler);
    return () => {
      ipcRenderer.removeListener('agent:update', handler);
    };
  },
  onDaemonPushAlert: (cb: (alert: DaemonServerPushAlert) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DaemonServerPushAlert) => cb(data);
    ipcRenderer.on('daemon:server_push_alert', handler);
    return () => {
      ipcRenderer.removeListener('daemon:server_push_alert', handler);
    };
  },
};

if (contextBridge && typeof contextBridge.exposeInMainWorld === 'function') {
  contextBridge.exposeInMainWorld('kalinarApi', api);
}
