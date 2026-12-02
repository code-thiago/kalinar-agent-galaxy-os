/**
 * KALINAR MULTI-USER WORKSPACE & VAULT PROFILE PANEL (v2.3.0-multiuser)
 * Rendered at the top of LlmProvidersPanel (Tab 03 / Hub).
 * Strict DESIGN.md tokens: bg #07080A, border 1px solid #1F232E, 13px monospace tabular-nums, zero emojis.
 */

import React, { useState } from 'react';
import { useKalinarStore } from '../../store/useKalinarStore.js';

function getBasename(dirPath: string): string {
  const normalized = dirPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || 'Workspace';
}

export const WorkspaceProfilePanel = React.memo(function WorkspaceProfilePanel() {
  const {
    workspaceProfilesState,
    activeWorkspaceProfile,
    appUpdateStatus,
    pickAndSetWorkspaceDirectory,
    saveWorkspaceProfile,
    switchWorkspaceProfile,
    checkForUpdates,
  } = useKalinarStore();

  const [draftName, setDraftName] = useState<string>('');
  const [draftWorkspaceRoot, setDraftWorkspaceRoot] = useState<string | null>(null);
  const [draftVaultRoot, setDraftVaultRoot] = useState<string | null | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | null>(null);

  const effectiveWorkspaceRoot =
    draftWorkspaceRoot ?? activeWorkspaceProfile?.workspaceRoot ?? null;
  const effectiveVaultRoot =
    draftVaultRoot !== undefined
      ? draftVaultRoot
      : activeWorkspaceProfile?.vaultRoot ?? null;
  const effectiveName =
    draftName.trim() ||
    activeWorkspaceProfile?.name ||
    (effectiveWorkspaceRoot ? getBasename(effectiveWorkspaceRoot) : 'Default Profile');

  const handleSelectWorkspace = async () => {
    setFeedback(null);
    const res = await pickAndSetWorkspaceDirectory('WORKSPACE');
    if (res.ok && !res.canceled && res.selectedPath) {
      setDraftWorkspaceRoot(res.selectedPath);
      if (!draftName.trim()) {
        setDraftName(getBasename(res.selectedPath));
      }
      setFeedback(`[WORKSPACE SELECTED] ${res.selectedPath}`);
    } else if (!res.ok && res.error) {
      setFeedback(`[ERRO] ${res.error}`);
    }
  };

  const handleSelectVault = async () => {
    setFeedback(null);
    const res = await pickAndSetWorkspaceDirectory('VAULT');
    if (res.ok && !res.canceled && res.selectedPath) {
      setDraftVaultRoot(res.selectedPath);
      setFeedback(`[VAULT SELECTED] ${res.selectedPath}`);
    } else if (!res.ok && res.error) {
      setFeedback(`[ERRO] ${res.error}`);
    }
  };

  const handleSaveProfile = async () => {
    setFeedback(null);
    if (!effectiveWorkspaceRoot) {
      setFeedback('[ERRO] INVALID_DIRECTORY_PATH');
      return;
    }
    const res = await saveWorkspaceProfile({
      id:
        draftWorkspaceRoot === null && activeWorkspaceProfile
          ? activeWorkspaceProfile.id
          : undefined,
      name: effectiveName,
      workspaceRoot: effectiveWorkspaceRoot,
      vaultRoot: effectiveVaultRoot ?? null,
      setActive: true,
    });
    if (res.ok) {
      setDraftWorkspaceRoot(null);
      setDraftVaultRoot(undefined);
      setDraftName('');
      setFeedback(`[PROFILE SAVED] ${res.profile?.name || effectiveName}`);
    } else {
      setFeedback(`[ERRO] ${res.error || 'SAVE_PROFILE_FAILED'}`);
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    setFeedback(null);
    setDraftWorkspaceRoot(null);
    setDraftVaultRoot(undefined);
    setDraftName('');
    const res = await switchWorkspaceProfile(profileId || null);
    if (!res.ok && res.error) {
      setFeedback(`[ERRO] ${res.error}`);
    }
  };

  const handleCheckUpdates = async () => {
    await checkForUpdates();
  };

  const renderUpdateStatusText = (): string | null => {
    if (!appUpdateStatus) return null;
    switch (appUpdateStatus.status) {
      case 'CHECKING':
        return '[CHECKING...]';
      case 'UP_TO_DATE':
        return `[UP_TO_DATE] v${appUpdateStatus.currentVersion}`;
      case 'AVAILABLE':
        return `[AVAILABLE] v${appUpdateStatus.latestVersion || ''}`;
      case 'UNAVAILABLE_DEV':
        return `[UNAVAILABLE_DEV] v${appUpdateStatus.currentVersion}`;
      case 'ERROR':
        return `[ERROR] ${appUpdateStatus.error || 'NETWORK_UNAVAILABLE'}`;
      default:
        return `[IDLE] v${appUpdateStatus.currentVersion}`;
    }
  };

  const updateStatusText = renderUpdateStatusText();

  return (
    <div
      data-slot="workspace-profile-panel"
      style={{
        backgroundColor: '#07080A',
        border: '1px solid #1F232E',
        padding: '10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        fontFamily: "'Geist Mono', 'JetBrains Mono', monospace",
        fontSize: '13px',
        color: '#DDDDDD',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '6px',
          paddingBottom: '6px',
          borderBottom: '1px solid #1F232E',
        }}
      >
        <span style={{ color: '#AA88FF', fontWeight: 700, fontSize: '11px' }}>
          [ WORKSPACE &amp; VAULT PROFILE ]
        </span>
        <span
          data-slot="workspace-active-profile-name"
          style={{ color: '#34D399', fontWeight: 700, fontSize: '11px' }}
        >
          {activeWorkspaceProfile ? activeWorkspaceProfile.name : '[STANDBY]'}
        </span>
      </div>

      {/* Profile Switcher */}
      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
        <select
          data-slot="workspace-profile-select"
          aria-label="Workspace Profile Switcher"
          value={workspaceProfilesState.activeProfileId || ''}
          onChange={(e) => void handleSwitchProfile(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            backgroundColor: '#000000',
            color: '#DDDDDD',
            border: '1px solid #1F232E',
            padding: '5px 8px',
            fontSize: '11px',
            fontFamily: 'inherit',
          }}
        >
          <option value="">[NO ACTIVE PROFILE]</option>
          {workspaceProfilesState.profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>

        <input
          data-slot="workspace-profile-name-input"
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          placeholder={activeWorkspaceProfile?.name || 'Profile name...'}
          maxLength={80}
          style={{
            width: '120px',
            backgroundColor: '#000000',
            color: '#DDDDDD',
            border: '1px solid #1F232E',
            padding: '5px 8px',
            fontSize: '11px',
            fontFamily: 'inherit',
            textTransform: 'none',
          }}
        />
      </div>

      {/* Active Paths */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          padding: '6px 8px',
          backgroundColor: '#000000',
          border: '1px solid #1F232E',
          fontSize: '11px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
          <span style={{ color: '#9A9A9A', flexShrink: 0 }}>WORKSPACE:</span>
          <span
            data-slot="workspace-root-path"
            title={effectiveWorkspaceRoot || '[NO WORKSPACE LINKED]'}
            style={{
              color: effectiveWorkspaceRoot ? '#DDDDDD' : '#9A9A9A',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textTransform: 'none',
            }}
          >
            {effectiveWorkspaceRoot || '[NO WORKSPACE LINKED]'}
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
          <span style={{ color: '#9A9A9A', flexShrink: 0 }}>VAULT:</span>
          <span
            data-slot="vault-root-path"
            title={effectiveVaultRoot || '[NO VAULT LINKED]'}
            style={{
              color: effectiveVaultRoot ? '#DDDDDD' : '#9A9A9A',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textTransform: 'none',
            }}
          >
            {effectiveVaultRoot || '[NO VAULT LINKED]'}
          </span>
        </div>
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        <button
          type="button"
          data-slot="select-workspace-btn"
          onClick={() => void handleSelectWorkspace()}
          style={{
            backgroundColor: '#0D0F14',
            color: '#DDDDDD',
            border: '1px solid #1F232E',
            padding: '5px 8px',
            fontSize: '11px',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          [ + SELECT WORKSPACE ]
        </button>

        <button
          type="button"
          data-slot="select-vault-btn"
          onClick={() => void handleSelectVault()}
          style={{
            backgroundColor: '#0D0F14',
            color: '#DDDDDD',
            border: '1px solid #1F232E',
            padding: '5px 8px',
            fontSize: '11px',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          [ + SELECT VAULT ]
        </button>

        <button
          type="button"
          data-slot="save-workspace-profile-btn"
          onClick={() => void handleSaveProfile()}
          style={{
            backgroundColor: '#AA88FF',
            color: '#000000',
            border: '1px solid #AA88FF',
            padding: '5px 8px',
            fontSize: '11px',
            fontWeight: 700,
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          [ SAVE PROFILE ]
        </button>

        <button
          type="button"
          data-slot="check-updates-btn"
          onClick={() => void handleCheckUpdates()}
          style={{
            backgroundColor: '#0D0F14',
            color: '#DDDDDD',
            border: '1px solid #1F232E',
            padding: '5px 8px',
            fontSize: '11px',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          [ CHECK UPDATES ]
        </button>
      </div>

      {/* Update Status & Feedback */}
      {updateStatusText && (
        <div
          data-slot="app-update-status"
          style={{
            fontSize: '11px',
            color:
              appUpdateStatus?.status === 'AVAILABLE'
                ? '#AA88FF'
                : appUpdateStatus?.status === 'ERROR'
                ? '#F87171'
                : '#34D399',
            overflowWrap: 'break-word',
          }}
        >
          {updateStatusText}
          {appUpdateStatus?.status === 'AVAILABLE' && appUpdateStatus.releaseUrl && (
            <span style={{ color: '#9A9A9A', marginLeft: '6px', textTransform: 'none' }}>
              {appUpdateStatus.releaseUrl}
            </span>
          )}
        </div>
      )}

      {feedback && (
        <div
          data-slot="workspace-profile-feedback"
          style={{
            fontSize: '11px',
            color: feedback.startsWith('[ERRO]') ? '#F87171' : '#34D399',
            overflowWrap: 'break-word',
            textTransform: 'none',
          }}
        >
          {feedback}
        </div>
      )}
    </div>
  );
});
