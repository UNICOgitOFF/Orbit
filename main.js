const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, Notification } = require('electron');
const fs = require('fs'), fp = fs.promises, path = require('path');
let win, tray, quitting = false, db, file, lastTitle = '', imp = {};
const running = new Map();
const DEF = () => ({ games: [], sites: [], sessions: [], settings: {
  accent: '#7c8cff', autostart: false, notify: true, folders: [],
  ignore: 'unins|setup|install|update|patch|crash|report|redist|dxsetup|directx|easyanticheat|eac|helper|launcher|cef|dotnet|notification' } });

function load() {
  file = path.join(app.getPath('userData'), 'orbit.json');
  try { db = Object.assign(DEF(), JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch (e) {
    if (fs.existsSync(file)) fs.renameSync(file, file + '.broken-' + Date.now()); // повреждённый файл не теряем
    db = DEF();
  }
  fs.mkdirSync(path.join(app.getPath('userData'), 'covers'), { recursive: true });
}
const save = () => { try { fs.writeFileSync(file, JSON.stringify(db)); } catch (e) { console.error('save', e); } };
const notify = (t, b) => db.settings.notify && Notification.isSupported() && new Notification({ title: t, body: b, silent: true }).show();

function createWindow() {
  win = new BrowserWindow({ width: 1280, height: 800, minWidth: 980, minHeight: 640, backgroundColor: '#070a14',
    autoHideMenuBar: true, title: 'Orbit', webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  win.loadFile('renderer/index.html');
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // сворачиваем в трей
}

async function trayInit() {
  const icon = await app.getFileIcon(process.execPath);
  tray = new Tray(icon);
  tray.setToolTip('Orbit');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть Orbit', click: () => win.show() },
    { label: 'Выйти', click: () => { quitting = true; save(); app.quit(); } }]));
  tray.on('click', () => win.show());
}

// ---------- Трекинг ----------
async function tick() {
  try {
    imp.ps ||= (await import('ps-list')).default;
    imp.aw ||= (await import('active-win')).default;
    const procs = new Set((await imp.ps()).map(p => p.name.toLowerCase()));
    const aw = await imp.aw().catch(() => null);
    const now = Date.now(), live = new Set();
    lastTitle = aw ? `${aw.owner?.name || '?'} — ${aw.title}` : '';
    for (const g of db.games) if (procs.has(path.basename(g.exe).toLowerCase())) live.add('game:' + g.id);
    if (aw && /chrome|edge|firefox|opera|brave|yandex|vivaldi/i.test(aw.owner?.name || aw.owner?.path || '')) {
      const t = (aw.title || '').toLowerCase();
      for (const s of db.sites) if (s.keyword && t.includes(s.keyword.toLowerCase())) live.add('site:' + s.id);
    }
    for (const k of live) {
      let s = running.get(k);
      if (!s) {
        const [type, id] = k.split(':');
        s = { type, id, start: now, end: now };
        db.sessions.push(s); running.set(k, s);
        const it = (type === 'game' ? db.games : db.sites).find(x => x.id === id);
        notify('Orbit', `Старт: ${it?.name}`);
      }
      s.end = now; // сессия дописывается каждый тик — при аварии данные не потеряются
    }
    for (const [k, s] of running) if (!live.has(k)) { running.delete(k); notify('Orbit', `Сессия завершена: ${Math.round((s.end - s.start) / 60000)} мин`); }
    save();
    win?.webContents.send('live', [...live]);
  } catch (e) { console.error('tick', e); }
}

// ---------- Поиск игр ----------
async function exes(dir, depth = 3) {
  let out = [];
  try {
    for (const e of await fp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth > 0) out = out.concat(await exes(p, depth - 1));
      else if (/\.exe$/i.test(e.name)) out.push(p);
    }
  } catch { /* нет доступа — пропускаем */ }
  return out;
}
async function roots() {
  const r = [...db.settings.folders];
  for (const s of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) {
    r.push(path.join(s, 'steamapps', 'common'));
    try {
      const t = await fp.readFile(path.join(s, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of t.matchAll(/"path"\s+"([^"]+)"/g)) r.push(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common'));
    } catch {}
  }
  for (const d of 'CDEFG') r.push(`${d}:\\Epic Games`, `${d}:\\GOG Games`, `${d}:\\Games`, `${d}:\\SteamLibrary\\steamapps\\common`);
  r.push('C:\\Program Files\\Epic Games');
  return [...new Set(r)].filter(p => fs.existsSync(p));
}
ipcMain.handle('scan', async () => {
  const bad = new RegExp(db.settings.ignore, 'i'), found = [], have = new Set(db.games.map(g => g.exe.toLowerCase()));
  for (const root of await roots()) {
    let dirs = [];
    try { dirs = (await fp.readdir(root, { withFileTypes: true })).filter(d => d.isDirectory()); } catch { continue; }
    for (const d of dirs) {
      win.webContents.send('scan:progress', d.name);
      const list = (await exes(path.join(root, d.name))).filter(p => !bad.test(path.basename(p)));
      let best = null, size = 0;
      for (const p of list) { try { const s = (await fp.stat(p)).size; if (s > size) { size = s; best = p; } } catch {} }
      if (best) found.push({ name: d.name, exe: best, added: have.has(best.toLowerCase()),
        icon: (await app.getFileIcon(best, { size: 'normal' }).catch(() => null))?.toDataURL() });
    }
  }
  return found;
});

// ---------- IPC ----------
ipcMain.handle('db:get', () => db);
ipcMain.handle('db:patch', (_, p) => { for (const k of ['games', 'sites', 'settings']) if (p[k]) db[k] = p[k];
  app.setLoginItemSettings({ openAtLogin: !!db.settings.autostart }); save(); return true; });
ipcMain.handle('cover', async (_, id, data) => {
  const f = path.join(app.getPath('userData'), 'covers', id + '.jpg');
  await fp.writeFile(f, Buffer.from(data.split(',')[1], 'base64'));
  return 'file:///' + f.replace(/\\/g, '/') + '?t=' + Date.now();
});
ipcMain.handle('pick:exe', async () => {
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Игра', extensions: ['exe'] }], properties: ['openFile'] });
  if (r.canceled) return null;
  const exe = r.filePaths[0];
  return { exe, name: path.basename(exe, '.exe'), icon: (await app.getFileIcon(exe, { size: 'normal' }).catch(() => null))?.toDataURL() };
});
ipcMain.handle('pick:folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('play', (_, p) => shell.openPath(p));
ipcMain.handle('title', () => lastTitle);

app.whenReady().then(async () => {
  if (!app.requestSingleInstanceLock()) return app.quit();
  load(); createWindow(); trayInit(); tick(); setInterval(tick, 5000);
});
app.on('second-instance', () => win?.show());
app.on('before-quit', () => { quitting = true; save(); });
