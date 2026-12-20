// JadeKey admin client tools. Deploy with production Firestore private client
// index and append-only audit rules. Edits and audit entries use one commit.

function fsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { doubleValue: v };
  return { stringValue: String(v) };
}
function asDocument(data) {
  return { fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, fsValue(v)])) };
}
const safe = v => String(v ?? '').toLowerCase();

// Resolve the selected catalog record, never its editable text (PW3 also matches PW32).
export function linkedActivation(all, source) {
  if (!source?.id || source.mode || source.of) return null;
  const current = all.find(s => s.id === source.id && !s.of && !s.mode);
  if (!current || current.g !== source.g) return { ambiguous: true };
  const same = s => !!source.g && source.g === s.g;
  const candidates = all.filter(s => !s.of && s.mode &&
    (s.catalogId === source.id || (!s.catalogId && same(s))));
  if (!candidates.length && !current.consumed) return null;
  const main = candidates[0];
  if (candidates.length !== 1 || !main.owner || !same(main) ||
      (!main.catalogId && all.filter(s => !s.of && !s.mode && same(s)).length !== 1)) {
    return { ambiguous: true };
  }
  const sides = all.filter(s => s.of === main.id);
  if (sides.some(s => s.owner !== main.owner || s.mode !== main.mode)) return { ambiguous: true };
  return { main, sides, catalog: current };
}

// Never use a reporting match to change a stone or reassign its owner.
export function reconcileActivations(docs, records) {
  const main = docs.filter(s => !s.of);
  const catalog = new Map(main.filter(s => !s.mode).map(s => [s.id, s]));
  const patterns = new Map();
  for (const s of catalog.values()) {
    if (s.g) patterns.set(s.g, patterns.has(s.g) ? null : s);
  }
  const emails = new Map(records.filter(r => r.verified === true && r.id === r.owner && r.email)
    .map(r => [r.id, r.email]));
  const linked = new Set();
  const active = main.filter(s => s.mode).map(main => {
    let source = main.catalogId ? catalog.get(main.catalogId) : patterns.get(main.g);
    if (source?.g && main.g && source.g !== main.g) source = null;
    if (source) linked.add(source.id);
    return { main, source, email: emails.get(main.owner) };
  }).sort((a,b) => (b.main.time || 0) - (a.main.time || 0));
  const sold = [...catalog.values()].filter(s => s.shopState === 'sold');
  return { active, sold: sold.length, pending: sold.filter(s => !linked.has(s.id)) };
}

