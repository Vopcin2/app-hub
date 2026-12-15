const LOCAL_STORAGE_KEY = 'app-hub-local-config-v1';
const THEME_STORAGE_KEY = 'app-hub-theme';
const VIEW_STORAGE_KEY = 'app-hub-view';
const TOKEN_STORAGE_KEY = 'app-hub-admin-token';

const ICON_PRESETS = ['🚀', '🌐', '📝', '✅', '🌿', '⚡', '📁', '📡', '🎬', '🎵', '🤖', '🛠️', '📊', '🔒'];
const COLOR_PRESETS = ['#38bdf8', '#818cf8', '#34d399', '#fbbf24', '#f472b6', '#fb7185', '#60a5fa', '#2dd4bf'];

const state = {
  config: {
    siteTitle: 'App Hub',
    siteSubtitle: '24/7 Remote Software Portal',
    openInNewTab: true,
    checkStatus: true,
    apps: [],
  },
  statuses: {},
  lastCheckedAt: null,
  selectedCategory: 'All',
  searchQuery: '',
  editMode: false,
  viewMode: localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid',
  serverMode: true,
  localControlEnabled: false,
  scanRoot: 'F:\\',
  authRequired: false,
  statusTimer: null,
  fastPollTimer: null,
  busyApps: new Set(),
  pendingOpenApps: new Set(),
  activeLogsAppId: null,
  logsTimer: null,
};

const el = {
  siteTitle: document.getElementById('siteTitle'),
  siteSubtitle: document.getElementById('siteSubtitle'),
  statusSummary: document.getElementById('statusSummary'),
  searchInput: document.getElementById('searchInput'),
  addAppBtn: document.getElementById('addAppBtn'),
  emptyAddBtn: document.getElementById('emptyAddBtn'),
  editModeBtn: document.getElementById('editModeBtn'),
  doneEditBtn: document.getElementById('doneEditBtn'),
  editBanner: document.getElementById('editBanner'),
  localControlBar: document.getElementById('localControlBar'),
  scanRootLabel: document.getElementById('scanRootLabel'),
  localControlSummary: document.getElementById('localControlSummary'),
  startAllBtn: document.getElementById('startAllBtn'),
  stopAllBtn: document.getElementById('stopAllBtn'),
  scanDriveBtn: document.getElementById('scanDriveBtn'),
  refreshStatusBtn: document.getElementById('refreshStatusBtn'),
  viewToggleBtn: document.getElementById('viewToggleBtn'),
  viewToggleIcon: document.getElementById('viewToggleIcon'),
  settingsBtn: document.getElementById('settingsBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeIconSun: document.getElementById('themeIconSun'),
  themeIconMoon: document.getElementById('themeIconMoon'),
  categoryPills: document.getElementById('categoryPills'),
  liveClock: document.getElementById('liveClock'),
  appsRoot: document.getElementById('appsRoot'),
  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  storageBadge: document.getElementById('storageBadge'),
  lastCheckedText: document.getElementById('lastCheckedText'),
  appModal: document.getElementById('appModal'),
  appModalTitle: document.getElementById('appModalTitle'),
  appForm: document.getElementById('appForm'),
  appId: document.getElementById('appId'),
  appName: document.getElementById('appName'),
  appIcon: document.getElementById('appIcon'),
  appUrl: document.getElementById('appUrl'),
  appCategory: document.getElementById('appCategory'),
  categorySuggestions: document.getElementById('categorySuggestions'),
  appColor: document.getElementById('appColor'),
  colorSwatches: document.getElementById('colorSwatches'),
  iconQuickPicks: document.getElementById('iconQuickPicks'),
  appDescription: document.getElementById('appDescription'),
  appCheckHealth: document.getElementById('appCheckHealth'),
  appLaunchCwd: document.getElementById('appLaunchCwd'),
  appLaunchCommand: document.getElementById('appLaunchCommand'),
  appLaunchArgs: document.getElementById('appLaunchArgs'),
  appLaunchReadyPath: document.getElementById('appLaunchReadyPath'),
  appLaunchAutoStart: document.getElementById('appLaunchAutoStart'),
  deleteAppInModalBtn: document.getElementById('deleteAppInModalBtn'),
  logsModal: document.getElementById('logsModal'),
  logsModalTitle: document.getElementById('logsModalTitle'),
  logsModalMeta: document.getElementById('logsModalMeta'),
  logsContent: document.getElementById('logsContent'),
  refreshLogsBtn: document.getElementById('refreshLogsBtn'),
  settingsModal: document.getElementById('settingsModal'),
  settingsForm: document.getElementById('settingsForm'),
  settingTitle: document.getElementById('settingTitle'),
  settingSubtitle: document.getElementById('settingSubtitle'),
  settingOpenNewTab: document.getElementById('settingOpenNewTab'),
  settingCheckStatus: document.getElementById('settingCheckStatus'),
  adminTokenSection: document.getElementById('adminTokenSection'),
  settingAdminToken: document.getElementById('settingAdminToken'),
  exportJsonBtn: document.getElementById('exportJsonBtn'),
  importJsonInput: document.getElementById('importJsonInput'),
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = isError ? 'toast error' : 'toast';
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3200);
}

function isValidHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveAppLaunchUrl(raw) {
  try {
    const parsed = new URL(raw);
    const pageHost = window.location.hostname;
    const isPageLoopback = pageHost === 'localhost' || pageHost === '127.0.0.1';
    const isTargetLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (isPageLoopback && isTargetLoopback && parsed.hostname !== pageHost) {
      parsed.hostname = pageHost;
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return raw;
  }
}

function formatDisplayUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pathPart = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${pathPart}`;
  } catch {
    return rawUrl;
  }
}

function getMonogram(name) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || 'AP';
}

function applyTheme(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);
  localStorage.setItem(THEME_STORAGE_KEY, resolved);
  el.themeIconSun.classList.toggle('hidden', resolved === 'light');
  el.themeIconMoon.classList.toggle('hidden', resolved === 'dark');
}

function applyViewMode(mode) {
  state.viewMode = mode === 'list' ? 'list' : 'grid';
  localStorage.setItem(VIEW_STORAGE_KEY, state.viewMode);
  el.appsRoot.classList.toggle('list-view', state.viewMode === 'list');

  if (state.viewMode === 'list') {
    el.viewToggleIcon.innerHTML = `
      <rect x="3" y="3" width="7" height="7" rx="1"></rect>
      <rect x="14" y="3" width="7" height="7" rx="1"></rect>
      <rect x="3" y="14" width="7" height="7" rx="1"></rect>
      <rect x="14" y="14" width="7" height="7" rx="1"></rect>
    `;
  } else {
    el.viewToggleIcon.innerHTML = `
      <line x1="8" y1="6" x2="21" y2="6"></line>
      <line x1="8" y1="12" x2="21" y2="12"></line>
      <line x1="8" y1="18" x2="21" y2="18"></line>
      <line x1="3" y1="6" x2="3.01" y2="6"></line>
      <line x1="3" y1="12" x2="3.01" y2="12"></line>
      <line x1="3" y1="18" x2="3.01" y2="18"></line>
    `;
  }
}

function updateClock() {
  const now = new Date();
  el.liveClock.textContent = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function loadConfig() {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.serverMode = true;
    state.authRequired = Boolean(data._meta?.authRequired);
    state.localControlEnabled = Boolean(data._meta?.localControlEnabled);
    state.scanRoot = data._meta?.scanRoot || 'F:\\';
    state.config = {
      siteTitle: data.siteTitle || 'App Hub',
      siteSubtitle: data.siteSubtitle || '',
      openInNewTab: data.openInNewTab !== false,
      checkStatus: data.checkStatus !== false,
      apps: Array.isArray(data.apps) ? data.apps : [],
    };
  } catch {
    state.serverMode = false;
    state.authRequired = false;
    state.localControlEnabled = false;
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) {
      try {
        state.config = JSON.parse(saved);
      } catch {
        // Use default config if storage is invalid
      }
    }
  }

  updateStorageIndicator();
  renderAll();
  if (state.serverMode && state.config.checkStatus) {
    refreshStatuses();
    startStatusPolling();
  }
}

async function persistConfig(nextConfig) {
  if (!state.serverMode) {
    state.config = nextConfig;
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(nextConfig));
    renderAll();
    return true;
  }

  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: getAuthHeaders(),
    body: JSON.stringify(nextConfig),
  });

  if (res.status === 401) {
    state.authRequired = true;
    showToast('Admin token required. Enter it in Settings.', true);
    openSettingsModal();
    return false;
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(payload.error || 'Failed to save changes.', true);
    return false;
  }

  state.config = {
    siteTitle: payload.siteTitle,
    siteSubtitle: payload.siteSubtitle,
    openInNewTab: payload.openInNewTab,
    checkStatus: payload.checkStatus,
    apps: payload.apps,
  };
  renderAll();
  return true;
}

function updateStorageIndicator() {
  if (state.serverMode) {
    el.storageBadge.textContent = state.authRequired ? 'Server sync active (protected)' : 'Server sync active';
    el.storageBadge.classList.remove('local-mode');
  } else {
    el.storageBadge.textContent = 'Browser storage mode';
    el.storageBadge.classList.add('local-mode');
  }
}

function formatArgsString(args) {
  if (!Array.isArray(args)) return '';
  return args
    .map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg))
    .join(' ');
}

function parseArgsInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  const args = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(trimmed)) !== null) {
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  return args;
}

function syncFastPolling() {
  const hasStarting = Object.values(state.statuses).some((s) => s?.status === 'starting') || state.pendingOpenApps.size > 0;
  if (hasStarting && !state.fastPollTimer) {
    state.fastPollTimer = setInterval(() => {
      refreshStatuses(false);
    }, 1500);
  } else if (!hasStarting && state.fastPollTimer) {
    clearInterval(state.fastPollTimer);
    state.fastPollTimer = null;
  }
}

function checkPendingOpens() {
  if (state.pendingOpenApps.size === 0) return;
  for (const appId of Array.from(state.pendingOpenApps)) {
    const info = state.statuses[appId];
    const app = state.config.apps.find((a) => a.id === appId);
    if (!app) {
      state.pendingOpenApps.delete(appId);
      continue;
    }
    if (info?.status === 'online' || info?.status === 'degraded') {
      state.pendingOpenApps.delete(appId);
      const target = state.config.openInNewTab ? '_blank' : '_self';
      const opened = window.open(resolveAppLaunchUrl(app.url), target, 'noopener,noreferrer');
      if (!opened && state.config.openInNewTab) {
        showToast(`${app.name} is online. Click Open to launch it.`);
      } else {
        showToast(`Opened ${app.name}`);
      }
    } else if (info?.processState === 'error' || (info?.status === 'offline' && !info?.managed)) {
      state.pendingOpenApps.delete(appId);
    }
  }
}

async function refreshStatuses(manual = false) {
  if (!state.serverMode) {
    el.lastCheckedText.textContent = 'Status check needs Node server';
    return;
  }
  if (!state.config.checkStatus && !manual && !state.localControlEnabled) {
    el.lastCheckedText.textContent = 'Status check disabled';
    return;
  }

  if (manual) el.refreshStatusBtn.classList.add('spin');
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.statuses = data.results || {};
    state.lastCheckedAt = data.checkedAt ? new Date(data.checkedAt) : new Date();
    el.lastCheckedText.textContent = `Checked ${state.lastCheckedAt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
    checkPendingOpens();
    syncFastPolling();
    renderAll();
    if (manual) showToast('Status refreshed');
  } catch {
    el.lastCheckedText.textContent = 'Status check failed';
    if (manual) showToast('Could not refresh status.', true);
  } finally {
    el.refreshStatusBtn.classList.remove('spin');
  }
}

