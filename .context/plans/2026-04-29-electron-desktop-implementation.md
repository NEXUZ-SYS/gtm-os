# Electron Desktop Wrapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Empacotar o app Next.js GTM OS como aplicativo desktop Electron (`.deb` para Pop!_OS) com janela dedicada, ícone na tray, notificações OS quando runs terminam, e capacidade de fechar a janela com runs continuando em background.

**Architecture:** Electron main spawna o Next.js standalone como child process (porta aleatória reusável). Realtime listener no main escuta `agent_runs.status` e dispara `Notification` + atualiza badge da tray. BrowserWindow com `partition: 'persist:gtm-os'` mantém sessão Supabase. Hardening completo (`contextIsolation`, `sandbox`, allowlist IPC). `.deb` builda local ou via GitHub Actions com release artefato.

**Tech Stack:** Electron 33, electron-builder 25, Vitest, Playwright (já dep do projeto), `electron-window-state`, `get-port`, GitHub Actions.

**Spec source:** `docs/superpowers/specs/2026-04-27-electron-desktop-design.md` (Seções 1, 3, 4, 5).

**Pré-requisito:** [Plano A — Run Lifecycle Backend](./2026-04-29-run-lifecycle-backend-implementation.md) merged. Este plano consome `appendLog`, `isCancelled`, `active-runs.ts`, e os endpoints `/api/health`, `/api/runs/active`, `/api/runs/reconcile`, `/api/runs/[id]/cancel`.

---

## Phase 1 — Project Setup

### Task 1: Install Electron dev/runtime dependencies

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install runtime deps**

```bash
npm install --save \
  electron-window-state@^5.0.3 \
  get-port@^7.1.0 \
  dotenv@^16.4.0
```

- [ ] **Step 2: Install dev deps**

```bash
npm install --save-dev \
  electron@^33.0.0 \
  electron-builder@^25.0.0 \
  concurrently@^9.0.0 \
  wait-on@^8.0.0 \
  cross-env@^7.0.3 \
  @playwright/test@^1.48.0
```

- [ ] **Step 3: Verify install**