export function initJadeKeyAdmin(ctx) {
  const root = `projects/${ctx.project}/databases/(default)/documents`;
  const api = `https://firestore.googleapis.com/v1/${root}`;
  const groups = () => {
    const all = ctx.getStones();
    const catalog = new Map();
    for (const source of all.filter(s => !s.of && !s.mode && !s.owner)) {
      const linked = linkedActivation(all, source);
      if (linked?.main) catalog.set(linked.main.id, source);
    }
    return all.filter(s => s.mode && !s.of && s.owner).map(s => ({
      main: s, sides: all.filter(b => b.of === s.id),
      catalog: catalog.get(s.id) || null
    }));
  };
  let clients = [], details = new Map(), listing = false;

  async function apiCall(method, suffix, payload, { allow404 = false, timeoutMs = 12000 } = {}) {
    if (!ctx.isAdmin()) throw new Error('Нужен вход администратора');
    const token = await ctx.getAdminToken();
    if (!ctx.isAdmin() || !token) throw new Error('Сессия администратора истекла');
    const url = `${api}${suffix}${suffix.includes('?') ? '&' : '?'}key=${encodeURIComponent(ctx.firebaseKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { method, headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${token}`
      }, body: payload ? JSON.stringify(payload) : undefined, signal: controller.signal });
      if (allow404 && response.status === 404) return null;
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error?.message || `HTTP ${response.status}`);
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Сервер не ответил за отведённое время');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  // Read the activation itself, not the collection cache: loadStones() can
  // swallow read errors and temporarily display an empty collection.
  async function activationIsGone(stoneId) {
    return (await apiCall('GET', `/jk2_stones/${encodeURIComponent(stoneId)}`,
      undefined, { allow404: true, timeoutMs: 9000 })) === null;
  }

  async function loadClients() {
    const result = []; let page = '';
    do {
      const suffix = `/jk2_clients?pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`;
      const data = await apiCall('GET', suffix);
      for (const d of data.documents || []) result.push({ uid: d.name.split('/').pop(), ...ctx.fromFs(d.fields) });
      page = data.nextPageToken || '';
    } while (page);
    if (!ctx.isAdmin()) return;
    clients = result.filter(c => c.verified === true && c.owner === c.uid);
  }

  async function readName(s) {
    if (details.has(s.id)) return details.get(s.id);
    let name = '';
    try {
      const doc = await apiCall('GET', `/jk2_private/${encodeURIComponent(s.id)}`);
      const privateDoc = ctx.fromFs(doc.fields);
      const profile = JSON.parse(privateDoc.profile || '{}');
      name = profile.name || profile.to || '';
    } catch (_) { name = s.name && s.name !== 'Живой камень' ? s.name : ''; }
    if (!ctx.isAdmin()) return '';
    details.set(s.id, name);
    return name;
  }

  function rows() {
    const index = new Map(clients.map(c => [c.uid, c]));
    const grouped = new Map();
    for (const g of groups()) {
      const uid = g.main.owner;
      if (!grouped.has(uid)) grouped.set(uid, { uid, email: index.get(uid)?.email || '', stones: [], name: '' });
      grouped.get(uid).stones.push(g);
    }
    for (const c of clients) if (!grouped.has(c.uid)) grouped.set(c.uid, { uid: c.uid, email: c.email, stones: [], name: '' });
    return [...grouped.values()].sort((a, b) => a.email.localeCompare(b.email) || a.uid.localeCompare(b.uid));
  }

  async function open() {
    if (listing || !ctx.isAdmin()) return;
    listing = true;
    showUnlinked = false;
    ctx.sheet('<div class="sh-name">Клиенты JadeKey</div><p class="sub">Загружаю сведения…</p>');
    try {
      await loadClients();
      // An unlinked owner has no email. Names come from private records,
      // never from the public scanner index.
      for (const g of groups()) await readName(g.main);
      if (ctx.isAdmin()) render();
    } catch (e) {
      ctx.sheet(`<div class="sh-name">Клиенты</div><p class="sub">${ctx.esc(e.message)}</p><button class="btn" id="cliRetry">Повторить</button>`);
      document.getElementById('cliRetry').onclick = () => { listing = false; open(); };
    } finally { listing = false; }
  }

  let showUnlinked = false;
  const stoneLabel = g => g.catalog?.jk || g.catalog?.name || details.get(g.main.id) || 'Живой камень';
  const thumbnail = g => {
    const src = g.main.thumb || g.catalog?.thumb;
    return src ? `<img class="cli-thumb" loading="lazy" src="${ctx.esc(src)}" alt="">` : '';
  };

  function render(query = '') {
    if (!ctx.isAdmin()) return;
    const all = rows();
    const clientRow = c => {
      const name = c.email || c.stones.map(g => details.get(g.main.id)).find(Boolean) || 'Без привязанной почты';
      return `<button class="row cli-row" data-uid="${ctx.esc(c.uid)}"><span><b>${ctx.esc(name)}</b>
        <small>Камней: ${c.stones.length}</small></span>${c.stones.slice(0, 3).map(thumbnail).join('')}</button>`;
    };
    const listHtml = value => {
      const q = safe(value).trim();
      const matches = all.filter(c => !q || [c.uid, c.email, ...c.stones.flatMap(g => [
        details.get(g.main.id), g.main.id, g.catalog?.jk, g.catalog?.name
      ])].some(x => safe(x).includes(q)));
      if (!matches.length) return `<p class="sub">${q ? 'Ничего не найдено' : 'Клиентов пока нет'}</p>`;
      const unlinked = matches.filter(c => !c.email);
      return matches.filter(c => c.email).map(clientRow).join('') + (unlinked.length ?
        `<details id="cliUnlinked" ${q || showUnlinked ? 'open' : ''}><summary>Без подтверждённой почты · ${unlinked.length}</summary>
        <div class="rows">${unlinked.map(clientRow).join('')}</div></details>` : '');
    };
    ctx.sheet(`<div class="sh-head"><div class="sh-name">Клиенты · ${all.length}</div></div>
      <input class="fld" id="cliSearch" aria-label="Поиск клиентов и камней" placeholder="Почта, имя или номер камня" value="${ctx.esc(query)}">
      <div class="rows" id="cliRows">${listHtml(query)}</div>
      <div class="btns"><button class="btn" id="cliClose">Закрыть</button></div>`);
    const bind = current => {
      const section = document.getElementById('cliUnlinked');
      if (section && !current.trim()) section.ontoggle = () => { showUnlinked = section.open; };
      document.querySelectorAll('#cliRows [data-uid]').forEach(b => b.onclick = () => openClient(b.dataset.uid, current));
    };
    const input = document.getElementById('cliSearch');
    input.oninput = () => { document.getElementById('cliRows').innerHTML = listHtml(input.value); bind(input.value); };
    bind(query);
    document.getElementById('cliClose').onclick = ctx.hideSheet;
  }

  function openClient(uid, query = '') {
    if (!ctx.isAdmin()) return;
    const c = rows().find(x => x.uid === uid);
    if (!c) return;
    ctx.sheet(`<div class="sh-head"><div><div class="sh-state">Клиент</div><div class="sh-name">${ctx.esc(c.email || 'Без почты')}</div></div></div>

      <div class="rows">${c.stones.map(g => `<button class="row" data-stone="${ctx.esc(g.main.id)}">${thumbnail(g)}<span>
        <b>${ctx.esc(stoneLabel(g))}</b>
        <small>${ctx.esc(ctx.modeNames[g.main.mode] || g.main.mode)}</small></span></button>`).join('') || '<p class="sub">Камни не найдены</p>'}</div>
      <button class="btn" id="cliBack">Назад к клиентам</button>`);
    document.querySelectorAll('#sheet [data-stone]').forEach(b => b.onclick = () => openStone(c.stones.find(g => g.main.id === b.dataset.stone), uid, query));
    document.getElementById('cliBack').onclick = () => render(query);
  }

  async function commit(writes, event, stone, ownerBefore, ownerAfter, detail = '', refresh = true) {
    const logId = crypto.randomUUID();
    writes.push({ update: { name: `${root}/jk2_adminlog/${logId}`, ...asDocument({
      action: event, stoneId: stone, ownerBefore, ownerAfter: ownerAfter || '',
      actorEmail: ctx.adminEmail, detail, created: Date.now()
    }) }, currentDocument: { exists: false } });
    await apiCall('POST', ':commit', { writes });
    // The private profile survives mode changes and ownership corrections.
    // Do not replace its actual name with the generic public stone name.
    if (event === 'reset' || event === 'profile') details.delete(stone);
    if (refresh && ctx.isAdmin()) {
      await ctx.loadStones();
      await loadClients();
    }
  }

  function updateWrite(collection, id, patch, updateTime = '') {
    return { update: { name: `${root}/${collection}/${id}`, ...asDocument(patch) },
      updateMask: { fieldPaths: Object.keys(patch) },
      currentDocument: updateTime ? { updateTime } : { exists: true } };
  }
  function deleteWrite(collection, id, requireExists = false, updateTime = '') {
    const write = { delete: `${root}/${collection}/${id}` };
    // Auxiliary private/patch documents may already be missing. Requiring
    // each to exist would reject the *entire* atomic reset, including the
    // live stone. Only the main activation must still exist.
    if (updateTime) write.currentDocument = { updateTime };
    else if (requireExists) write.currentDocument = { exists: true };
    return write;
  }

  async function transferStone(group, fromUid, toUid, targetEmail) {
    if (fromUid === toUid) throw new Error('Выбери другого клиента');
    if (!group.catalog) throw new Error('Не найден однозначный исходный каталоговый камень; передача заблокирована');
    // Verify the destination using a fresh server read, not an old UI list.
    const targetDoc = await apiCall('GET', `/jk2_clients/${encodeURIComponent(toUid)}`);
    const target = ctx.fromFs(targetDoc.fields);
    if (target.owner !== toUid || target.verified !== true || target.email !== targetEmail) {
      throw new Error('У нового владельца нет подтверждённого адреса в базе');
    }

    // Updating from a cached collection is unsafe if another administrator
    // has already moved/reset this stone. Read all actual documents and use
    // Firestore updateTime preconditions for the entire atomic commit.
    const stones = [group.main, ...group.sides];
    const fresh = await Promise.all(stones.map(async stone => {
      const doc = await apiCall('GET', `/jk2_stones/${encodeURIComponent(stone.id)}`);
      const record = ctx.fromFs(doc.fields);
      if (record.owner !== fromUid || record.mode !== group.main.mode ||
          (stone.id === group.main.id ? !!record.of : record.of !== group.main.id)) {
        throw new Error('Владение или режим камня уже изменились. Обнови список');
      }
      if (!doc.updateTime) throw new Error('Не удалось подтвердить версию записи камня');
      return { id: stone.id, updateTime: doc.updateTime };
    }));
    const privateDoc = await apiCall('GET', `/jk2_private/${encodeURIComponent(group.main.id)}`,
      undefined, { allow404: true });
    if (!privateDoc) throw new Error('Отсутствует личная запись камня; передача заблокирована');
    if (ctx.fromFs(privateDoc.fields).owner !== fromUid || !privateDoc.updateTime) {
      throw new Error('Личные данные камня изменились. Обнови список');
    }

    const writes = fresh.map(x => updateWrite('jk2_stones', x.id, { owner: toUid }, x.updateTime));
    writes.push(verify('jk2_stones', group.catalog));
    writes.push(updateWrite('jk2_private', group.main.id, {
      owner: toUid, recipient: '', claim: crypto.randomUUID().replace(/-/g, ''),
      claimTry: '', share: false
    }, privateDoc.updateTime));
    await commit(writes, 'transfer', group.main.id, fromUid, toUid,
      `catalog=${group.catalog.id}`, false);
    // A subsequent collection reload may hang on mobile. The atomic server
    // commit itself is already the confirmation; avoid letting UI appear stuck.
    let timer;
    try {
      const loaded = await Promise.race([
        Promise.all([ctx.loadStones(), loadClients()]).then(() => true, () => false),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), ctx.resetRefreshTimeoutMs ?? 8000); })
      ]);
      return loaded && ctx.getStones().find(x => x.id === group.main.id)?.owner === toUid;
    } finally { clearTimeout(timer); }
  }

  // Every edit uses document versions and the existing admin-only audit collection.
  function verify(collection, doc) {
    if (!doc?.id || !doc.updateTime) throw new Error('Обнови коллекцию');
    return { verify: `${root}/${collection}/${doc.id}`, currentDocument: { updateTime: doc.updateTime } };
  }
  function checkedGroup(s) {
    if (!ctx.isAdmin()) throw new Error('Нужен вход администратора');
    const g = groups().find(x => x.main.id === s.id);
    if (!g || !s.updateTime || !s.owner || s.updateTime !== g.main.updateTime ||
        [g.main, ...g.sides].some(x => !x.updateTime || x.owner !== s.owner || x.mode !== s.mode)) {
      throw new Error('Камень изменился. Обнови коллекцию');
    }
    return [g.main, ...g.sides];
  }
  async function readProfile(s) {
    checkedGroup(s);
    const d = await apiCall('GET', '/jk2_private/' + encodeURIComponent(s.id) + '?mask.fieldPaths=owner&mask.fieldPaths=profile');
    const val = ctx.fromFs(d.fields);
    if (!ctx.isAdmin() || !d.updateTime || val.owner !== s.owner) throw new Error('Проверь владельца камня');
    const profile = JSON.parse(val.profile || '{}');
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('Проверь данные профиля');
    return { profile, updateTime: d.updateTime };
  }
  async function saveProfile(s, mode, profile, version) {
    if (!version || !Object.hasOwn(ctx.modeNames, mode)) throw new Error('Проверь режим');
    const writes = checkedGroup(s).map(x => updateWrite('jk2_stones', x.id, { mode }, x.updateTime));
    writes.push(updateWrite('jk2_private',s.id,{ profile:JSON.stringify(profile) },version));
    await commit(writes,'profile',s.id,s.owner,s.owner,`${s.mode} -> ${mode}`,false);
    await ctx.loadStones();
    ctx.refreshEditor();
  }
  async function editRecord(source, fields, legacy = false) {
    if (!source?.updateTime || source.of || source.mode || source.owner) throw new Error('Проверь исходную карточку');
    const docs = legacy ? [source] : [source, ...ctx.getStones().filter(x => x.of === source.id)];
    if (docs.some(d => !d.updateTime || d.mode || d.owner)) throw new Error('Стороны камня изменились');
    if (!legacy && linkedActivation(ctx.getStones(),source) && Object.hasOwn(fields,'buy')) {
      throw new Error('У этого камня уже есть активация. Обнови коллекцию');
    }
    const writes = docs.map(x => updateWrite(legacy ? 'stones' : 'jk2_stones',x.id,fields,x.updateTime));
    await commit(writes,legacy ? 'archive-edit' : 'card-edit',source.id,'','',Object.keys(fields).join(','),false);
  }
  function manageButton() {
    return '<div class="btns"><button type="button" class="btn" data-manage>Управление камнем</button></div>';
  }
  function bindManage(el, id) {
    const button = el.querySelector('[data-manage]');
    if (!button) return;
    button.onclick = async () => {
      if (!ctx.isAdmin() || button.disabled) return;
      button.disabled = true;
      const group = groups().find(g => g.main.id === id);
      try {
        if (!group) throw new Error('Обнови коллекцию');
        checkedGroup(group.main);
        await Promise.all([loadClients(),readName(group.main)]);
        if (!button.isConnected || !ctx.isAdmin() || !button.closest('.on')) return;
        checkedGroup(group.main);
        openStone(group,group.main.owner,'',true);
      } catch (e) { ctx.toast('Не удалось открыть управление. ' + e.message, 6000); }
      finally { button.disabled = false; }
    };
  }
  async function recoverCatalog(group, button) {
    const s = group.main;
    const name = prompt('Название новой карточки. Сохранится текущий режим и привязка владельца.',s.jk || '')?.trim();
    if (!name || !ctx.isAdmin() || button.disabled) return;
    button.disabled = true;
    let committed = false;
    try {
      const docs = checkedGroup(s);
      if (group.catalog || s.catalogId || !s.g || ctx.getStones().some(x => !x.mode && docs.some(d => x.g && d.g === x.g))) {
        throw new Error('Есть связь с другой карточкой. Проверь исходный камень');
      }
      const catalogId = 'restored_' + s.id;
      const writes = [updateWrite('jk2_stones',s.id,{catalogId},s.updateTime)];
      const create = (collection,id,fields) => ({ update: { name: `${root}/${collection}/${id}`, ...asDocument(fields) }, currentDocument: { exists:false } });
      for (const d of docs) {
        const patch = await apiCall('GET','/jk2_patches/' + encodeURIComponent(d.id) + '?mask.fieldPaths=idx&mask.fieldPaths=p&mask.fieldPaths=sc');
        const { idx, p, sc } = ctx.fromFs(patch.fields);
        if (!d.g || !d.thumb || !idx || !p || !sc || !patch.updateTime) throw new Error('Не все данные распознавания доступны');
        const id = 'restored_' + d.id;
        if (d.of) writes.push(verify('jk2_stones',d));
        writes.push(verify('jk2_patches',{id:d.id,updateTime:patch.updateTime}));
        const fields = { name, created:Date.now(), thumb:d.thumb, g:d.g, of:d.of ? catalogId : '' };
        for (const k of ['G','hue','n']) if (d[k] != null) fields[k]=d[k];
        // The original purchase is unknown. Don't manufacture a sales record.
        writes.push(create('jk2_stones',id,fields),create('jk2_patches',id,{idx,p,sc}));
      }
      if (!button.isConnected || !button.closest('.on')) return;
      await commit(writes,'recover-catalog',s.id,s.owner,s.owner,catalogId,false);
      committed = true;
      await ctx.loadStones();
      if (!ctx.isAdmin()) return;
      const source = ctx.getStones().find(x => x.id === catalogId);
      if (source) { ctx.hideSheet(); ctx.editCatalog(source); }
      ctx.toast('Карточка создана. Активация сохранена');
    } catch (e) { ctx.toast(committed ? 'Карточка создана. Обнови коллекцию' : 'Проверь коллекцию. ' + e.message,6500); }
    finally { button.disabled = false; }
  }


  function modeFields(s) {
    const options = Object.entries(ctx.modeNames);
    return `<label class="lbl" for="cliMode">Режим</label><select class="fld" id="cliMode">${options.map(([m, label]) =>
      `<option value="${ctx.esc(m)}" ${m === s.mode ? 'selected' : ''}>${ctx.esc(label)}</option>`).join('')}</select>
      <div class="btns"><button class="btn main" id="cliModeSave">Сохранить режим</button></div>`;
  }

  function bindMode(group, done) {
    const s = group.main, button = document.getElementById('cliModeSave');
    const select = document.getElementById('cliMode');
    select.onchange = () => {
      button.textContent = select.value === 'mem' ? 'Заполнить данные для «Памяти»' : 'Сохранить режим';
    };
    select.onchange();
    button.onclick = async () => {
      if (!ctx.isAdmin() || button.disabled) return;
      const mode = document.getElementById('cliMode').value;
      if (!Object.hasOwn(ctx.modeNames, mode)) return;
      if (mode === 'mem') return ctx.editProfile(s, { m: mode });
      if (mode === s.mode) return ctx.toast('Режим не изменился');
      const docs = [s, ...group.sides];
      if (!s.owner || docs.some(d => !d.updateTime || d.mode !== s.mode || d.owner !== s.owner)) {
        return ctx.toast('Обнови коллекцию и проверь владельца камня');
      }
      if (!confirm(`Сменить режим камня на «${ctx.modeNames[mode]}»?`)) return;
      button.disabled = true;
      try {
        // Same atomic edit from either screen. A reset, transfer or mode change
        // since the dialog opened must reject the entire write, including the log.
        await commit(docs.map(x => updateWrite('jk2_stones', x.id, { mode }, x.updateTime)),
          'mode', s.id, s.owner, s.owner, `${s.mode} -> ${mode}`, false);
      } catch (e) {
        button.disabled = false;
        return ctx.toast('Не удалось подтвердить смену режима. Обнови коллекцию.', 6500);
      }
      if (!ctx.isAdmin()) return;
      ctx.toast('Режим изменён');
      try { await ctx.loadStones(); } catch (_) { /* Check the refreshed data below. */ }
      if (!ctx.isAdmin() || !button.isConnected || !button.closest('.on')) return;
      if (!docs.every(d => ctx.getStones().some(x => x.id === d.id && x.owner === s.owner && x.mode === mode))) {
        ctx.hideSheet();
        return ctx.toast('Режим сохранён. Обнови коллекцию.', 6500);
      }
      done();
    };
  }

  function catalogMode(holder, source) {
    holder.replaceChildren();
    if (!ctx.isAdmin() || !source) return false;
    const group = linkedActivation(ctx.getStones(), source);
    if (!group) return false;
    if (group.ambiguous || !Object.hasOwn(ctx.modeNames, group.main.mode)) {
      holder.innerHTML = '<p class="sh-note">Проверь активацию в разделе «Клиенты»</p>';
      return true;
    }
    const s = group.main;
    holder.innerHTML = `<div class="lbl">Текущий режим</div>
      <div class="btns"><button type="button" class="btn main" data-live-mode>
      <span>${ctx.esc(ctx.modeNames[s.mode])}</span> · <span>Сменить режим</span></button></div>
      <div class="btns"><button type="button" class="btn" data-activation>Владелец и активация</button></div>`;
    holder.insertAdjacentHTML('beforeend', manageButton());
    bindManage(holder, s.id);
    holder.querySelector('[data-activation]').onclick = () => openActivity(group);
    holder.querySelector('[data-live-mode]').onclick = () => {
      if (!ctx.isAdmin()) return;
      ctx.sheet(`<div class="sh-head"><img class="sh-thumb" src="${ctx.esc(s.thumb || '')}" alt="">
        <div><div class="sh-state">Живой камень</div>
        <div translate="no" class="sh-name">${ctx.esc(stoneLabel(group))}</div></div></div>
        ${modeFields(s)}<button class="btn" id="cliCancelMode">Отмена</button>`);
      document.getElementById('cliCancelMode').onclick = ctx.hideSheet;
      bindMode(group, () => {
        ctx.hideSheet();
        // The editor may still contain other unsaved fields.
        if (holder.isConnected) catalogMode(holder, source);
      });
    };
    return true;
  }

  function openStone(group, uid, query = '', direct = false) {
    if (!ctx.isAdmin() || !group) return;
    const s = group.main;
    const targets = clients.filter(c => c.uid !== uid && c.verified === true && c.email)
      .sort((a, b) => a.email.localeCompare(b.email));
    ctx.sheet(`<div class="sh-head"><div><div class="sh-state">Камень клиента</div><div class="sh-name">${ctx.esc(details.get(s.id) || 'Живой камень')}</div></div></div>
      <p class="sub">${ctx.esc(group.catalog?.jk || group.catalog?.name || s.id)} · ${group.sides.length + 1} сторон(ы)</p>
      <p class="sh-note" translate="no">${ctx.esc(clients.find(c => c.uid === uid)?.email || 'Нет подтверждённой почты')}</p>
      ${modeFields(s)}
      <div class="btns"><button class="btn" id="jkProfile">Данные режима</button></div>
      ${group.catalog ? '<div class="btns"><button class="btn" id="jkContent">Ролик и карточка</button></div>'
        : '<p class="sub">Нет исходной карточки. Её можно создать из сохранённого рисунка, без камеры.</p><button class="btn" id="jkRecover">Создать карточку</button>'}
      ${group.catalog && targets.length ? `<div class="rows"><label class="lbl" for="cliTransferTo">Передать другому подтверждённому клиенту</label>
        <select class="fld" id="cliTransferTo"><option value="">Выбери почту нового владельца</option>${targets.map(c => `<option value="${ctx.esc(c.uid)}">${ctx.esc(c.email)}</option>`).join('')}</select>
        <p class="sub">Передаются все стороны и текущий профиль с личными данными. Старые подарочные ссылки отключаются. Передавай только с согласия владельца.</p>
        <button class="btn" id="cliTransfer">Передать камень</button><p class="sub" id="cliTransferStatus" role="status"></p></div>` : ''}
      <div class="rows" ${group.catalog ? '' : 'hidden'}><button class="row" id="cliReset"><span><b>Сбросить активацию</b><small>Личные данные удалятся, исходный камень и отпечаток останутся</small></span></button></div>
      <p class="sub" id="cliResetStatus" role="status" style="display:none"></p>
      <button class="btn" id="cliStoneBack">Назад</button>`);
    const back = () => direct ? ctx.hideSheet() : openClient(uid, query);
    document.getElementById('cliStoneBack').onclick = back;
    document.getElementById('jkProfile').onclick = () => ctx.editProfile(s);
    if (group.catalog) document.getElementById('jkContent').onclick = () => ctx.editCatalog(group.catalog);
    else document.getElementById('jkRecover').onclick = e => recoverCatalog(group, e.currentTarget);
    bindMode(group, () => { ctx.refreshEditor(); back(); });
    if (group.catalog && targets.length) document.getElementById('cliTransfer').onclick = async () => {
      const targetUid = document.getElementById('cliTransferTo').value;
      const target = targets.find(c => c.uid === targetUid);
      if (!target) return ctx.toast('Выбери подтверждённую почту получателя');
      const answer = prompt(`Передать ${group.catalog?.jk || s.id} клиенту ${target.email}? Все стороны и личный профиль перейдут новому владельцу. Старые ссылки будут отключены. Для подтверждения введи: ПЕРЕДАТЬ`);
      if (answer !== (window.JK_LANG === 'en' ? window.JK_T('ПЕРЕДАТЬ') : 'ПЕРЕДАТЬ')) return;
      const button = document.getElementById('cliTransfer'), status = document.getElementById('cliTransferStatus');
      button.disabled = true;
      status.textContent = 'Проверяю владельца и передаю камень…';
      try {
        const refreshed = await transferStone(group, uid, targetUid, target.email);
        ctx.toast('Камень передан клиенту ' + target.email);
        if (!ctx.isAdmin()) return;
        if (refreshed && direct) { ctx.refreshEditor(); ctx.hideSheet(); }
        else if (refreshed) openClient(targetUid, query);
        else status.textContent = 'Передача подтверждена базой. Список ещё не обновился — обнови страницу.';
      } catch (e) {
        status.textContent = 'Не удалось подтвердить передачу: ' + e.message + '. Не повторяй без обновления списка.';
        ctx.toast(status.textContent, 6500);
        // An uncertain network failure may occur after the server committed.
        // Never offer a blind second transfer from stale browser data.
      }
    };
    document.getElementById('cliReset').onclick = async () => {
      if (!group.catalog) return ctx.toast('Сначала проверь исходную регистрацию: не найден каталоговый отпечаток. Сброс заблокирован.', 6500);
      const exact = group.catalog.jk || s.id;
      const answer = prompt(`Это сбросит активацию ${exact} и удалит личные данные. Исходный каталог останется. Для подтверждения введи: СБРОС`);
      if (answer !== (window.JK_LANG === 'en' ? window.JK_T('СБРОС') : 'СБРОС')) return;
      const button = document.getElementById('cliReset');
      button.disabled = true;
      const status = document.getElementById('cliResetStatus');
      status.style.display = '';
      status.textContent = 'Отправляю сброс на сервер…';

      let commitError = null;
      try {
        const docs = checkedGroup(s);
        const priv = await apiCall('GET', '/jk2_private/' + encodeURIComponent(s.id) + '?mask.fieldPaths=owner', undefined, { allow404: true });
        if (priv && (ctx.fromFs(priv.fields).owner !== uid || !priv.updateTime)) throw new Error('Сменился владелец');
        const writes = [verify('jk2_stones', group.catalog)];
        if (priv) writes.push(deleteWrite('jk2_private', s.id, true, priv.updateTime));
        else writes.push({ verify: root + '/jk2_private/' + s.id, currentDocument: { exists: false } });
        for (const x of docs) {
          writes.push(deleteWrite('jk2_patches', x.id), deleteWrite('jk2_stones', x.id, true, x.updateTime));
        }
        // The Firestore commit includes one audit entry and is atomic.
        // Do not wait for a full collection reload to confirm deletion.
        await commit(writes, 'reset', s.id, uid, '', `catalog=${group.catalog.id}; jk=${exact}`, false);
      } catch (e) {
        // A connection timeout does not prove that Firestore rejected a write.
        // Read the original activation before ever offering another reset.
        commitError = e;
      }
      status.textContent = 'Проверяю результат в базе…';
      let gone;
      try {
        gone = await activationIsGone(s.id);
      } catch (e) {
        status.textContent = 'Не удалось проверить результат. Не нажимай сброс повторно. Обнови страницу и проверь камень: ' + e.message;
        ctx.toast('Результат сброса не подтверждён. Проверь после обновления страницы.', 6500);
        return;
      }
      if (!gone) {
        status.textContent = commitError
          ? 'Активация не сброшена: ' + commitError.message
          : 'Активация всё ещё существует в базе. Повтори позже после проверки.';
        button.disabled = false;
        ctx.toast(status.textContent, 6500);
        return;
      }

      status.textContent = 'Активация сброшена. Обновляю список…';
      ctx.toast('Активация сброшена, каталог сохранён');
      // A read can hang on a phone even after a successful Firestore commit.
      // Stop waiting after eight seconds; the user can reload the page.
      let timer;
      try {
        const refreshed = await Promise.race([
          Promise.all([ctx.loadStones(), loadClients()]).then(() => true, () => false),
          new Promise(resolve => { timer = setTimeout(() => resolve(false), ctx.resetRefreshTimeoutMs ?? 8000); })
        ]);
        if (refreshed && !ctx.getStones().some(x => x.id === s.id)) {
          if (!ctx.isAdmin()) return;
          if (direct) ctx.closeEditor(); else openClient(uid, query);
        } else {
          status.textContent = 'Активация сброшена в базе. Список пока не обновился — обнови страницу.';
        }
      } finally {
        clearTimeout(timer);
      }
    };
  }

  // Independent, read-only view: the scanner cache can be compact or stale.
  async function reportDocs(collection, fields) {
    const query = new URLSearchParams({ pageSize: '500' });
    for (const field of fields) query.append('mask.fieldPaths', field);
    const docs = [], tokens = new Set();
    for (;;) {
      const page = await apiCall('GET', '/' + collection + '?' + query);
      if ((page.documents !== undefined && !Array.isArray(page.documents)) || (!page.documents && collection === 'jk2_stones')) {
        throw new Error('Invalid report page');
      }
      for (const doc of page.documents || []) {
        docs.push({ ...ctx.fromFs(doc.fields), id: doc.name.split('/').pop(), time: Date.parse(doc.createTime) });
      }
      if (!page.nextPageToken) return docs;
      if (tokens.has(page.nextPageToken)) throw new Error('Repeated report page');
      tokens.add(page.nextPageToken);
      query.set('pageToken', page.nextPageToken);
    }
  }

  async function openActivity(group = null) {
    if (!ctx.isAdmin()) return;
    const en = window.JK_LANG === 'en';
    const t = (ru, eng) => en ? eng : ru;
    const esc = ctx.esc;
    ctx.sheet(`<section id="jkActivity"><div class="sh-head"><div class="sh-name">${t('Активации', 'Activations')}</div>
      <button class="day-pill" id="jkReload">${t('Обновить', 'Refresh')}</button>
      <button class="day-pill" id="jkDone">${t('Закрыть','Close')}</button></div>
      <div id="jkReport" aria-live="polite">${t('Загружаю сведения…', 'Loading…')}</div></section>`);
    const box = document.getElementById('jkReport');
    document.getElementById('jkReload').onclick = () => openActivity(group);
    document.getElementById('jkDone').onclick = ctx.hideSheet;
    const [catalog, index] = await Promise.allSettled([
      reportDocs('jk2_stones', ['of','mode','owner','catalogId','name','jk','g','shopState']),
      reportDocs('jk2_clients', ['owner','verified','email'])
    ]);
    if (!box.isConnected || !ctx.isAdmin()) return;
    if (catalog.status !== 'fulfilled' || !catalog.value.some(s => !s.of && !s.mode)) {
      box.textContent = t('Не удалось загрузить каталог. Обнови сведения.', 'Catalog unavailable. Please refresh.');
      return;
    }
    const contacts = index.status === 'fulfilled';
    const { active, sold, pending } = reconcileActivations(catalog.value, contacts ? index.value : []);
    const stamp = new Intl.DateTimeFormat(en ? 'en-GB' : 'ru-RU', {
      day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Asia/Kolkata'
    });
    const label = s => s?.jk || s?.name || t('Без привязки к каталогу', 'No catalog match');
    const missing = contacts ? t('Нет подтверждённой почты', 'No verified email') : t('Почта недоступна', 'Email unavailable');
    if (group) {
      // Show a verified address privately, never inside a public contact input.
      const item = active.find(({ main, source }) => main.id === group.main.id && source?.id === group.catalog.id);
      if (!item) {
        box.textContent = t('Активация изменилась. Обнови коллекцию.', 'Activation changed. Refresh the collection.');
        return;
      }
      const { main, source, email } = item;
      const date = Number.isFinite(main.time) ? stamp.format(main.time) : t('Дата неизвестна','Date unknown');
      box.innerHTML = `<div class="row"><span><strong translate="no">${esc(label(source))}</strong>
        <small>${t('Активация по времени Гоа','Activated in Goa time')} · ${esc(date)}</small>
        <small>${t('Текущий режим','Current mode')} · ${esc(ctx.modeNames[main.mode] || main.mode)}</small>
        <small>${t('Почта текущего владельца','Current owner email')}</small>
        <b translate="no">${esc(email || missing)}</b></span></div>`;
      return;
    }
    box.innerHTML = `<div class="sub">${t('Активаций','Activations')} · ${active.length} &nbsp; ${t('Отмечено «Куплен»','Marked sold')} · ${sold}</div>
      <details><summary>${t('Куплены без найденной активации','Sold without a matched activation')} · ${pending.length}</summary>
      <div translate="no">${pending.map(s => esc(label(s))).join(', ') || '—'}</div></details>
      <div class="sub">${t('Время Гоа. Почта текущего владельца.', 'Goa time. Current owner email.')}</div>
      ${contacts ? '' : '<p role="alert">' + t('Не удалось загрузить почту. Попробуй обновить.', 'Could not load emails. Try refreshing.') + '</p>'}
      <input class="fld" type="search" id="jkFilter" autocomplete="off" placeholder="${t('Номер, название или почта','Number, title or email')}" aria-label="${t('Поиск активаций','Search activations')}">
      <div class="rows" id="jkEvents"></div>`;
    const renderList = q => {
      const items = active.filter(({ source, email, main }) => !q ||
        [source?.jk, source?.name, email, main.owner].some(v => safe(v).includes(q)));
      box.querySelector('#jkEvents').innerHTML = items.map(({ source, main, email }) => {
        const date = Number.isFinite(main.time) ? stamp.format(main.time) : t('Дата неизвестна','Date unknown');
        const mode = ctx.modeNames[main.mode] || main.mode;
        const status = !source ? t('Статус неизвестен','Sale status unknown') : source.shopState === 'sold' ? t('Куплен','Sold') : t('Без отметки о продаже','No sale marker');
        return `<div class="row"><span><strong translate="no">${esc(label(source))}</strong>
          <small>${esc(date)} · ${esc(mode)} · ${status}</small>
          <b translate="no">${esc(email || missing)}</b></span></div>`;
      }).join('') || t('Нет подходящих записей', 'No matching records');
    };
    box.querySelector('#jkFilter').oninput = e => renderList(safe(e.target.value).trim());
    renderList('');
  }

  return { open, catalogMode, openActivity, manageButton, bindManage, readProfile, saveProfile, editRecord,
    clear() { clients = []; details.clear(); } };
}