function startStatusPolling() {
  if (state.statusTimer) clearInterval(state.statusTimer);
  if (state.serverMode && (state.config.checkStatus || state.localControlEnabled)) {
    state.statusTimer = setInterval(() => {
      if (!document.hidden) refreshStatuses(false);
    }, 15000);
  }
}

async function runAppAction(app, action, { openWhenReady = false } = {}) {
  if (!state.localControlEnabled) return;
  state.busyApps.add(app.id);
  if (openWhenReady) {
    state.pendingOpenApps.add(app.id);
  }
  renderApps();

  try {
    const res = await fetch(`/api/apps/${encodeURIComponent(app.id)}/${action}`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      state.pendingOpenApps.delete(app.id);
      showToast(payload.error || `Failed to ${action} ${app.name}.`, true);
      return;
    }

    if (action === 'start' || action === 'restart') {
      state.statuses[app.id] = {
        ...(state.statuses[app.id] || {}),
        status: payload.status === 'online' ? 'online' : 'starting',
        managed: true,
        pid: payload.pid ?? state.statuses[app.id]?.pid ?? null,
        processState: payload.status === 'online' ? 'running' : 'starting',
      };
      showToast(payload.message || `Starting ${app.name}...`);
      if (openWhenReady && payload.status === 'online') {
        state.pendingOpenApps.delete(app.id);
        window.open(resolveAppLaunchUrl(app.url), state.config.openInNewTab ? '_blank' : '_self', 'noopener,noreferrer');
      }
      syncFastPolling();
    } else if (action === 'stop') {
      state.pendingOpenApps.delete(app.id);
      showToast(payload.message || `Stopped ${app.name}`);
    }
  } catch (err) {
    state.pendingOpenApps.delete(app.id);
    showToast(err.message || `Could not ${action} ${app.name}.`, true);
  } finally {
    state.busyApps.delete(app.id);
    await refreshStatuses(false);
  }
}