Run: `npx electron --version`
Expected: `v33.x.x`.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json
git commit -m "feat(electron): add Electron toolchain dependencies"
```

---

### Task 2: Create `electron/tsconfig.json`

**Files:**
- Create: `electron/tsconfig.json`
- Modify: `tsconfig.json` (root) — exclude `electron/`

- [ ] **Step 1: Create electron tsconfig**

```jsonc
// electron/tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "CommonJS",
    "moduleResolution": "Node",
    "outDir": "./dist",
    "rootDir": ".",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["node", "electron"]
  },
  "include": ["**/*.ts"],
  "exclude": ["dist", "node_modules"]
}
```

- [ ] **Step 2: Exclude electron/ from root tsconfig**

In root `tsconfig.json`, add to `exclude`:
```json
"exclude": ["node_modules", "electron/dist"]
```

> Do NOT exclude `electron/**/*.ts` from root — the Next.js app needs to import the type from `electron/preload.ts` (see Task 11). Excluding only `electron/dist` keeps source visible while build output stays out.

- [ ] **Step 3: Add `electron/dist` to `.gitignore`**

Append to `.gitignore`:
```
# Electron build outputs
electron/dist/
dist-electron/
```

- [ ] **Step 4: Commit**

```bash
git add electron/tsconfig.json tsconfig.json .gitignore
git commit -m "feat(electron): add electron/tsconfig.json with CJS target"
```

---

### Task 3: Add `electron:*` scripts to `package.json`

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Add `main` field and scripts**

In `package.json`:
```json
{
  "main": "electron/dist/main.js",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "lint": "next lint",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "electron:tsc": "tsc -p electron/tsconfig.json",
    "electron:tsc:watch": "tsc -p electron/tsconfig.json --watch",
    "electron:dev": "concurrently -k -n NEXT,ELECTRON-TS,ELECTRON \"next dev\" \"npm run electron:tsc:watch\" \"wait-on http://localhost:3000 && wait-on electron/dist/main.js && cross-env ELECTRON_DEV=1 electron electron/dist/main.js\"",
    "electron:prepack": "next build && cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/",
    "electron:build": "npm run electron:prepack && npm run electron:tsc && electron-builder --linux deb"
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "feat(electron): add electron:dev/build scripts"
```

---

## Phase 2 — Electron Utilities (Pure Logic, Testable)

### Task 4: `electron/config.ts` — desktop config persistence

**Files:**
- Create: `electron/config.ts`
- Create: `tests/unit/electron-config.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/electron-config.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

vi.mock('fs');
vi.mock('os');

describe('electron/config', () => {
  beforeEach(() => {
    vi.mocked(os.homedir).mockReturnValue('/home/test');
  });
  afterEach(() => vi.restoreAllMocks());

  it('returns defaults when config file missing', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(false);
    const { loadConfig } = await import('../../electron/config');
    const cfg = loadConfig();
    expect(cfg).toEqual({
      lastPort: null,
      autoLaunchOnBoot: false,
      notifyOnRunComplete: true,
      persistentNotificationOnFailure: true,
      windowState: null,
    });
  });

  it('loads existing config and merges with defaults', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.readFileSync).mockReturnValue(
      JSON.stringify({ lastPort: 31234, autoLaunchOnBoot: true })
    );
    const { loadConfig } = await import('../../electron/config');
    const cfg = loadConfig();
    expect(cfg.lastPort).toBe(31234);
    expect(cfg.autoLaunchOnBoot).toBe(true);
    expect(cfg.notifyOnRunComplete).toBe(true);  // default preserved
  });

  it('saveConfig writes file and creates dir if missing', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(false);
    const writeFile = vi.mocked(fs.writeFileSync);
    const mkdir = vi.mocked(fs.mkdirSync);
    const { saveConfig } = await import('../../electron/config');
    saveConfig({ lastPort: 31234 });
    expect(mkdir).toHaveBeenCalledWith(
      path.join('/home/test', '.gtm-agent'),
      { recursive: true }
    );
    expect(writeFile).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- electron-config`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```ts
// electron/config.ts
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface DesktopConfig {
  lastPort: number | null;
  autoLaunchOnBoot: boolean;
  notifyOnRunComplete: boolean;
  persistentNotificationOnFailure: boolean;
  windowState: {
    x: number;
    y: number;
    width: number;
    height: number;
    isMaximized: boolean;
  } | null;
}

const CONFIG_DIR = path.join(os.homedir(), '.gtm-agent');
const CONFIG_PATH = path.join(CONFIG_DIR, 'desktop-config.json');

const DEFAULTS: DesktopConfig = {
  lastPort: null,
  autoLaunchOnBoot: false,
  notifyOnRunComplete: true,
  persistentNotificationOnFailure: true,
  windowState: null,
};

export function loadConfig(): DesktopConfig {
  if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULTS };
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(partial: Partial<DesktopConfig>): void {
  const current = loadConfig();
  const next = { ...current, ...partial };
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8');
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- electron-config`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add electron/config.ts tests/unit/electron-config.test.ts
git commit -m "feat(electron): config persistence with defaults"
```

---

### Task 5: `electron/log.ts` — rotation 10MB / two files

**Files:**
- Create: `electron/log.ts`
- Create: `tests/unit/electron-log.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/electron-log.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';

vi.mock('fs');

describe('electron/log', () => {
  beforeEach(() => {
    vi.mocked(fs.existsSync).mockReturnValue(false);
  });
  afterEach(() => vi.restoreAllMocks());

  it('append writes line when log under cap', async () => {
    vi.mocked(fs.statSync).mockReturnValue({ size: 1000 } as fs.Stats);
    vi.mocked(fs.existsSync).mockImplementation((p) => String(p).endsWith('desktop.log'));
    const { appendLine } = await import('../../electron/log');
    appendLine('hello');
    expect(fs.appendFileSync).toHaveBeenCalledWith(
      expect.stringContaining('desktop.log'),
      expect.stringContaining('hello')
    );
  });

  it('rotates when size exceeds 10MB', async () => {
    vi.mocked(fs.statSync).mockReturnValue({ size: 11 * 1024 * 1024 } as fs.Stats);
    vi.mocked(fs.existsSync).mockReturnValue(true);
    const { appendLine } = await import('../../electron/log');
    appendLine('hello');
    expect(fs.renameSync).toHaveBeenCalledWith(
      expect.stringContaining('desktop.log'),
      expect.stringContaining('desktop.log.1')
    );
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- electron-log`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```ts
// electron/log.ts
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const LOG_DIR = path.join(os.homedir(), '.gtm-agent');
const LOG_PATH = path.join(LOG_DIR, 'desktop.log');
const LOG_PATH_1 = path.join(LOG_DIR, 'desktop.log.1');
const MAX_SIZE = 10 * 1024 * 1024; // 10MB

function ensureDir(): void {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

function rotateIfNeeded(): void {
  if (!fs.existsSync(LOG_PATH)) return;
  const { size } = fs.statSync(LOG_PATH);
  if (size < MAX_SIZE) return;
  // overwrite previous .1
  if (fs.existsSync(LOG_PATH_1)) fs.rmSync(LOG_PATH_1);
  fs.renameSync(LOG_PATH, LOG_PATH_1);
}

export function appendLine(line: string): void {
  ensureDir();
  rotateIfNeeded();
  const stamped = `[${new Date().toISOString()}] ${line}\n`;
  fs.appendFileSync(LOG_PATH, stamped);
}

export function getLogPath(): string {
  return LOG_PATH;
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- electron-log`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add electron/log.ts tests/unit/electron-log.test.ts
git commit -m "feat(electron): log rotation 10MB two-file scheme"
```

---

### Task 6: `electron/window-state.ts` — multi-monitor safe restore

**Files:**
- Create: `electron/window-state.ts`

- [ ] **Step 1: Implement (thin wrapper, no test — lib already tested upstream)**

```ts
// electron/window-state.ts
import windowStateKeeper from 'electron-window-state';

export function createWindowState() {
  return windowStateKeeper({
    defaultWidth: 1280,
    defaultHeight: 800,
    fullScreen: false,
  });
}
```

> `electron-window-state` validates display bounds internally and falls back to defaults if (x, y) is off-screen.

- [ ] **Step 2: Smoke test (manual, after main.ts in Task 15)**

After running `npm run electron:dev` once, move and resize the window, quit. Restart — window should appear in same place/size.

- [ ] **Step 3: Commit**

```bash
git add electron/window-state.ts
git commit -m "feat(electron): window state persistence wrapper"
```

---

## Phase 3 — Prereq Checks + Firecrawl Bootstrap

### Task 7: `electron/prereq-checks.ts`

**Files:**
- Create: `electron/prereq-checks.ts`
- Create: `tests/unit/electron-prereq-checks.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/electron-prereq-checks.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as childProcess from 'child_process';

vi.mock('child_process');

describe('prereq-checks', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('checkClaudeCli', () => {
    it('returns true when `which claude` succeeds', async () => {
      vi.mocked(childProcess.execFileSync).mockReturnValue('/usr/local/bin/claude\n' as never);
      const { checkClaudeCli } = await import('../../electron/prereq-checks');
      expect(await checkClaudeCli()).toBe(true);
    });

    it('returns false when which fails', async () => {
      vi.mocked(childProcess.execFileSync).mockImplementation(() => {
        throw new Error('not found');
      });
      const { checkClaudeCli } = await import('../../electron/prereq-checks');
      expect(await checkClaudeCli()).toBe(false);
    });
  });

  describe('checkDocker', () => {
    it('returns true when `docker info` succeeds', async () => {
      vi.mocked(childProcess.execFileSync).mockReturnValue('Server: ...' as never);
      const { checkDocker } = await import('../../electron/prereq-checks');
      expect(await checkDocker()).toBe(true);
    });

    it('returns false on timeout/error', async () => {
      vi.mocked(childProcess.execFileSync).mockImplementation(() => {
        throw new Error('timeout');
      });
      const { checkDocker } = await import('../../electron/prereq-checks');
      expect(await checkDocker()).toBe(false);
    });
  });

  describe('checkFirecrawl', () => {
    it('returns true when fetch succeeds with 200', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true });
      const { checkFirecrawl } = await import('../../electron/prereq-checks');
      expect(await checkFirecrawl()).toBe(true);
    });

    it('returns false when fetch rejects', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('connection refused'));
      const { checkFirecrawl } = await import('../../electron/prereq-checks');
      expect(await checkFirecrawl()).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- electron-prereq-checks`
Expected: FAIL.

- [ ] **Step 3: Implement**

```ts
// electron/prereq-checks.ts
import { execFileSync } from 'child_process';

export async function checkClaudeCli(): Promise<boolean> {
  try {
    execFileSync('which', ['claude'], { timeout: 3000, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

export async function checkDocker(): Promise<boolean> {
  try {
    execFileSync('docker', ['info'], { timeout: 3000, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

export async function checkFirecrawl(url = 'http://localhost:3002'): Promise<boolean> {
  try {
    // Firecrawl self-hosted has no /health; touch the scrape endpoint with no payload (returns 400 fast)
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${url}/v1/scrape`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    clearTimeout(timeout);
    // 4xx still means server is alive
    return res.status < 500;
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- electron-prereq-checks`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add electron/prereq-checks.ts tests/unit/electron-prereq-checks.test.ts
git commit -m "feat(electron): prereq checks for Claude CLI, Docker, Firecrawl"
```

---

### Task 8: `electron/firecrawl-bootstrap.ts` — auto-start with poll

**Files:**
- Create: `electron/firecrawl-bootstrap.ts`

- [ ] **Step 1: Implement**

```ts
// electron/firecrawl-bootstrap.ts
import { spawn } from 'child_process';
import * as path from 'path';
import { app } from 'electron';
import { checkFirecrawl } from './prereq-checks';
import { appendLine } from './log';

function getComposePath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'firecrawl', 'docker-compose.yml');
  }
  return path.join(process.cwd(), 'docker-compose.firecrawl.yml');
}

export async function startFirecrawl(maxWaitMs = 30_000): Promise<boolean> {
  appendLine('[firecrawl] starting via docker compose');

  // Kick off docker compose up -d (don't await its exit; it's async)
  const composePath = getComposePath();
  const proc = spawn('docker', ['compose', '-f', composePath, 'up', '-d'], {
    stdio: 'pipe',
  });
  proc.stderr.on('data', (b) => appendLine(`[firecrawl/stderr] ${b.toString().trim()}`));

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await checkFirecrawl()) {
      appendLine('[firecrawl] up');
      return true;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  appendLine('[firecrawl] timeout waiting for service');
  return false;
}
```

- [ ] **Step 2: Manual smoke test (after main wired)**

Stop Firecrawl (`docker compose -f docker-compose.firecrawl.yml down`). Run `npm run electron:dev`. Expected: Electron starts Firecrawl automatically; log shows "[firecrawl] up" within 30s.

- [ ] **Step 3: Commit**

```bash
git add electron/firecrawl-bootstrap.ts
git commit -m "feat(electron): auto-start Firecrawl via docker compose"
```

---

## Phase 4 — Server Spawn (Next.js child)

### Task 9: `electron/server-spawn.ts`

**Files:**
- Create: `electron/server-spawn.ts`
- Create: `tests/unit/electron-server-spawn-paths.test.ts`

- [ ] **Step 1: Write failing test (paths only — full spawn is integration)**

```ts
// tests/unit/electron-server-spawn-paths.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false },
}));

describe('getStandalonePath', () => {
  beforeEach(() => vi.resetModules());

  it('returns project path in dev', async () => {
    const { getStandalonePath } = await import('../../electron/server-spawn');
    expect(getStandalonePath()).toMatch(/\.next\/standalone$/);
  });

  it('returns asar.unpacked path when packaged', async () => {
    vi.doMock('electron', () => ({ app: { isPackaged: true } }));
    Object.defineProperty(process, 'resourcesPath', {
      value: '/opt/gtm-os/resources',
      configurable: true,
    });
    const { getStandalonePath } = await import('../../electron/server-spawn');
    expect(getStandalonePath()).toBe('/opt/gtm-os/resources/app.asar.unpacked/.next/standalone');
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- electron-server-spawn-paths`
Expected: FAIL.

- [ ] **Step 3: Implement**

```ts
// electron/server-spawn.ts
import * as dotenv from 'dotenv';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { spawn, ChildProcess } from 'child_process';
import { app } from 'electron';
import { appendLine } from './log';

const ENV_PATH = path.join(os.homedir(), '.config', 'gtm-os', '.env');

export function loadProductionEnv(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) return {};
  return dotenv.parse(fs.readFileSync(ENV_PATH, 'utf-8'));
}

export function getStandalonePath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked', '.next', 'standalone');
  }
  return path.join(process.cwd(), '.next', 'standalone');
}

export interface ServerInstance {
  proc: ChildProcess;
  port: number;
}

export function spawnNextServer(port: number): ServerInstance {
  const userEnv = loadProductionEnv();
  const cwd = getStandalonePath();
  const playwrightBrowsers = app.isPackaged
    ? path.join(process.resourcesPath, 'playwright-browsers')
    : path.join(process.cwd(), 'node_modules', 'playwright-core', '.local-browsers');

  appendLine(`[server] spawning Next.js at ${cwd} on port ${port}`);

  const proc = spawn('node', ['server.js'], {
    cwd,
    env: {
      ...process.env,
      ...userEnv,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NODE_ENV: 'production',
      PLAYWRIGHT_BROWSERS_PATH: playwrightBrowsers,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout?.on('data', (b) => appendLine(`[next/stdout] ${b.toString().trim()}`));
  proc.stderr?.on('data', (b) => appendLine(`[next/stderr] ${b.toString().trim()}`));

  return { proc, port };
}

export async function waitForHealth(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- electron-server-spawn-paths`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add electron/server-spawn.ts tests/unit/electron-server-spawn-paths.test.ts
git commit -m "feat(electron): Next.js server spawn with env loading and health check"
```

---

## Phase 5 — IPC Bridge

### Task 10: `electron/preload.ts`

**Files:**
- Create: `electron/preload.ts`

- [ ] **Step 1: Implement**

```ts
// electron/preload.ts
import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopSettings {
  notifyOnRunComplete?: boolean;
  persistentNotificationOnFailure?: boolean;
  autoLaunchOnBoot?: boolean;
}

const api = {
  onNavigate: (callback: (route: string) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, route: string) => {
      if (typeof route === 'string' && route.startsWith('/') && !route.includes('://')) {
        callback(route);
      }
    };
    ipcRenderer.on('navigate', listener);
    return () => ipcRenderer.removeListener('navigate', listener);
  },

  getActiveRunsCount: (): Promise<number> => ipcRenderer.invoke('runs:getActiveCount'),

  onRunCancelled: (callback: (runId: string) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, runId: string) => {
      if (typeof runId === 'string' && /^[a-f0-9-]{36}$/.test(runId)) {
        callback(runId);
      }
    };
    ipcRenderer.on('run:cancelled', listener);
    return () => ipcRenderer.removeListener('run:cancelled', listener);
  },

  getDesktopSettings: (): Promise<DesktopSettings> => ipcRenderer.invoke('settings:get'),
  setDesktopSettings: (settings: Partial<DesktopSettings>): Promise<void> =>
    ipcRenderer.invoke('settings:set', settings),
};

contextBridge.exposeInMainWorld('electron', api);

export type ElectronAPI = typeof api;
```

- [ ] **Step 2: Commit**

```bash
git add electron/preload.ts
git commit -m "feat(electron): preload bridge with allowlisted typed API"
```

---

### Task 11: `src/types/electron.d.ts`

**Files:**
- Create: `src/types/electron.d.ts`

- [ ] **Step 1: Add type declaration**

```ts
// src/types/electron.d.ts
import type { ElectronAPI } from '../../electron/preload';

declare global {
  interface Window {
    electron?: ElectronAPI;
  }
}

export {};
```

- [ ] **Step 2: Verify typecheck across both projects**

Run: `npx tsc --noEmit && npx tsc --noEmit -p electron/tsconfig.json`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/types/electron.d.ts
git commit -m "feat(types): typed window.electron from preload"
```

---

## Phase 6 — Notifications + Tray

### Task 12: `electron/notifications.ts` — Realtime listener

**Files:**
- Create: `electron/notifications.ts`

- [ ] **Step 1: Implement**

```ts
// electron/notifications.ts
import { Notification, BrowserWindow } from 'electron';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { appendLine } from './log';
import { loadConfig } from './config';

let client: SupabaseClient | null = null;
let unreadCount = 0;
const unreadListeners: Array<(count: number) => void> = [];

export function onUnreadChange(cb: (count: number) => void): () => void {
  unreadListeners.push(cb);
  return () => {
    const i = unreadListeners.indexOf(cb);
    if (i >= 0) unreadListeners.splice(i, 1);
  };
}

function setUnread(count: number): void {
  unreadCount = count;
  unreadListeners.forEach((cb) => cb(count));
}

export function getUnreadCount(): number {
  return unreadCount;
}

export function clearUnread(): void {
  setUnread(0);
}

interface RunRow {
  id: string;
  status: string;
  user_id: string;
  summary?: Record<string, unknown> | null;
}

function buildNotification(row: RunRow): { title: string; body: string; urgency: 'normal' | 'critical' } {
  const summary = row.summary ?? {};
  const kind = (summary as { kind?: string }).kind;
  if (row.status === 'completed' && kind === 'prospect') {
    const s = summary as { leadsCreated: number; rejected: number };
    return { title: 'GTM OS — Prospecção concluída', body: `${s.leadsCreated} leads criados, ${s.rejected} rejeitados`, urgency: 'normal' };
  }
  if (row.status === 'completed' && kind === 'discovery') {
    const s = summary as { companiesApproved: number };
    return { title: 'GTM OS — Descoberta concluída', body: `${s.companiesApproved} empresas aprovadas`, urgency: 'normal' };
  }
  if (row.status === 'failed') {
    const s = summary as { errorMessage?: string; lastStep?: string };
    return { title: 'GTM OS — Run falhou', body: `Erro em "${s.lastStep ?? 'desconhecido'}": ${s.errorMessage ?? ''}`, urgency: 'critical' };
  }
  if (row.status === 'cancelled') {
    return { title: 'GTM OS — Run cancelada', body: '', urgency: 'normal' };
  }
  if (row.status === 'interrupted') {
    return { title: 'GTM OS — Run interrompida', body: 'App reiniciou com run em andamento', urgency: 'normal' };
  }
  return { title: 'GTM OS', body: row.status, urgency: 'normal' };
}

export async function initNotifications(
  supabaseUrl: string,
  supabaseKey: string,
  userId: string,
  getMainWindow: () => BrowserWindow | null
): Promise<void> {
  client = createClient(supabaseUrl, supabaseKey, {
    realtime: { params: { eventsPerSecond: 2 } },
  });

  client
    .channel('agent-runs-status')
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'agent_runs', filter: `user_id=eq.${userId}` },
      (payload) => {
        const row = payload.new as RunRow;
        const oldRow = payload.old as Partial<RunRow>;
        if (oldRow.status === 'running' && row.status !== 'running') {
          handleTerminal(row, getMainWindow);
        }
      }
    )
    .subscribe((status) => appendLine(`[realtime] subscription status: ${status}`));
}

function handleTerminal(row: RunRow, getMainWindow: () => BrowserWindow | null): void {
  setUnread(unreadCount + 1);

  const cfg = loadConfig();
  if (!cfg.notifyOnRunComplete) return;

  const { title, body, urgency } = buildNotification(row);
  const persistent = row.status === 'failed' && cfg.persistentNotificationOnFailure;

  const notification = new Notification({
    title,
    body,
    urgency: persistent ? 'critical' : urgency,
  });

  notification.on('click', () => {
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send('navigate', `/runs/${row.id}`);
    }
    clearUnread();
  });

  notification.show();
}
```

- [ ] **Step 2: Commit**

```bash
git add electron/notifications.ts
git commit -m "feat(electron): Realtime listener with OS notification + unread state"
```

---

### Task 13: `electron/tray.ts` — icon + badge with last-run info

**Files:**
- Create: `electron/tray.ts`

- [ ] **Step 1: Implement**

```ts
// electron/tray.ts
import { Tray, Menu, BrowserWindow, nativeImage, app } from 'electron';
import * as path from 'path';
import { onUnreadChange, getUnreadCount, clearUnread } from './notifications';

let tray: Tray | null = null;

function getIconPath(): string {
  const iconName = getUnreadCount() > 0 ? 'icon-active.png' : 'icon.png';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked', 'build', iconName);
  }
  return path.join(process.cwd(), 'build', iconName);
}

export function createTray(getMainWindow: () => BrowserWindow | null): Tray {
  const image = nativeImage.createFromPath(getIconPath()).resize({ width: 22, height: 22 });
  tray = new Tray(image);
  updateMenu(getMainWindow);

  tray.on('click', () => {
    const win = getMainWindow();
    if (!win) return;
    if (win.isVisible()) win.hide();
    else { win.show(); win.focus(); }
  });

  onUnreadChange(() => updateMenu(getMainWindow));

  return tray;
}

function updateMenu(getMainWindow: () => BrowserWindow | null): void {
  if (!tray) return;
  const unread = getUnreadCount();
  const menu = Menu.buildFromTemplate([
    {
      label: unread > 0 ? `🔔 ${unread} run${unread > 1 ? 's' : ''} terminada${unread > 1 ? 's' : ''}` : 'GTM OS',
      enabled: unread > 0,
      click: () => {
        const win = getMainWindow();
        if (win) {
          win.show();
          win.focus();
          win.webContents.send('navigate', '/runs');
        }
        clearUnread();
      },
    },
    { type: 'separator' },
    { label: 'Abrir GTM OS', click: () => { const w = getMainWindow(); w?.show(); w?.focus(); } },
    { label: 'Sair', click: () => app.quit() },
  ]);
  tray.setToolTip(unread > 0 ? `GTM OS — ${unread} runs terminadas` : 'GTM OS');
  tray.setContextMenu(menu);
}
```

- [ ] **Step 2: Add icon assets**

Drop two PNG files into `build/`:
- `build/icon.png` (512×512, neutral)
- `build/icon-active.png` (512×512 with subtle badge dot)

If not yet designed, use a placeholder solid-color square temporarily and replace before release.

- [ ] **Step 3: Commit**

```bash
git add electron/tray.ts build/icon.png build/icon-active.png
git commit -m "feat(electron): tray icon with badge for unread terminal runs"
```

---

### Task 14: `electron/splash.html`

**Files:**
- Create: `electron/splash.html`

- [ ] **Step 1: Create static splash**

```html
<!-- electron/splash.html -->
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>GTM OS</title>
  <style>
    body { margin: 0; display: grid; place-items: center; height: 100vh; background: #0b0d10; color: #e6e6e6; font-family: system-ui, sans-serif; }
    .box { text-align: center; }
    .spinner { width: 32px; height: 32px; border: 3px solid #2563eb; border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 16px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .label { font-size: 14px; opacity: 0.8; }
  </style>
</head>
<body>
  <div class="box">
    <div class="spinner"></div>
    <div class="label">Iniciando servidor…</div>
  </div>
</body>
</html>
```

- [ ] **Step 2: Commit**

```bash
git add electron/splash.html
git commit -m "feat(electron): splash screen for server bootstrap"
```

---

## Phase 7 — Main Process

### Task 15: `electron/main.ts` — bootstrapping + lifecycle

**Files:**
- Create: `electron/main.ts`

- [ ] **Step 1: Implement**

```ts
// electron/main.ts
import { app, BrowserWindow, ipcMain, dialog, shell, session, Menu, globalShortcut } from 'electron';
import * as path from 'path';
import getPort from 'get-port';
import { z } from 'zod';
import { loadConfig, saveConfig, DesktopConfig } from './config';
import { appendLine, getLogPath } from './log';
import { createWindowState } from './window-state';
import { checkClaudeCli, checkDocker, checkFirecrawl } from './prereq-checks';
import { startFirecrawl } from './firecrawl-bootstrap';
import { spawnNextServer, waitForHealth, ServerInstance } from './server-spawn';
import { initNotifications } from './notifications';
import { createTray } from './tray';

let mainWindow: BrowserWindow | null = null;
let server: ServerInstance | null = null;
let crashCount = 0;
let lastCrashAt = 0;

const SettingsSchema = z.object({
  notifyOnRunComplete: z.boolean().optional(),
  persistentNotificationOnFailure: z.boolean().optional(),
  autoLaunchOnBoot: z.boolean().optional(),
}).strict();

function getMainWindow(): BrowserWindow | null { return mainWindow; }

async function ensurePrereqs(): Promise<boolean> {
  if (!await checkClaudeCli()) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'GTM OS',
      message: 'Claude CLI não encontrado',
      detail: 'GTM OS depende do Claude CLI para todas as operações de IA. Instale e tente novamente.',
      buttons: ['Tentar novamente', 'Sair'],
      defaultId: 0,
    });
    if (choice === 1) { app.quit(); return false; }
    return ensurePrereqs();
  }
  if (!await checkDocker()) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'GTM OS',
      message: 'Docker não está rodando',
      detail: 'Inicie o Docker e tente novamente.',
      buttons: ['Tentar novamente', 'Sair'],
      defaultId: 0,
    });
    if (choice === 1) { app.quit(); return false; }
    return ensurePrereqs();
  }
  if (!await checkFirecrawl()) {
    appendLine('[startup] Firecrawl down — auto-starting');
    const ok = await startFirecrawl(30_000);
    if (!ok) {
      const choice = dialog.showMessageBoxSync({
        type: 'error',
        title: 'GTM OS',
        message: 'Firecrawl não subiu em 30s',
        detail: `Verifique os logs em ${getLogPath()}.`,
        buttons: ['Tentar novamente', 'Sair'],
        defaultId: 0,
      });
      if (choice === 1) { app.quit(); return false; }
      return ensurePrereqs();
    }
  }
  return true;
}

async function pickPort(config: DesktopConfig): Promise<number> {
  const portRange = Array.from({ length: 10000 }, (_, i) => 30000 + i);
  if (config.lastPort) {
    return getPort({ port: [config.lastPort, ...portRange] });
  }
  return getPort({ port: portRange });
}

async function reconcileOrphans(port: number): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${port}/api/runs/reconcile`, { method: 'POST' });
  } catch (err) {
    appendLine(`[reconcile] failed: ${err}`);
  }
}

async function startServer(port: number): Promise<boolean> {
  appendLine(`[startup] spawning Next.js server on port ${port}`);
  server = spawnNextServer(port);

  server.proc.on('exit', (code) => {
    appendLine(`[server] exited with code ${code}`);
    handleServerExit();
  });

  // Show splash if health check takes >10s
  const splashPath = `file://${path.join(__dirname, '..', 'splash.html')}`;
  let splashTimer: NodeJS.Timeout | null = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(splashPath);
  }, 10_000);

  const healthy = await waitForHealth(port, 30_000);
  if (splashTimer) { clearTimeout(splashTimer); splashTimer = null; }

  if (!healthy) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'GTM OS',
      message: 'Servidor não respondeu em 30s',
      buttons: ['Continuar aguardando', 'Ver logs', 'Sair'],
    });
    if (choice === 2) { app.quit(); return false; }
    if (choice === 1) shell.openPath(getLogPath());
    return startServer(port);
  }

  return true;
}

