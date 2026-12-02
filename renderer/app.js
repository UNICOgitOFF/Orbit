const $ = s => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLORS = ['#7c8cff', '#b07cff', '#3ddcff', '#ff7cc8', '#18d98b'];
const NAV = [['library', 'Библиотека', '🎮'], ['stats', 'Статистика', '📊'], ['sites', 'Сайты', '🌐'], ['settings', 'Настройки', '⚙️']];
const D = 864e5;
let db, view = 'library', q = '', sort = 'time', type = 'all', period = 7, live = new Set(), busy = false;

const fmt = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} ч ${m} мин` : `${m} мин`; };
const sum = (f, from = 0, to = Infinity) => db.sessions.filter(f).reduce((a, s) => a + Math.max(0, Math.min(s.end, to) - Math.max(s.start, from)) / 1000, 0);
const own = (k, id) => sum(s => s.type == k && s.id == id);
const lastRun = (k, id) => Math.max(0, ...db.sessions.filter(s => s.type == k && s.id == id).map(s => s.end));
const sod = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const persist = () => orbit.patch({ games: db.games, sites: db.sites, settings: db.settings });
const toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); setTimeout(() => e.classList.remove('on'), 2200); };
const modal = html => { const m = $('#modal'); busy = !!html; m.hidden = !html; m.innerHTML = html ? `<div class="box">${html}</div>` : ''; if (html) m.onmousedown = e => { if (e.target === m) modal(''); }; };

function theme() {
  const s = db.settings;
  document.documentElement.style.setProperty('--a', s.accent);
  document.documentElement.style.setProperty('--cw', (s.cw || 220) + 'px');
  document.body.classList.toggle('calm', !!s.calm);
}

// ---------- Каркас ----------
function go(v) {
  view = v; q = '';
  $('#nav').innerHTML = NAV.map(n => `<button data-v="${n[0]}" class="${n[0] == v ? 'on' : ''}">${n[2]} ${n[1]}</button>`).join('');
  $('#nav').onclick = e => e.target.dataset.v && go(e.target.dataset.v);
  const title = NAV.find(n => n[0] == v)[1];
  let ctl = '';
  if (v == 'library') ctl = `<input id="q" placeholder="Поиск игры"><select id="sort"><option value="time">По времени</option><option value="last">По запуску</option><option value="name">По алфавиту</option></select>
    <button class="btn" id="manual">Добавить вручную</button><button class="btn pri" id="find">Найти игры</button>`;
  if (v == 'sites') ctl = `<input id="q" placeholder="Поиск сайта"><button class="btn pri" id="addsite">Добавить сайт</button>`;
  $('#top').innerHTML = `<h1>${title}</h1>${ctl}`;
  if ($('#q')) $('#q').oninput = e => { q = e.target.value; draw(); };
  if ($('#sort')) { $('#sort').value = sort; $('#sort').onchange = e => { sort = e.target.value; draw(); }; }
  if ($('#find')) $('#find').onclick = scanFlow;
  if ($('#manual')) $('#manual').onclick = async () => { const r = await orbit.pickExe(); if (r) edit('game', { id: uid(), name: r.name, exe: r.exe, icon: r.icon }, true); };
  if ($('#addsite')) $('#addsite').onclick = () => edit('site', { id: uid(), name: '', keyword: '' }, true);
  $('#view').style.animation = 'none'; void $('#view').offsetWidth; $('#view').style.animation = '';
  draw();
}
function draw() { ({ library: () => collection('game'), sites: () => collection('site'), stats, settings })[view](); }

// ---------- Библиотека и сайты ----------
const coverHtml = it => it.cover ? `<div class="cv" style="background-image:url('${it.cover}')"></div>`
  : `<div class="cv">${it.icon ? `<img class="ic" src="${it.icon}">` : esc((it.name || '?')[0].toUpperCase())}</div>`;
function collection(kind) {
  const arr = kind == 'game' ? db.games : db.sites;
  const l = arr.filter(x => x.name.toLowerCase().includes(q.toLowerCase()));
  l.sort((a, b) => (!!b.fav - !!a.fav) || (sort == 'time' ? own(kind, b.id) - own(kind, a.id) : sort == 'last' ? lastRun(kind, b.id) - lastRun(kind, a.id) : a.name.localeCompare(b.name)));
  if (!arr.length) return $('#view').innerHTML = `<div class="empty"><h2>${kind == 'game' ? 'Здесь пока нет игр' : 'Сайтов пока нет'}</h2><p>${kind == 'game' ? 'Нажми «Найти игры» — Orbit просмотрит папки Steam, Epic и GOG.' : 'Добавь сайт и ключевое слово из заголовка вкладки, например «YouTube».'}</p></div>`;
  $('#view').innerHTML = `<div class="grid">${l.map(x => {
    const on = live.has(kind + ':' + x.id), last = lastRun(kind, x.id);
    return `<div class="card" data-id="${x.id}">${coverHtml(x)}${on ? '<span class="live">Сейчас в деле</span>' : ''}${x.fav ? '<span class="fav">★</span>' : ''}
      ${kind == 'game' ? '<button class="btn pri play">▶ Запуск</button>' : ''}
      <div class="info"><b>${esc(x.name)}</b><small>${fmt(own(kind, x.id))} · ${last ? new Date(last).toLocaleDateString('ru') : 'ещё не запускалась'}</small></div></div>`;
  }).join('')}</div>`;
  $('#view').querySelector('.grid').onclick = e => {
    const c = e.target.closest('.card'); if (!c) return;
    const it = arr.find(x => x.id == c.dataset.id);
    if (e.target.closest('.play')) return orbit.play(it.exe);
    edit(kind, it, false);
  };
}

// ---------- Редактор и кадрирование 4:3 ----------
function edit(kind, it, isNew) {
  let img = null, z = 1, ox = 0, oy = 0;
  const g = kind == 'game';
  modal(`<h2>${isNew ? 'Новая запись' : 'Изменить'}</h2>
    <label>Название</label><input type="text" id="n" value="${esc(it.name)}">
    ${g ? '' : `<label>Слово из заголовка вкладки (например, YouTube)</label><input type="text" id="k" value="${esc(it.keyword || '')}">`}
    <label>Обложка: выбери файл или перетащи на рамку. Кадр обрежется до 4:3, его можно двигать</label>
    <canvas class="crop" id="cv" width="400" height="300"></canvas>
    <input type="file" id="f" accept="image/png,image/jpeg,image/webp" style="margin-top:8px">
    <label>Масштаб</label><input type="range" id="z" min="1" max="3" step="0.02" value="1" style="width:100%;accent-color:var(--a)">
    <label><input type="checkbox" id="fav" ${it.fav ? 'checked' : ''}> В избранное</label>
    <div class="acts">${isNew ? '' : '<button class="btn del" id="del">Удалить</button>'}<button class="btn" id="cancel">Отмена</button><button class="btn pri" id="ok">Сохранить</button></div>`);
  const cv = $('#cv');
  const paint = (c, W, H) => {
    const k = W / 400, x = c.getContext('2d'); c.width = W; c.height = H; x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    if (!img) { if (it.cover) { const i = new Image(); i.onload = () => { x.drawImage(i, 0, 0, W, H); }; i.src = it.cover; } return; }
    const sc = Math.max(W / img.width, H / img.height) * z, w = img.width * sc, h = img.height * sc, mx = (w - W) / 2, my = (h - H) / 2;
    ox = Math.max(-mx / k, Math.min(mx / k, ox)); oy = Math.max(-my / k, Math.min(my / k, oy));
    x.drawImage(img, (W - w) / 2 + ox * k, (H - h) / 2 + oy * k, w, h);
  };
  const open = file => { if (!file || !file.type.startsWith('image/')) return; const i = new Image(); i.onload = () => { img = i; z = 1; ox = oy = 0; $('#z').value = 1; paint(cv, 400, 300); }; i.src = URL.createObjectURL(file); };
  paint(cv, 400, 300);
  $('#f').onchange = e => open(e.target.files[0]);
  cv.ondragover = e => e.preventDefault(); cv.ondrop = e => { e.preventDefault(); open(e.dataTransfer.files[0]); };
  $('#z').oninput = e => { z = +e.target.value; paint(cv, 400, 300); };
  cv.onmousedown = e => { if (!img) return; cv.style.cursor = 'grabbing'; const r = 400 / cv.getBoundingClientRect().width; let lx = e.clientX, ly = e.clientY;
    const mv = m => { ox += (m.clientX - lx) * r; oy += (m.clientY - ly) * r; lx = m.clientX; ly = m.clientY; paint(cv, 400, 300); };
    const up = () => { cv.style.cursor = ''; removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up); };
  $('#cancel').onclick = () => modal('');
  if ($('#del')) $('#del').onclick = () => { if (confirm('Удалить «' + it.name + '»? История времени тоже будет скрыта.')) { const a = g ? 'games' : 'sites'; db[a] = db[a].filter(x => x.id != it.id); persist(); modal(''); draw(); } };
  $('#ok').onclick = async () => {
    const name = $('#n').value.trim(); if (!name) return toast('Введи название');
    if (!g && !$('#k').value.trim()) return toast('Введи слово из заголовка вкладки');
    it.name = name; it.fav = $('#fav').checked; if (!g) it.keyword = $('#k').value.trim();
    if (img) { const o = document.createElement('canvas'); paint(o, 800, 600); it.cover = await orbit.cover(it.id, o.toDataURL('image/jpeg', .9)); }
    const a = g ? 'games' : 'sites'; if (isNew) db[a].push(it);
    await persist(); modal(''); draw();
  };
}

// ---------- Поиск игр с подтверждением ----------
async function scanFlow() {
  modal('<h2>Ищу игры…</h2><p id="sp" style="color:var(--m)">Просматриваю папки</p>');
  orbit.onScan(n => { const e = $('#sp'); if (e) e.textContent = n; });
  const found = await orbit.scan();
  if (!$('#modal') || $('#modal').hidden) return;
  if (!found.length) return modal(`<h2>Ничего не найдено</h2><p style="color:var(--m)">Добавь папку с играми, и поиск пройдёт по ней.</p>
    <div class="acts"><button class="btn" id="fold">Добавить папку</button><button class="btn pri" id="cancel">Закрыть</button></div>`), bind();
  modal(`<h2>Нашёл ${found.length}. Добавляем?</h2><div class="acts" style="margin:0 0 8px;justify-content:flex-start"><button class="btn" id="all">Выбрать все</button><button class="btn" id="none">Снять все</button><button class="btn" id="fold">Добавить папку</button></div>
    <div class="list">${found.map((f, i) => `<div class="item"><input type="checkbox" data-i="${i}" ${f.added ? 'disabled' : 'checked'}>${f.icon ? `<img src="${f.icon}" width="28" height="28">` : ''}
      <div style="flex:1;min-width:0"><input type="text" data-n="${i}" value="${esc(f.name)}" style="width:100%"><small>${f.added ? 'Уже в библиотеке · ' : ''}${esc(f.exe)}</small></div></div>`).join('')}</div>
    <div class="acts"><button class="btn" id="cancel">Отмена</button><button class="btn pri" id="add">Добавить выбранные</button></div>`);
  const cbs = () => [...document.querySelectorAll('input[data-i]:not(:disabled)')];
  $('#all').onclick = () => cbs().forEach(c => c.checked = true);
  $('#none').onclick = () => cbs().forEach(c => c.checked = false);
  $('#add').onclick = async () => {
    let n = 0;
    cbs().filter(c => c.checked).forEach(c => { const f = found[c.dataset.i]; db.games.push({ id: uid(), name: document.querySelector(`input[data-n="${c.dataset.i}"]`).value.trim() || f.name, exe: f.exe, icon: f.icon }); n++; });
    await persist(); modal(''); draw(); toast(`Добавлено игр: ${n}`);
  };
  bind();
  function bind() {
    $('#cancel').onclick = () => modal('');
    $('#fold').onclick = async () => { const p = await orbit.pickFolder(); if (p) { db.settings.folders.push(p); await persist(); scanFlow(); } };
  }
}

// ---------- Статистика ----------
function stats() {
  const f = s => type == 'all' || s.type == type, s0 = sod();
  const from = period ? s0 - (period - 1) * D : 0;
  const days = [...Array(7)].map((_, i) => { const d = s0 - (6 - i) * D; return [new Date(d).toLocaleDateString('ru', { weekday: 'short' }), sum(f, d, d + D)]; });
  const mx = Math.max(1, ...days.map(d => d[1]));
  const items = [...(type == 'site' ? [] : db.games.map(x => ['game', x])), ...(type == 'game' ? [] : db.sites.map(x => ['site', x]))]
    .map(([k, x]) => [x.name, sum(s => s.type == k && s.id == x.id, from)]).filter(r => r[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const top = items[0]?.[1] || 1;
  $('#view').innerHTML = `<div class="set" style="margin-top:0"><select id="t"><option value="all">Игры и сайты</option><option value="game">Только игры</option><option value="site">Только сайты</option></select>
    <select id="p"><option value="1">Сегодня</option><option value="7">7 дней</option><option value="30">30 дней</option><option value="0">Всё время</option></select></div>
    <div class="stats">${[['Сегодня', s0], ['Неделя', s0 - 6 * D], ['Месяц', s0 - 29 * D], ['Всё время', 0]].map(([n, fr]) => `<div class="stat"><small>${n}</small><b>${fmt(sum(f, fr))}</b></div>`).join('')}</div>
    <div class="panel"><h3>Последние 7 дней</h3><div class="bars">${days.map(d => `<div><i style="height:${Math.max(3, d[1] / mx * 140)}px"></i>${d[0]}<br>${d[1] ? fmt(d[1]) : '—'}</div>`).join('')}</div></div>
    <div class="panel"><h3>Топ-5 за период</h3>${items.length ? items.map(r => `<div class="row"><span>${esc(r[0])}</span><div class="track"><i style="width:${r[1] / top * 100}%"></i></div><small>${fmt(r[1])}</small></div>`).join('') : '<p style="color:var(--m)">За этот период ещё нет данных. Запусти игру, и Orbit начнёт считать.</p>'}</div>`;
  $('#t').value = type; $('#p').value = period;
  $('#t').onchange = e => { type = e.target.value; stats(); }; $('#p').onchange = e => { period = +e.target.value; stats(); };
}

// ---------- Настройки ----------
function settings() {
  const s = db.settings;
  $('#view').innerHTML = `<div class="panel"><h3>Оформление</h3><div class="set">${COLORS.map(c => `<span class="sw ${c == s.accent ? 'on' : ''}" data-c="${c}" style="background:${c}"></span>`).join('')}</div>
    <div class="set"><label><input type="checkbox" id="calm" ${s.calm ? 'checked' : ''}> Спокойный режим (без анимированного фона)</label></div>
    <div class="set">Размер карточек <input type="range" id="cw" min="160" max="320" value="${s.cw || 220}" style="accent-color:var(--a)"></div></div>
    <div class="panel"><h3>Работа</h3><div class="set"><label><input type="checkbox" id="auto" ${s.autostart ? 'checked' : ''}> Запускать вместе с Windows</label></div>
    <div class="set"><label><input type="checkbox" id="nt" ${s.notify ? 'checked' : ''}> Уведомления о начале и конце сессии</label></div></div>
    <div class="panel"><h3>Папки для поиска игр</h3>${s.folders.map((p, i) => `<div class="row"><span style="flex:1">${esc(p)}</span><button class="btn del" data-rm="${i}">Убрать</button></div>`).join('') || '<small style="color:var(--m)">Свои папки не добавлены. Steam, Epic и GOG ищутся автоматически.</small>'}
    <div class="set"><button class="btn" id="fold">Добавить папку</button></div>
    <label style="color:var(--m);font-size:13px">Исключения для exe (регулярное выражение)</label><input id="ign" style="width:100%" value="${esc(s.ignore)}"></div>
    <div class="panel"><h3>Отладка сайтов</h3><p style="color:var(--m);margin-bottom:8px">Так Orbit видит активное окно. Слово для сайта должно быть в заголовке:</p><code id="dbg">…</code></div>`;
  document.querySelectorAll('.sw').forEach(e => e.onclick = () => { s.accent = e.dataset.c; theme(); persist(); settings(); });
  const bind = (id, k, prop = 'checked') => $(id).onchange = e => { s[k] = e.target[prop]; theme(); persist(); };
  bind('#calm', 'calm'); bind('#auto', 'autostart'); bind('#nt', 'notify');
  $('#cw').oninput = e => { s.cw = +e.target.value; theme(); persist(); };
  $('#ign').onchange = e => { try { new RegExp(e.target.value); s.ignore = e.target.value; persist(); } catch { toast('Некорректное выражение'); } };
  $('#fold').onclick = async () => { const p = await orbit.pickFolder(); if (p) { s.folders.push(p); persist(); settings(); } };
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { s.folders.splice(+b.dataset.rm, 1); persist(); settings(); });
}

// ---------- Старт ----------
(async () => {
  const msgs = ['Заправляем ракету…', 'Ищем новые миры…', 'Загружаем сохранения…'];
  let i = 0; const t = setInterval(() => $('#splashMsg').textContent = msgs[++i % 3], 850);
  db = await orbit.get(); theme(); go('library');
  setTimeout(() => { clearInterval(t); $('#splash').classList.add('out'); setTimeout(() => $('#splash').remove(), 800); }, 2700);
  orbit.onLive(v => { live = new Set(v); });
  setInterval(async () => {
    const fresh = await orbit.get(); db.sessions = fresh.sessions;
    if ($('#dbg')) $('#dbg').textContent = await orbit.title() || 'нет активного окна';
    else if (!busy && (view == 'library' || view == 'sites' || view == 'stats') && document.activeElement.tagName != 'INPUT') draw();
  }, 5000);
})();