async function startAllLocalApps() {
  if (!state.localControlEnabled) return;
  el.startAllBtn.disabled = true;
  try {
    const res = await fetch('/api/apps/start-all', {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(payload.error || 'Failed to start local webapps.', true);
      return;
    }
    const started = (payload.results || []).filter((r) => r.ok && !r.alreadyRunning).length;
    const already = (payload.results || []).filter((r) => r.ok && r.alreadyRunning).length;
    const failed = (payload.results || []).filter((r) => !r.ok).length;
    if (failed > 0) {
      showToast(`Started ${started}, ${already} online, ${failed} failed. Check logs.`, true);
    } else if (started > 0) {
      showToast(`Starting ${started} local ${started === 1 ? 'webapp' : 'webapps'}...`);
    } else {
      showToast('All local webapps are already online.');
    }
    await refreshStatuses(false);
    syncFastPolling();
  } catch (err) {
    showToast(err.message || 'Could not start all webapps.', true);
  } finally {
    el.startAllBtn.disabled = false;
  }
}

async function stopAllLocalApps() {
  if (!state.localControlEnabled) return;
  el.stopAllBtn.disabled = true;
  try {
    const res = await fetch('/api/apps/stop-all', {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(payload.error || 'Failed to stop local webapps.', true);
      return;
    }
    state.pendingOpenApps.clear();
    const stopped = (payload.results || []).filter((r) => r.stopped).length;
    showToast(stopped > 0 ? `Stopped ${stopped} local ${stopped === 1 ? 'webapp' : 'webapps'}` : 'No local webapps were running.');
    await refreshStatuses(false);
  } catch (err) {
    showToast(err.message || 'Could not stop webapps.', true);
  } finally {
    el.stopAllBtn.disabled = false;
  }
}

async function scanVolumeForApps() {
  if (!state.localControlEnabled) return;
  el.scanDriveBtn.disabled = true;
  try {
    const res = await fetch('/api/discover', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ addNew: true }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(payload.error || 'Failed to scan drive.', true);
      return;
    }
    if (payload.config) {
      state.config = {
        siteTitle: payload.config.siteTitle,
        siteSubtitle: payload.config.siteSubtitle,
        openInNewTab: payload.config.openInNewTab,
        checkStatus: payload.config.checkStatus,
        apps: payload.config.apps,
      };
    }
    if (payload.addedCount > 0) {
      showToast(`Added ${payload.addedCount} new ${payload.addedCount === 1 ? 'webapp' : 'webapps'} from ${payload.scanRoot}`);
    } else {
      showToast(`Scanned ${payload.scanRoot} (${payload.discoveredCount} detected, all registered)`);
    }
    renderAll();
    await refreshStatuses(false);
  } catch (err) {
    showToast(err.message || 'Drive scan failed.', true);
  } finally {
    el.scanDriveBtn.disabled = false;
  }
}

async function fetchAndRenderLogs(appId) {
  try {
    const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/logs`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    el.logsModalTitle.textContent = `${data.name} Logs`;
    el.logsModalMeta.textContent = `Status: ${data.status}${data.pid ? ` • PID ${data.pid}` : ''}`;

    el.logsContent.innerHTML = '';
    if (!Array.isArray(data.logs) || data.logs.length === 0) {
      el.logsContent.textContent = 'No logs captured yet. Start the application from App Hub to stream logs here.';
      return;
    }

    for (const entry of data.logs) {
      const line = document.createElement('div');
      if (entry.stream === 'stderr') line.className = 'log-stderr';
      else if (entry.stream === 'system') line.className = 'log-system';
      const time = entry.ts ? new Date(entry.ts).toLocaleTimeString([], { hour12: false }) : '';
      line.textContent = `[${time}] ${entry.line}`;
      el.logsContent.appendChild(line);
    }
    el.logsContent.scrollTop = el.logsContent.scrollHeight;
  } catch (err) {
    el.logsContent.textContent = `Could not load logs: ${err.message}`;
  }
}

function openLogsModal(app) {
  state.activeLogsAppId = app.id;
  el.logsModalTitle.textContent = `${app.name} Logs`;
  el.logsModalMeta.textContent = 'Loading...';
  el.logsContent.textContent = 'Loading logs...';
  el.logsModal.showModal();
  fetchAndRenderLogs(app.id);

  if (state.logsTimer) clearInterval(state.logsTimer);
  state.logsTimer = setInterval(() => {
    if (el.logsModal.open && state.activeLogsAppId) {
      fetchAndRenderLogs(state.activeLogsAppId);
    } else if (state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
  }, 2000);
}

function getCategories() {
  const counts = new Map();
  for (const app of state.config.apps) {
    const cat = app.category || 'General';
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

function getFilteredApps() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.config.apps.filter((app) => {
    const cat = app.category || 'General';
    if (state.selectedCategory !== 'All' && cat !== state.selectedCategory) {
      return false;
    }
    if (!q) return true;
    return (
      app.name.toLowerCase().includes(q) ||
      app.url.toLowerCase().includes(q) ||
      cat.toLowerCase().includes(q) ||
      (app.description || '').toLowerCase().includes(q)
    );
  });
}

function renderHeader() {
  document.title = state.config.siteTitle || 'App Hub';
  el.siteTitle.textContent = state.config.siteTitle || 'App Hub';
  el.siteSubtitle.textContent = state.config.siteSubtitle || '';
  el.siteSubtitle.classList.toggle('hidden', !state.config.siteSubtitle);

  const total = state.config.apps.length;
  const checkedIds = Object.keys(state.statuses);
  if (state.serverMode && state.config.checkStatus && checkedIds.length > 0) {
    const onlineCount = state.config.apps.filter((a) => state.statuses[a.id]?.status === 'online').length;
    el.statusSummary.textContent = `${onlineCount}/${total} online`;
  } else {
    el.statusSummary.textContent = `${total} ${total === 1 ? 'app' : 'apps'}`;
  }

  el.editModeBtn.setAttribute('aria-pressed', String(state.editMode));
  el.editBanner.classList.toggle('hidden', !state.editMode);

  // Local Volume F: Control Strip
  const launchableApps = state.config.apps.filter((a) => Boolean(a.launch?.command));
  el.localControlBar.classList.toggle('hidden', !state.localControlEnabled);
  if (state.localControlEnabled) {
    el.scanRootLabel.textContent = `Drive ${state.scanRoot}`;
    const onlineLocal = launchableApps.filter((a) => state.statuses[a.id]?.status === 'online').length;
    const startingLocal = launchableApps.filter((a) => state.statuses[a.id]?.status === 'starting').length;
    if (startingLocal > 0) {
      el.localControlSummary.textContent = `${onlineLocal}/${launchableApps.length} local webapps online • ${startingLocal} starting...`;
    } else {
      el.localControlSummary.textContent = `${onlineLocal}/${launchableApps.length} local webapps online — start one or all without CLI`;
    }
    el.startAllBtn.disabled = launchableApps.length === 0;
    el.stopAllBtn.disabled = onlineLocal === 0 && startingLocal === 0;
  }
}

function renderCategories() {
  const categories = getCategories();
  if (state.selectedCategory !== 'All' && !categories.some(([cat]) => cat === state.selectedCategory)) {
    state.selectedCategory = 'All';
  }

  el.categoryPills.innerHTML = '';

  const allPill = createCategoryPill('All', state.config.apps.length);
  el.categoryPills.appendChild(allPill);

  for (const [cat, count] of categories) {
    el.categoryPills.appendChild(createCategoryPill(cat, count));
  }

  el.categorySuggestions.innerHTML = '';
  for (const [cat] of categories) {
    const option = document.createElement('option');
    option.value = cat;
    el.categorySuggestions.appendChild(option);
  }
}

function createCategoryPill(name, count) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = state.selectedCategory === name ? 'cat-pill active' : 'cat-pill';

  const label = document.createElement('span');
  label.textContent = name;
  const badge = document.createElement('span');
  badge.className = 'cat-count';
  badge.textContent = String(count);

  btn.append(label, badge);
  btn.addEventListener('click', () => {
    state.selectedCategory = name;
    renderCategories();
    renderApps();
  });
  return btn;
}

function createAppCard(app, globalIndex, totalApps) {
  const hasLaunch = Boolean(state.localControlEnabled && app.launch?.command);
  const info = state.statuses[app.id];
  const isOnline = info?.status === 'online' || info?.status === 'degraded';
  const isStarting = info?.status === 'starting';
  const isBusy = state.busyApps.has(app.id);

  const shell = document.createElement('div');
  const classes = ['card-shell'];
  if (state.editMode) classes.push('is-editing');
  if (hasLaunch) classes.push('has-launch');
  shell.className = classes.join(' ');

  const link = document.createElement('a');
  link.className = 'app-card';
  link.href = isValidHttpUrl(app.url) ? resolveAppLaunchUrl(app.url) : '#';
  link.style.setProperty('--card-accent', app.color || '#38bdf8');
  if (state.config.openInNewTab) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }

  if (hasLaunch && !isOnline) {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      if (isStarting) {
        state.pendingOpenApps.add(app.id);
        showToast(`${app.name} is starting. It will open when online.`);
      } else {
        runAppAction(app, 'start', { openWhenReady: true });
      }
    });
  }

  const cardTop = document.createElement('div');
  cardTop.className = 'card-top';

  const identity = document.createElement('div');
  identity.className = 'card-identity';

  const iconTile = document.createElement('div');
  iconTile.className = 'app-icon-tile';
  iconTile.textContent = app.icon || getMonogram(app.name);
  iconTile.setAttribute('aria-hidden', 'true');

  const titleGroup = document.createElement('div');
  titleGroup.className = 'app-title-group';

  const title = document.createElement('h3');
  title.className = 'app-name';
  title.textContent = app.name;

  const urlText = document.createElement('span');
  urlText.className = 'app-url';
  urlText.textContent = formatDisplayUrl(app.url);

  titleGroup.append(title, urlText);
  identity.append(iconTile, titleGroup);

  const rightMeta = document.createElement('div');
  rightMeta.className = 'card-right-meta';

  if (state.serverMode && (state.config.checkStatus || hasLaunch) && app.checkHealth !== false) {
    const badge = document.createElement('span');
    badge.className = 'status-badge';

    const dot = document.createElement('span');
    dot.className = 'status-dot';

    const text = document.createElement('span');
    if (info?.status === 'online') {
      badge.classList.add('online');
      text.textContent = info.latencyMs != null ? `${info.latencyMs}ms` : 'online';
    } else if (info?.status === 'starting') {
      badge.classList.add('starting');
      text.textContent = 'starting';
    } else if (info?.status === 'degraded') {
      badge.classList.add('degraded');
      text.textContent = info.statusCode ? `${info.statusCode}` : 'warn';
    } else if (info?.status === 'offline') {
      badge.classList.add('offline');
      text.textContent = info.processState === 'error' ? 'error' : 'offline';
    } else {
      text.textContent = '…';
    }

    badge.append(dot, text);
    rightMeta.appendChild(badge);
  }

  const arrow = document.createElement('span');
  arrow.className = 'launch-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.innerHTML = `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7 17 17 7"></path>
      <path d="M7 7h10v10"></path>
    </svg>
  `;
  rightMeta.appendChild(arrow);

  cardTop.append(identity, rightMeta);
  link.appendChild(cardTop);

  if (app.description) {
    const desc = document.createElement('p');
    desc.className = 'app-desc';
    desc.textContent = app.description;
    link.appendChild(desc);
  }

  shell.appendChild(link);

  if (hasLaunch) {
    const actionBar = document.createElement('div');
    actionBar.className = 'card-action-bar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'card-action-group';

    if (isOnline) {
      const openLink = document.createElement('a');
      openLink.className = 'mini-btn open';
      openLink.href = resolveAppLaunchUrl(app.url);
      if (state.config.openInNewTab) {
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
      }
      openLink.textContent = '↗ Open';

      const restartBtn = document.createElement('button');
      restartBtn.type = 'button';
      restartBtn.className = 'mini-btn';
      restartBtn.textContent = '↻';
      restartBtn.title = `Restart ${app.name}`;
      restartBtn.disabled = isBusy;
      restartBtn.addEventListener('click', () => runAppAction(app, 'restart'));

      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'mini-btn danger';
      stopBtn.textContent = '■ Stop';
      stopBtn.disabled = isBusy;
      stopBtn.addEventListener('click', () => runAppAction(app, 'stop'));

      leftGroup.append(openLink, restartBtn, stopBtn);
    } else if (isStarting) {
      const startingBtn = document.createElement('button');
      startingBtn.type = 'button';
      startingBtn.className = 'mini-btn starting-pill';
      startingBtn.textContent = 'Starting…';
      startingBtn.disabled = true;

      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'mini-btn danger';
      stopBtn.textContent = '■ Stop';
      stopBtn.disabled = isBusy;
      stopBtn.addEventListener('click', () => runAppAction(app, 'stop'));

      leftGroup.append(startingBtn, stopBtn);
    } else {
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'mini-btn start';
      startBtn.textContent = isBusy ? 'Starting…' : '▶ Start';
      startBtn.disabled = isBusy;
      startBtn.addEventListener('click', () => runAppAction(app, 'start'));

      const startOpenBtn = document.createElement('button');
      startOpenBtn.type = 'button';
      startOpenBtn.className = 'mini-btn open';
      startOpenBtn.textContent = '↗ Start & Open';
      startOpenBtn.disabled = isBusy;
      startOpenBtn.addEventListener('click', () => runAppAction(app, 'start', { openWhenReady: true }));

      leftGroup.append(startBtn, startOpenBtn);
    }

    const rightGroup = document.createElement('div');
    rightGroup.className = 'card-action-group';

    const logsBtn = document.createElement('button');
    logsBtn.type = 'button';
    logsBtn.className = 'mini-btn';
    logsBtn.textContent = 'Logs';
    logsBtn.title = `View output logs for ${app.name}`;
    logsBtn.addEventListener('click', () => openLogsModal(app));
    rightGroup.appendChild(logsBtn);

    actionBar.append(leftGroup, rightGroup);
    shell.appendChild(actionBar);
  }

  if (state.editMode) {
    const editBar = document.createElement('div');
    editBar.className = 'card-edit-bar';

    const moveLeftBtn = document.createElement('button');
    moveLeftBtn.type = 'button';
    moveLeftBtn.className = 'mini-btn';
    moveLeftBtn.textContent = '←';
    moveLeftBtn.title = 'Move earlier';
    moveLeftBtn.disabled = globalIndex <= 0;
    moveLeftBtn.addEventListener('click', () => moveApp(app.id, -1));

    const moveRightBtn = document.createElement('button');
    moveRightBtn.type = 'button';
    moveRightBtn.className = 'mini-btn';
    moveRightBtn.textContent = '→';
    moveRightBtn.title = 'Move later';
    moveRightBtn.disabled = globalIndex >= totalApps - 1;
    moveRightBtn.addEventListener('click', () => moveApp(app.id, 1));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openAppModal(app));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => deleteApp(app));

    editBar.append(moveLeftBtn, moveRightBtn, editBtn, delBtn);
    shell.appendChild(editBar);
  }

  return shell;
}

function renderApps() {
  const filtered = getFilteredApps();
  el.appsRoot.innerHTML = '';

  if (filtered.length === 0) {
    el.emptyState.classList.remove('hidden');
    if (state.config.apps.length === 0) {
      el.emptyTitle.textContent = 'No applications added yet';
      el.emptyDesc.textContent = 'Add your first hosted application link to build your portal.';
      el.emptyAddBtn.classList.remove('hidden');
    } else {
      el.emptyTitle.textContent = 'No matching applications';
      el.emptyDesc.textContent = 'Try a different search term or choose another category.';
      el.emptyAddBtn.classList.add('hidden');
    }
    return;
  }

  el.emptyState.classList.add('hidden');

  const indexMap = new Map(state.config.apps.map((app, i) => [app.id, i]));
  const totalApps = state.config.apps.length;
  const shouldGroup = state.selectedCategory === 'All' && !state.searchQuery.trim();

  if (shouldGroup) {
    const groups = new Map();
    for (const app of filtered) {
      const cat = app.category || 'General';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(app);
    }

    for (const [cat, apps] of groups.entries()) {
      const section = document.createElement('div');
      section.className = 'category-section';

      const header = document.createElement('div');
      header.className = 'section-header';

      const title = document.createElement('h2');
      title.className = 'section-title';
      title.textContent = `${cat} (${apps.length})`;

      const line = document.createElement('div');
      line.className = 'section-line';

      header.append(title, line);

      const grid = document.createElement('div');
      grid.className = 'apps-grid';
      for (const app of apps) {
        grid.appendChild(createAppCard(app, indexMap.get(app.id), totalApps));
      }

      section.append(header, grid);
      el.appsRoot.appendChild(section);
    }
  } else {
    const grid = document.createElement('div');
    grid.className = 'apps-grid';
    for (const app of filtered) {
      grid.appendChild(createAppCard(app, indexMap.get(app.id), totalApps));
    }
    el.appsRoot.appendChild(grid);
  }
}

function renderAll() {
  renderHeader();
  renderCategories();
  renderApps();
}

function openAppModal(app = null) {
  if (app) {
    el.appModalTitle.textContent = 'Edit Application';
    el.appId.value = app.id;
    el.appName.value = app.name;
    el.appIcon.value = app.icon || '';
    el.appUrl.value = app.url;
    el.appCategory.value = app.category || 'General';
    el.appColor.value = app.color || '#38bdf8';
    el.appDescription.value = app.description || '';
    el.appCheckHealth.checked = app.checkHealth !== false;
    el.appLaunchCwd.value = app.launch?.cwd || '';
    el.appLaunchCommand.value = app.launch?.command || '';
    el.appLaunchArgs.value = formatArgsString(app.launch?.args);
    el.appLaunchReadyPath.value = app.launch?.readyPath || '';
    el.appLaunchAutoStart.checked = app.launch?.autoStart !== false;
    el.deleteAppInModalBtn.classList.remove('hidden');
  } else {
    el.appModalTitle.textContent = 'Add Application';
    el.appId.value = '';
    el.appName.value = '';
    el.appIcon.value = '';
    el.appUrl.value = '';
    el.appCategory.value = state.selectedCategory !== 'All' ? state.selectedCategory : 'General';
    el.appColor.value = COLOR_PRESETS[state.config.apps.length % COLOR_PRESETS.length];
    el.appDescription.value = '';
    el.appCheckHealth.checked = true;
    el.appLaunchCwd.value = '';
    el.appLaunchCommand.value = '';
    el.appLaunchArgs.value = '';
    el.appLaunchReadyPath.value = '';
    el.appLaunchAutoStart.checked = true;
    el.deleteAppInModalBtn.classList.add('hidden');
  }

  el.appModal.showModal();
  el.appName.focus();
}

function openSettingsModal() {
  el.settingTitle.value = state.config.siteTitle || 'App Hub';
  el.settingSubtitle.value = state.config.siteSubtitle || '';
  el.settingOpenNewTab.checked = state.config.openInNewTab !== false;
  el.settingCheckStatus.checked = state.config.checkStatus !== false;
  el.adminTokenSection.classList.toggle('hidden', !state.authRequired);
  el.settingAdminToken.value = sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
  el.settingsModal.showModal();
}

async function moveApp(id, delta) {
  const apps = [...state.config.apps];
  const idx = apps.findIndex((a) => a.id === id);
  const nextIdx = idx + delta;
  if (idx < 0 || nextIdx < 0 || nextIdx >= apps.length) return;

  const [moved] = apps.splice(idx, 1);
  apps.splice(nextIdx, 0, moved);
  const ok = await persistConfig({ ...state.config, apps });
  if (ok) showToast(`Moved ${moved.name}`);
}

async function deleteApp(app) {
  if (!window.confirm(`Delete "${app.name}" from your portal?`)) return;
  const apps = state.config.apps.filter((item) => item.id !== app.id);
  const ok = await persistConfig({ ...state.config, apps });
  if (ok) showToast(`Deleted ${app.name}`);
}

function initQuickPickers() {
  el.iconQuickPicks.innerHTML = '';
  for (const emoji of ICON_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-chip';
    btn.textContent = emoji;
    btn.addEventListener('click', () => {
      el.appIcon.value = emoji;
    });
    el.iconQuickPicks.appendChild(btn);
  }

  el.colorSwatches.innerHTML = '';
  for (const hex of COLOR_PRESETS) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'color-swatch';
    swatch.style.background = hex;
    swatch.title = hex;
    swatch.addEventListener('click', () => {
      el.appColor.value = hex;
    });
    el.colorSwatches.appendChild(swatch);
  }
}

function bindEvents() {
  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderApps();
  });

  el.addAppBtn.addEventListener('click', () => openAppModal(null));
  el.emptyAddBtn.addEventListener('click', () => openAppModal(null));

  const toggleEditMode = () => {
    state.editMode = !state.editMode;
    renderHeader();
    renderApps();
  };
  el.editModeBtn.addEventListener('click', toggleEditMode);
  el.doneEditBtn.addEventListener('click', toggleEditMode);

  el.refreshStatusBtn.addEventListener('click', () => refreshStatuses(true));
  el.startAllBtn.addEventListener('click', startAllLocalApps);
  el.stopAllBtn.addEventListener('click', stopAllLocalApps);
  el.scanDriveBtn.addEventListener('click', scanVolumeForApps);
  el.refreshLogsBtn.addEventListener('click', () => {
    if (state.activeLogsAppId) fetchAndRenderLogs(state.activeLogsAppId);
  });
  el.logsModal.addEventListener('close', () => {
    state.activeLogsAppId = null;
    if (state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
  });

  el.viewToggleBtn.addEventListener('click', () => {
    applyViewMode(state.viewMode === 'grid' ? 'list' : 'grid');
  });

  el.themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  el.settingsBtn.addEventListener('click', openSettingsModal);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.closeModal);
      if (target) target.close();
    });
  });

  el.deleteAppInModalBtn.addEventListener('click', async () => {
    const app = state.config.apps.find((a) => a.id === el.appId.value);
    if (!app) return;
    el.appModal.close();
    await deleteApp(app);
  });

  el.appForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = el.appUrl.value.trim();
    if (!isValidHttpUrl(rawUrl)) {
      showToast('URL must start with http:// or https://', true);
      el.appUrl.focus();
      return;
    }

    const entry = {
      id: el.appId.value || `app-${Date.now().toString(36)}`,
      name: el.appName.value.trim(),
      url: rawUrl,
      category: el.appCategory.value.trim() || 'General',
      icon: el.appIcon.value.trim(),
      color: el.appColor.value || '#38bdf8',
      description: el.appDescription.value.trim(),
      checkHealth: el.appCheckHealth.checked,
    };

    const launchCommand = el.appLaunchCommand.value.trim();
    if (launchCommand) {
      entry.launch = {
        command: launchCommand,
        args: parseArgsInput(el.appLaunchArgs.value),
        cwd: el.appLaunchCwd.value.trim(),
        autoStart: el.appLaunchAutoStart.checked,
      };
      const readyPath = el.appLaunchReadyPath.value.trim();
      if (readyPath) entry.launch.readyPath = readyPath;
    }

    const existingIdx = state.config.apps.findIndex((a) => a.id === entry.id);
    const apps = [...state.config.apps];
    if (existingIdx >= 0) {
      apps[existingIdx] = entry;
    } else {
      apps.push(entry);
    }

    const ok = await persistConfig({ ...state.config, apps });
    if (ok) {
      el.appModal.close();
      showToast(existingIdx >= 0 ? `Updated ${entry.name}` : `Added ${entry.name}`);
      if (state.serverMode && state.config.checkStatus && entry.checkHealth) {
        refreshStatuses(false);
      }
    }
  });

  el.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.authRequired) {
      const token = el.settingAdminToken.value.trim();
      if (token) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    }

    const nextConfig = {
      ...state.config,
      siteTitle: el.settingTitle.value.trim() || 'App Hub',
      siteSubtitle: el.settingSubtitle.value.trim(),
      openInNewTab: el.settingOpenNewTab.checked,
      checkStatus: el.settingCheckStatus.checked,
    };

    const ok = await persistConfig(nextConfig);
    if (ok) {
      el.settingsModal.close();
      showToast('Settings saved');
      startStatusPolling();
      if (nextConfig.checkStatus) refreshStatuses(false);
    }
  });

  el.exportJsonBtn.addEventListener('click', () => {
    const blob = new Blob([`${JSON.stringify(state.config, null, 2)}\n`], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'apps.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported apps.json');
  });

  el.importJsonInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.apps)) {
        throw new Error('JSON file must include an "apps" array.');
      }
      const ok = await persistConfig(parsed);
      if (ok) {
        el.settingsModal.close();
        showToast(`Imported ${state.config.apps.length} applications`);
        if (state.serverMode && state.config.checkStatus) refreshStatuses(false);
      }
    } catch (err) {
      showToast(err.message || 'Invalid JSON file.', true);
    }
  });

  document.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    if ((e.key === '/' && !isTyping) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      el.searchInput.focus();
      el.searchInput.select();
      return;
    }

    if (e.key.toLowerCase() === 'n' && !isTyping && !el.appModal.open && !el.settingsModal.open && !el.logsModal.open) {
      e.preventDefault();
      openAppModal(null);
      return;
    }

    if (e.key === 'Escape' && document.activeElement === el.searchInput && el.searchInput.value) {
      el.searchInput.value = '';
      state.searchQuery = '';
      renderApps();
    }
  });
}

applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'dark');
applyViewMode(state.viewMode);
initQuickPickers();
bindEvents();
updateClock();
setInterval(updateClock, 1000);
loadConfig();