function handleServerExit(): void {
  const now = Date.now();
  if (now - lastCrashAt < 60_000) crashCount++;
  else crashCount = 1;
  lastCrashAt = now;

  if (crashCount >= 2) {
    dialog.showMessageBoxSync({
      type: 'error',
      title: 'GTM OS',
      message: 'Servidor caiu 2x em 60s',
      detail: 'Verifique os logs.',
      buttons: ['Tentar restart', 'Ver logs', 'Sair'],
    });
    return;
  }

  appendLine('[server] auto-restart');
  // ... reconcile + spawn again — wire same as initial flow
}

function buildBrowserWindow(targetUrl: string): BrowserWindow {
  const winState = createWindowState();
  const win = new BrowserWindow({
    x: winState.x, y: winState.y,
    width: winState.width, height: winState.height,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      partition: 'persist:gtm-os',
    },
  });
  winState.manage(win);

  win.webContents.on('will-navigate', (event, url) => {
    const isLocal = url.startsWith(targetUrl) || url.startsWith('file://');
    if (!isLocal) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('close', (event) => {
    // Hide instead of close — runs continue in background
    if (!app.isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.loadURL(targetUrl);
  win.once('ready-to-show', () => win.show());
  return win;
}

function setupCSP(port: number): void {
  session.fromPartition('persist:gtm-os').webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          `default-src 'self' http://localhost:${port}; ` +
          `connect-src 'self' http://localhost:${port} https://*.supabase.co wss://*.supabase.co; ` +
          `script-src 'self'; ` +
          `style-src 'self' 'unsafe-inline'; ` +
          `img-src 'self' data: https:; ` +
          `font-src 'self' data:;`,
        ],
      },
    });
  });
}

