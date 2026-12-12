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
  authRequired: false,
  statusTimer: null,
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
  deleteAppInModalBtn: document.getElementById('deleteAppInModalBtn'),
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

async function refreshStatuses(manual = false) {
  if (!state.serverMode) {
    el.lastCheckedText.textContent = 'Status check needs Node server';
    return;
  }
  if (!state.config.checkStatus && !manual) {
    el.lastCheckedText.textContent = 'Status check disabled';
    return;
  }

  el.refreshStatusBtn.classList.add('spin');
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
  if (state.serverMode && state.config.checkStatus) {
    state.statusTimer = setInterval(() => {
      if (!document.hidden) refreshStatuses(false);
    }, 30000);
  }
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
  const shell = document.createElement('div');
  shell.className = state.editMode ? 'card-shell is-editing' : 'card-shell';

  const link = document.createElement('a');
  link.className = 'app-card';
  link.href = isValidHttpUrl(app.url) ? app.url : '#';
  link.style.setProperty('--card-accent', app.color || '#38bdf8');
  if (state.config.openInNewTab) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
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

  if (state.serverMode && state.config.checkStatus && app.checkHealth !== false) {
    const info = state.statuses[app.id];
    const badge = document.createElement('span');
    badge.className = 'status-badge';

    const dot = document.createElement('span');
    dot.className = 'status-dot';

    const text = document.createElement('span');
    if (info?.status === 'online') {
      badge.classList.add('online');
      text.textContent = info.latencyMs != null ? `${info.latencyMs}ms` : 'online';
    } else if (info?.status === 'degraded') {
      badge.classList.add('degraded');
      text.textContent = info.statusCode ? `${info.statusCode}` : 'warn';
    } else if (info?.status === 'offline') {
      badge.classList.add('offline');
      text.textContent = 'offline';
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

    if (e.key.toLowerCase() === 'n' && !isTyping && !el.appModal.open && !el.settingsModal.open) {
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
