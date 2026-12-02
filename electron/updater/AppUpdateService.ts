/**
 * KALINAR OPT-IN APP UPDATE SERVICE (v2.3.0-multiuser-a)
 * Manual / opt-in GitHub Releases version check. Never auto-downloads or restarts.
 * Strictly zero emojis.
 */

import { app } from 'electron';
import { AppUpdateStatus } from '../../src/types/kalinar.js';

export const GITHUB_RELEASES_LATEST_URL =
  'https://api.github.com/repos/code-thiago/kalinar-agent-galaxy-os/releases/latest';

export interface AppUpdateServiceOptions {
  isPackaged?: boolean;
  currentVersion?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function parseSemver(raw: string): [number, number, number] {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0] || '0.0.0';
  const parts = cleaned.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function isNewerSemver(latest: string, current: string): boolean {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

export class AppUpdateService {
  private readonly isPackaged: boolean;
  private readonly currentVersion: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: AppUpdateServiceOptions) {
    this.isPackaged = options?.isPackaged ?? app.isPackaged;
    this.currentVersion = options?.currentVersion ?? app.getVersion();
    this.timeoutMs = options?.timeoutMs ?? 3000;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  }

  public async checkForUpdates(): Promise<AppUpdateStatus> {
    if (!this.isPackaged) {
      return {
        currentVersion: this.currentVersion,
        status: 'UNAVAILABLE_DEV',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(GITHUB_RELEASES_LATEST_URL, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'kalinar-agent-galaxy-os',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          currentVersion: this.currentVersion,
          status: 'ERROR',
          error: 'NETWORK_UNAVAILABLE',
        };
      }

      const data = (await response.json()) as {
        tag_name?: string;
        html_url?: string;
      };

      const rawTag = typeof data?.tag_name === 'string' ? data.tag_name.trim() : '';
      if (!rawTag) {
        return {
          currentVersion: this.currentVersion,
          status: 'ERROR',
          error: 'NETWORK_UNAVAILABLE',
        };
      }

      const latestVersion = rawTag.replace(/^v/i, '');
      const releaseUrl =
        typeof data?.html_url === 'string' && data.html_url.trim().length > 0
          ? data.html_url.trim()
          : 'https://github.com/code-thiago/kalinar-agent-galaxy-os/releases/latest';

      if (isNewerSemver(latestVersion, this.currentVersion)) {
        return {
          currentVersion: this.currentVersion,
          status: 'AVAILABLE',
          latestVersion,
          releaseUrl,
        };
      }

      return {
        currentVersion: this.currentVersion,
        status: 'UP_TO_DATE',
        latestVersion,
        releaseUrl,
      };
    } catch {
      return {
        currentVersion: this.currentVersion,
        status: 'ERROR',
        error: 'NETWORK_UNAVAILABLE',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