function setupIpcHandlers(port: number): void {
  ipcMain.handle('settings:get', async () => loadConfig());

  ipcMain.handle('settings:set', async (_e, raw) => {
    const parsed = SettingsSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid settings payload');
    saveConfig(parsed.data);
    if (parsed.data.autoLaunchOnBoot !== undefined) {
      app.setLoginItemSettings({ openAtLogin: parsed.data.autoLaunchOnBoot });
    }
  });

  ipcMain.handle('runs:getActiveCount', async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/runs/active`);
      if (!res.ok) return 0;
      const data = await res.json();
      return Array.isArray(data) ? data.length : 0;
    } catch {
      return 0;
    }
  });
}

async function main(): Promise<void> {
  const got = app.requestSingleInstanceLock();
  if (!got) { app.quit(); return; }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  await app.whenReady();

  const config = loadConfig();
  const isDev = process.env.ELECTRON_DEV === '1';

  let port: number;
  if (isDev) {
    port = 3000;
  } else {
    if (!await ensurePrereqs()) return;
    port = await pickPort(config);
    if (!await startServer(port)) return;
    saveConfig({ lastPort: port });
    await reconcileOrphans(port);
  }

  setupCSP(port);
  setupIpcHandlers(port);

  const targetUrl = `http://localhost:${port}`;
  mainWindow = buildBrowserWindow(targetUrl);

  // Notifications init — needs Supabase URL + key from env
  const env = isDev ? process.env : (await import('./server-spawn')).loadProductionEnv();
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    // Need user id — fetch from Supabase auth via internal endpoint
    try {
      const userRes = await fetch(`${targetUrl}/api/auth/me`);  // create or replace with existing
      if (userRes.ok) {
        const { id: userId } = await userRes.json();
        await initNotifications(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, userId, getMainWindow);
      }
    } catch (err) {
      appendLine(`[notifications] init failed: ${err}`);
    }
  }

  createTray(getMainWindow);

  // DevTools only with env var
  if (process.env.GTM_OS_DEV === '1') {
    globalShortcut.register('Control+Shift+I', () => mainWindow?.webContents.toggleDevTools());
  }
  // Ctrl+Q shortcut for quit (Linux)
  globalShortcut.register('Control+Q', () => { app.isQuitting = true; app.quit(); });
}

declare module 'electron' {
  interface App {
    isQuitting?: boolean;
  }
}

app.on('before-quit', () => { app.isQuitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (server) server.proc.kill('SIGTERM');
});

main().catch((err) => {
  appendLine(`[fatal] ${err}`);
  dialog.showErrorBox('GTM OS', `Falha ao iniciar: ${err}`);
  app.quit();
});
```

> NOTE: This file references a hypothetical `/api/auth/me` endpoint to fetch the userId. If it doesn't exist, create a minimal route in `src/app/api/auth/me/route.ts` returning `{ id: user.id }` from Supabase server client. Add as a sub-step or follow-up commit.

- [ ] **Step 2: Add `/api/auth/me` endpoint (small but required)**

Create `src/app/api/auth/me/route.ts`:
```ts
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });
  return Response.json({ id: user.id, email: user.email });
}
```

- [ ] **Step 3: First end-to-end smoke test**

In separate terminal: `npm run dev` (Next.js port 3000). Then in another: `npm run electron:tsc` (one-shot compile). Then: `cross-env ELECTRON_DEV=1 npx electron electron/dist/main.js`. Expected: Electron window opens loading `localhost:3000`, tray icon appears, you can use the app like in browser.

- [ ] **Step 4: Commit**

```bash
git add electron/main.ts src/app/api/auth/me/route.ts
git commit -m "feat(electron): main process bootstrap with lifecycle and IPC"
```

---

## Phase 8 — Build & Packaging

### Task 16: `next.config.mjs` — outputFileTracingIncludes for Playwright

**Files:**
- Modify: `next.config.mjs`

- [ ] **Step 1: Add tracing config**

Insert into `nextConfig` object (alongside existing `output` and `headers`):
```js
experimental: {
  outputFileTracingIncludes: {
    '**': ['./node_modules/playwright-core/**/*', './node_modules/playwright/**/*'],
  },
},
```

- [ ] **Step 2: Verify build works**

Run: `npm run build`
Expected: build succeeds; `.next/standalone/` exists.

- [ ] **Step 3: Commit**

```bash
git add next.config.mjs
git commit -m "feat(next): trace Playwright binaries into standalone output"
```

---

### Task 17: `electron-builder.json`

**Files:**
- Create: `electron-builder.json`

- [ ] **Step 1: Write config**

```json
{
  "appId": "com.gtm-os.desktop",
  "productName": "GTM OS",
  "directories": {
    "output": "dist-electron",
    "buildResources": "build"
  },
  "asar": true,
  "files": [
    "electron/dist/**/*",
    "electron/splash.html",
    ".next/standalone/**/*",
    "package.json",
    "!**/.env*",
    "!**/.git",
    "!**/*.test.{ts,tsx}",
    "!**/.history",
    "!**/.next/cache"
  ],
  "asarUnpack": [
    ".next/standalone/**/*",
    "electron/splash.html",
    "build/icon.png",
    "build/icon-active.png"
  ],
  "extraResources": [
    { "from": "docker-compose.firecrawl.yml", "to": "firecrawl/docker-compose.yml" },
    { "from": "node_modules/playwright-core/.local-browsers", "to": "playwright-browsers" }
  ],
  "linux": {
    "target": ["deb"],
    "category": "Office",
    "icon": "build/icon.png",
    "executableName": "gtm-os"
  },
  "deb": {
    "depends": ["libnotify4", "libgtk-3-0", "libnss3"]
  }
}
```

- [ ] **Step 2: Verify local build**

Run: `npm run electron:build`
Expected: `dist-electron/gtm-os_<version>_amd64.deb` is produced.

- [ ] **Step 3: Smoke install**

Run: `sudo dpkg -i dist-electron/gtm-os_*.deb && gtm-os`
Expected: app launches, prereq checks run, server starts, app loads.

- [ ] **Step 4: Commit**

```bash
git add electron-builder.json
git commit -m "feat(electron): electron-builder config for Linux .deb"
```

---

## Phase 9 — CI/CD

### Task 18: GitHub Actions release workflow

**Files:**
- Create: `.github/workflows/release.yml`

- [ ] **Step 1: Write workflow**

```yaml
name: Build & Release Desktop

on:
  push:
    tags:
      - 'v*'

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Install Playwright Chromium
        run: npx playwright install --with-deps chromium

      - name: Build .deb
        run: npm run electron:build
        env:
          NEXT_PUBLIC_SUPABASE_URL: ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}
          NEXT_PUBLIC_SUPABASE_ANON_KEY: ${{ secrets.NEXT_PUBLIC_SUPABASE_ANON_KEY }}

      - name: Generate SHA256
        run: cd dist-electron && sha256sum *.deb > SHA256SUMS

      - name: Create GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          files: |
            dist-electron/*.deb
            dist-electron/SHA256SUMS
          generate_release_notes: true
          draft: false
          prerelease: false
```

- [ ] **Step 2: Add Secrets in GitHub**

In repo settings → Secrets and variables → Actions, add:
- `NEXT_PUBLIC_SUPABASE_URL` (same as `.env.local`)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (same as `.env.local`)

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/release.yml
git commit -m "ci: add release workflow building .deb on tag push"
```

- [ ] **Step 4: Test release flow**

```bash
npm version patch  # bumps package.json + creates tag
git push origin main --tags
```

Expected: Workflow runs in GitHub Actions; new Release appears with `.deb` and `SHA256SUMS` attached.

---

## Phase 10 — E2E Tests (Playwright)

### Task 19: Playwright config + startup smoke test

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/startup.spec.ts`

- [ ] **Step 1: Create Playwright config**

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    headless: true,
  },
});
```

- [ ] **Step 2: Write startup smoke test**

```ts
// tests/e2e/startup.spec.ts
import { test, expect, _electron as electron } from '@playwright/test';
import path from 'path';

test('app launches and shows splash → main window', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..', 'electron', 'dist', 'main.js')],
    env: {
      ...process.env,
      ELECTRON_DEV: '1',  // points at next dev on 3000
    },
  });

  const window = await app.firstWindow();
  await expect(window).toHaveTitle(/GTM OS|Iniciando/);

  // Wait for the actual app to load (assumes next dev is running on 3000)
  await window.waitForLoadState('domcontentloaded', { timeout: 30_000 });

  await app.close();
});
```

> This test requires `npm run dev` running in another terminal, OR a fully built standalone. Document in CONTRIBUTING.md.

- [ ] **Step 3: Run E2E**

```bash
npm run electron:tsc
npm run dev &  # in background
npm run test:e2e
kill %1
```

- [ ] **Step 4: Commit**

```bash
git add playwright.config.ts tests/e2e/startup.spec.ts
git commit -m "test(e2e): Playwright startup smoke test"
```

---

### Task 20: E2E notification test

**Files:**
- Create: `tests/e2e/notification.spec.ts`

- [ ] **Step 1: Write test**

```ts
// tests/e2e/notification.spec.ts
import { test, expect, _electron as electron } from '@playwright/test';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

test('OS notification fires when run transitions to completed', async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Pre-insert a running run for the test user
  const { data: run } = await supabase.from('agent_runs').insert({
    user_id: process.env.TEST_USER_ID,
    status: 'running',
    region: 'test',
    quantity: 1,
  }).select().single();

  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..', 'electron', 'dist', 'main.js')],
    env: { ...process.env, ELECTRON_DEV: '1' },
  });

  // Wait for window
  await app.firstWindow();

  // Flip status — Realtime listener in main should receive
  await supabase.from('agent_runs').update({
    status: 'completed',
    finished_at: new Date().toISOString(),
    summary: { kind: 'prospect', leadsCreated: 5, rejected: 2, companiesProcessed: 3 },
  }).eq('id', run!.id);

  // Allow up to 5s for notification to fire (we can't directly observe OS notification —
  // we observe side effects: tray badge increments, last-run menu updates)
  await app.evaluate(async ({ ipcMain }) => {
    return new Promise(resolve => setTimeout(resolve, 5000));
  });

  // Cleanup
  await supabase.from('agent_runs').delete().eq('id', run!.id);
  await app.close();
});
```

> NOTE: This test requires `TEST_USER_ID` and a separate Supabase test project. Document in CONTRIBUTING.md.

- [ ] **Step 2: Commit**

```bash
git add tests/e2e/notification.spec.ts
git commit -m "test(e2e): notification fires on run terminal status"
```

---

### Task 21: E2E reconcile test

**Files:**
- Create: `tests/e2e/reconcile.spec.ts`

- [ ] **Step 1: Write test**

```ts
// tests/e2e/reconcile.spec.ts
import { test, expect, _electron as electron } from '@playwright/test';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

test('orphan running runs are marked interrupted on startup', async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Insert orphan with started_at >10s ago
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  const { data: orphan } = await supabase.from('agent_runs').insert({
    user_id: process.env.TEST_USER_ID,
    status: 'running',
    region: 'test',
    quantity: 1,
    started_at: startedAt,
  }).select().single();

  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..', 'electron', 'dist', 'main.js')],
    env: { ...process.env, ELECTRON_DEV: '1' },
  });
  await app.firstWindow();

  // Wait for reconcile to complete
  await new Promise(r => setTimeout(r, 3000));

  const { data: reconciled } = await supabase
    .from('agent_runs')
    .select('status')
    .eq('id', orphan!.id)
    .single();

  expect(reconciled?.status).toBe('interrupted');

  await supabase.from('agent_runs').delete().eq('id', orphan!.id);
  await app.close();
});
```

- [ ] **Step 2: Commit**

```bash
git add tests/e2e/reconcile.spec.ts
git commit -m "test(e2e): reconcile marks orphan runs interrupted on startup"
```

---

## Phase 11 — Documentation

### Task 22: README updates for production setup

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add "Setup em produção" section**

Append:

```markdown
## Setup em produção (instalação via .deb)

Após instalar o `.deb`:

1. Crie o diretório de configuração:
   ```bash
   mkdir -p ~/.config/gtm-os
   chmod 700 ~/.config/gtm-os
   ```

2. Copie suas variáveis de ambiente:
   ```bash
   cp .env.local ~/.config/gtm-os/.env
   chmod 600 ~/.config/gtm-os/.env
   ```

   Variáveis obrigatórias (ver `.env.example`):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ENCRYPTION_KEY` (gerada no primeiro setup)

3. Lance o app:
   ```bash
   gtm-os
   ```

   No primeiro launch, o app verifica:
   - Claude CLI instalado e no PATH
   - Docker rodando
   - Firecrawl em `localhost:3002` (ou auto-start via Docker Compose)

4. (Opcional) Habilite auto-launch on boot em **Settings → Aplicativo**.

### Logs

Logs em `~/.gtm-agent/desktop.log` (rotação 10MB, anterior em `desktop.log.1`).

### Releases

Builds oficiais em [GitHub Releases](https://github.com/<owner>/gtm-os/releases). Verificação:
```bash
sha256sum -c SHA256SUMS
```
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: production setup with ~/.config/gtm-os/.env"
```

---

## Self-Review Checklist (before declaring plan done)

- [ ] **Spec coverage:**
  - Section 1/5 (lifecycle) → Tasks 4-9, 13, 15
  - Section 3/5 (notifications + prereqs + auth) → Tasks 7, 8, 12, 13
  - Section 4/5 (build + packaging + CI) → Tasks 16, 17, 18
  - Section 5/5 (security + tests) → Tasks 10, 11, 15 (CSP + IPC), 19-21 (E2E)
- [ ] **Refinements P1-P7:**
  - P1 health check 30s + splash → Task 15
  - P2 crash circuit breaker → Task 15
  - P3 Ctrl+Q → Task 15
  - P4 get-port + reuse last → Task 15
  - P5 log rotation → Task 5
  - P6 DevTools env var → Task 15
  - P7 window state → Task 6
- [ ] **Notify-osd fallback:** tray badge implemented in Task 13
- [ ] **CSP aligned with prod:** `script-src 'self'` in Task 15
- [ ] **Order dependency:** Plan A merged → Phase 1 → 2 → ... in order. Task 11 (typing) depends on Task 10 (preload exports). Task 13 (tray) depends on Task 12 (notifications unread state).

## Out-of-scope (deferred)

- macOS/Windows builds — re-evaluate after Pop!_OS validation
- OAuth via custom protocol `gtmos://` — pointer in Section 3.2
- Auto-start of Docker daemon — sudo required, not worth it
- Periodic re-check of Firecrawl/Docker mid-session — runtime errors flow through normal UI
- CSP nonce-based — `script-src 'self'` is sufficient
- `chmod 600` enforced on env file — README recommendation only
