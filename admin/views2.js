import { $, $$, h, ic, api, state, toast, modal, confirmBox, fmtLong, pickImage, ROLES, prettyPhone } from './ui.js';
import { renderMd } from '/js/md.js';

const pageTop = (title, ...right) => h('div', { class: 'top' }, h('h1', {}, title), h('div', { class: 'sp' }), ...right);
const empty = (icon, text) => h('div', { class: 'empty' }, ic(icon), h('div', {}, text));

/* ============ Контент: новости / врачи / услуги — один конфиг-редактор ============ */
const ICONS = [['ear', 'Ухо'], ['nose', 'Нос'], ['throat', 'Горло'], ['child', 'Дети'], ['scope', 'Эндоскопия'], ['wave', 'Слух'], ['moon', 'Сон'], ['voice', 'Голос']];
const ICON_PATHS = {
  ear: 'M7 10a5 5 0 0 1 10 0c0 3.200-2.600 3.600-3 5.600-.3 1.600-1.200 3.400-3.200 3.400A3.300 3.300 0 0 1 7.500 15.700', nose: 'M12.500 3c-.4 4.200-1.400 7-3 10-1 1.900-2.500 2.400-2.500 4a2.500 2.500 0 0 0 2.500 2.500h1.200c.7 0 1.300-.3 1.800-.8.500.5 1.100.8 1.800.8h1.200a2.500 2.500 0 0 0 2.500-2.500c0-1.600-1.500-2.100-2.500-4',
  throat: 'M8 3c0 3.500 1.200 5 1.200 8.500S8 17.500 8 21M16 3c0 3.500-1.200 5-1.200 8.500S16 17.500 16 21', child: 'M20 12.500a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM8.800 14.500a4 4 0 0 0 6.400 0', scope: 'M3.500 20.500 12 12m1.500-1.500a3 3 0 1 0 4.200-4.200 3 3 0 0 0-4.200 4.200zM17 7l3.500-3.500',
  wave: 'M2 12h3l2.500-6 4 12 3-9 2 3H22', moon: 'M20 14.500A8 8 0 1 1 9.500 4 6.500 6.500 0 0 0 20 14.500z', voice: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21',
};
const RES = {
  news: {
    title: 'Новости', add: 'Добавить новость', noun: 'новость', api: '/api/admin/news',
    fields: [
      { k: 'title', label: 'Заголовок', bi: true }, { k: 'excerpt', label: 'Краткое описание (для карточки)', bi: true, type: 'textarea', rows: 2 },
      { k: 'body', label: 'Текст', bi: true, type: 'md' }, { k: 'cover', label: 'Обложка', type: 'image', max: 1600 }, { k: 'published', label: 'Опубликовано на сайте', type: 'bool' },
    ],
    row: (r) => ({ img: r.cover, ph: '📰', title: r.title_ru, sub: `${fmtLong(r.published_at)} · ${r.views} просмотров${r.title_uz ? ' · есть UZ' : ' · нет UZ'}`, off: !r.published }),
    view: (r) => `/news/${r.slug}`,
  },
  staff: {
    title: 'Врачи и персонал', add: 'Добавить сотрудника', noun: 'сотрудника', api: '/api/admin/staff',
    fields: [
      { k: 'name', label: 'ФИО', bi: true }, { k: 'position', label: 'Должность / специальность', bi: true }, { k: 'bio', label: 'О враче', bi: true, type: 'textarea', rows: 3 },
      { k: 'photo', label: 'Фото', type: 'image', max: 900 }, { k: 'experience', label: 'Стаж, лет', type: 'number', half: true }, { k: 'sort', label: 'Порядок (меньше — выше)', type: 'number', half: true }, { k: 'published', label: 'Показывать на сайте и в записи', type: 'bool' },
    ],
    row: (r) => ({ img: r.photo, ph: (r.name_ru || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join(''), title: r.name_ru, sub: `${r.position_ru}${r.experience ? ` · ${r.experience} лет стажа` : ''}`, off: !r.published }),
  },
  services: {
    title: 'Услуги', add: 'Добавить услугу', noun: 'услугу', api: '/api/admin/services',
    fields: [
      { k: 'name', label: 'Название', bi: true }, { k: 'desc', label: 'Описание', bi: true, type: 'textarea', rows: 3 }, { k: 'icon', label: 'Иконка', type: 'icon' },
      { k: 'price', label: 'Цена (необязательно, например «от 150 000 сум»)', type: 'text', half: true }, { k: 'sort', label: 'Порядок (меньше — выше)', type: 'number', half: true }, { k: 'published', label: 'Показывать на сайте', type: 'bool' },
    ],
    row: (r) => ({ ph: '✚', title: r.name_ru, sub: r.desc_ru, off: !r.published, icon: r.icon }),
  },
};

export async function contentView(kind, el, app) {
  const cfg = RES[kind], listBox = h('div', { class: 'res-list' });
  const canEdit = kind === 'news' ? true : state.user.role === 'admin';
  async function load() {
    const rows = await api(cfg.api);
    if (!rows.length) return listBox.replaceChildren(h('div', { class: 'card' }, empty('news', 'Пока ничего нет — добавьте первую запись')));
    listBox.replaceChildren(...rows.map((r, i) => {
      const v = cfg.row(r);
      const thumb = h('div', { class: 'th-img' }, v.img ? h('img', { src: v.img, alt: '' }) : (v.icon ? (() => { const s = ic('ear'); s.innerHTML = `<path d="${ICON_PATHS[v.icon] || ''}"/>`; return s; })() : v.ph));
      return h('div', { class: `res ${v.off ? 'off' : ''}`, style: { animationDelay: `${Math.min(i, 10) * 30}ms` } }, thumb,
        h('div', {}, h('b', {}, v.title), h('small', {}, v.sub || ''), v.off ? h('div', {}, h('span', { class: 'badge' }, 'скрыто с сайта')) : null),
        h('div', { class: 'acts' },
          cfg.view && !v.off ? h('a', { class: 'icon-btn', href: cfg.view(r), target: '_blank', rel: 'noopener', title: 'Открыть на сайте', 'aria-label': 'Открыть на сайте' }, ic('eye')) : null,
          h('button', { class: 'btn sm', type: 'button', onclick: () => editor(r) }, ic('edit'), 'Изменить'),
          h('button', { class: 'icon-btn', type: 'button', title: 'Удалить', 'aria-label': 'Удалить', onclick: async () => { if (await confirmBox(`Удалить «${v.title}»?`)) { try { await api(`${cfg.api}/${r.id}`, { method: 'DELETE' }); toast('Удалено'); load(); } catch (e) { toast(e.message, 'err'); } } } }, ic('trash'))));
    }));
  }
  function editor(row) {
    const data = row ? { ...row } : { published: 1, sort: 100, experience: 0, icon: 'ear' };
    let lang = 'ru';
    const inputs = {}, blocks = [];
    const form = h('div', { class: 'form' });
    const err = h('p', { class: 'err', role: 'alert' });
    const tabs = h('div', { class: 'tabs' }, ['ru', 'uz'].map((l) => h('button', { type: 'button', class: l === 'ru' ? 'on' : '', onclick: () => { lang = l; $$('button', tabs).forEach((b, i) => b.classList.toggle('on', ['ru', 'uz'][i] === l)); blocks.forEach((b) => { b.el.hidden = b.lang !== l; }); } }, l === 'ru' ? 'Русский' : "O‘zbekcha")));
    const hasBi = cfg.fields.some((f) => f.bi);
    if (hasBi) form.append(h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, tabs, h('span', { class: 'hint' }, 'Узбекский необязателен — если пусто, покажется русский текст')));
    const half = [];
    for (const f of cfg.fields) {
      const mk = (key, label, lng) => {
        let input;
        if (f.type === 'md') {
          const ta = h('textarea', { rows: 9, value: data[key] || '' }); input = ta;
          const prev = h('div', { class: 'md-prev', hidden: true });
          const wrap = (a, b) => { const s = ta.selectionStart, e = ta.selectionEnd, t = ta.value; ta.value = t.slice(0, s) + a + t.slice(s, e) + b + t.slice(e); ta.focus(); ta.setSelectionRange(s + a.length, e + a.length); };
          const line = (p) => { const s = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1; ta.value = ta.value.slice(0, s) + p + ta.value.slice(s); ta.focus(); };
          const tools = h('div', { class: 'md-tools' },
            h('button', { type: 'button', title: 'Жирный', onclick: () => wrap('**', '**') }, 'B'), h('button', { type: 'button', title: 'Подзаголовок', onclick: () => line('## ') }, 'H'), h('button', { type: 'button', title: 'Список', onclick: () => line('- ') }, '•'),
            h('button', { type: 'button', style: { marginLeft: 'auto' }, onclick: () => { prev.hidden = !prev.hidden; ta.hidden = !prev.hidden; if (!prev.hidden) prev.innerHTML = renderMd(ta.value); } }, '👁 Предпросмотр'));
          return h('div', { class: 'field' }, h('label', {}, label), tools, ta, prev, h('span', { class: 'hint' }, 'Пустая строка — новый абзац. ## Заголовок · - пункт списка · **жирный**'));
        }
        if (f.type === 'textarea') input = h('textarea', { rows: f.rows || 3, value: data[key] || '' });
        else input = h('input', { type: f.type === 'number' ? 'number' : 'text', value: data[key] ?? '', maxlength: 400 });
        inputs[key] = input;
        return h('div', { class: 'field' }, h('label', {}, label), input);
      };
      if (f.bi) for (const lng of ['ru', 'uz']) {
        const key = `${f.k}_${lng}`, node = mk(key, `${f.label} (${lng.toUpperCase()})`, lng);
        const ta = $('textarea, input', node); inputs[key] = ta; node.hidden = lng !== lang; blocks.push({ el: node, lang: lng }); form.append(node);
      } else if (f.type === 'image') {
        const pv = h('div', { class: 'pv' }, data[f.k] ? h('img', { src: data[f.k], alt: '' }) : ic('img'));
        inputs[f.k] = { get value() { return data[f.k] || ''; } };
        form.append(h('div', { class: 'field' }, h('label', {}, f.label), h('div', { class: 'img-field' }, pv,
          h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; try { const u = await pickImage(f.max); if (u) { data[f.k] = u; pv.replaceChildren(h('img', { src: u, alt: '' })); } } catch (ex) { toast(ex.message, 'err'); } e.currentTarget.disabled = false; } }, ic('up'), 'Загрузить'),
          h('button', { class: 'btn sm ghost-danger', type: 'button', onclick: () => { data[f.k] = ''; pv.replaceChildren(ic('img')); } }, 'Убрать'))));
      } else if (f.type === 'bool') {
        const cb = h('input', { type: 'checkbox', checked: !!data[f.k] }); inputs[f.k] = { get value() { return cb.checked ? 1 : 0; } };
        form.append(h('label', { class: 'switch' }, cb, f.label));
      } else if (f.type === 'icon') {
        const radios = ICONS.map(([k, label]) => { const r = h('input', { type: 'radio', name: 'icon', value: k, checked: (data.icon || 'ear') === k }); const s = ic('ear'); s.innerHTML = `<path d="${ICON_PATHS[k]}"/>`; return h('label', { title: label }, r, h('span', {}, s)); });
        inputs.icon = { get value() { return $('input:checked', iconsBox)?.value || 'ear'; } };
        const iconsBox = h('div', { class: 'icons' }, radios);
        form.append(h('div', { class: 'field' }, h('label', {}, f.label), iconsBox));
      } else {
        const node = mk(f.k, f.label);
        if (f.half) { half.push(node); if (half.length === 2) { form.append(h('div', { class: 'row' }, half.splice(0))); } } else form.append(node);
      }
    }
    if (half.length) form.append(h('div', { class: 'row' }, half));
    form.append(err);
    const m = modal({ title: row ? `Изменить: ${RES[kind].noun}` : cfg.add, wide: true, body: form, actions: [
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Отмена'),
      h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
        const body = {}; for (const [k, i] of Object.entries(inputs)) body[k] = i.value;
        e.currentTarget.disabled = true; err.textContent = '';
        try { await api(row ? `${cfg.api}/${row.id}` : cfg.api, { method: row ? 'PUT' : 'POST', body }); toast('Сохранено'); m.close(); load(); }
        catch (ex) { err.textContent = ex.message; e.currentTarget?.removeAttribute('disabled'); }
      } }, 'Сохранить')] });
  }
  el.replaceChildren(pageTop(cfg.title, canEdit ? h('button', { class: 'btn primary', type: 'button', onclick: () => editor(null) }, ic('plus'), cfg.add) : null), listBox);
  await load();
}

/* ============ Сотрудники и Telegram ============ */
export async function usersView(el, app) {
  const box = h('div', { class: 'card' });
  const [staff, bot] = await Promise.all([api('/api/admin/staff'), api('/api/admin/me').then((r) => r.bot)]);
  async function load() {
    const users = await api('/api/admin/users');
    box.replaceChildren(h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Сотрудник', 'Роль', 'Telegram', ''].map((t) => h('th', {}, t)))), h('tbody', {}, users.map((u) => h('tr', {},
      h('td', {}, h('b', {}, u.name), h('div', { class: 'hint' }, `@${u.login}${u.staff_name ? ` · врач: ${u.staff_name}` : ''}${u.active ? '' : ' · отключён'}`)),
      h('td', {}, h('span', { class: 'badge' }, ROLES[u.role])),
      h('td', {}, u.tg ? h('span', { class: 'badge st-confirmed' }, `подключён${u.tg_username ? ` @${u.tg_username}` : ''}`) : h('span', { class: 'badge' }, 'не подключён')),
      h('td', {}, h('div', { class: 'acts' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => link(u) }, ic('tg'), u.tg ? 'Перепривязать' : 'Привязать Telegram'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => edit(u) }, ic('edit'), 'Изменить'))))))));
  }
  async function link(u) {
    try {
      const r = await api(`/api/admin/users/${u.id}/link-code`, { method: 'POST' });
      const full = r.url || `/start ${r.code}`;
      const m = modal({ title: `Подключить Telegram: ${u.name}`, body: h('div', { class: 'form' },
        !r.bot_enabled ? h('div', { class: 'banner' }, ic('alert'), h('div', { class: 'grow' }, 'Бот пока выключен. Код сохранится, но заработает только после того, как вы подключите бота в разделе «Настройки».')) : null,
        h('p', {}, '1. Отправьте сотруднику эту ссылку (или попросите открыть бота и отправить код).'),
        h('div', { class: 'linkbox' }, h('span', { style: { flex: 1 } }, full), h('button', { class: 'btn sm', type: 'button', onclick: () => { navigator.clipboard?.writeText(full); toast('Скопировано'); } }, ic('copy'), 'Копировать')),
        h('p', { class: 'hint' }, `Код: ${r.code} · действует ${r.expires_in_min} минут и работает один раз.`),
        h('p', {}, '2. Сотрудник нажимает «Начать» — бот подтвердит привязку, и появится меню.')),
      actions: [u.tg ? h('button', { class: 'btn ghost-danger', style: { marginRight: 'auto' }, type: 'button', onclick: async () => { await api(`/api/admin/users/${u.id}/unlink`, { method: 'POST' }); toast('Telegram отвязан'); m.close(); load(); } }, 'Отвязать сейчас') : null, h('button', { class: 'btn primary', type: 'button', onclick: () => { m.close(); load(); } }, 'Готово')] });
    } catch (e) { toast(e.message, 'err'); }
  }
  function edit(u) {
    const isNew = !u;
    const d = u || { role: 'reception', active: true, notify: {} };
    const name = h('input', { value: d.name || '' }), login = h('input', { value: d.login || '', disabled: !isNew, placeholder: 'латиницей, напр. dilnoza' });
    const role = h('select', { value: d.role }, Object.entries(ROLES).map(([k, l]) => h('option', { value: k }, l)));
    const stf = h('select', {}, h('option', { value: '' }, '— не связан —'), staff.map((s) => h('option', { value: s.id }, s.name_ru))); stf.value = d.staff_id || '';
    const pw = h('input', { type: 'password', placeholder: isNew ? 'минимум 8 символов' : 'оставьте пустым, чтобы не менять', autocomplete: 'new-password' });
    const active = h('input', { type: 'checkbox', checked: d.active !== false });
    const err = h('p', { class: 'err' });
    const m = modal({ title: isNew ? 'Новый сотрудник' : `Изменить: ${u.name}`, body: h('div', { class: 'form' },
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'Имя'), name), h('div', { class: 'field' }, h('label', {}, 'Логин'), login)),
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'Роль'), role), h('div', { class: 'field' }, h('label', {}, 'Карточка врача (для расписания)'), stf)),
      h('p', { class: 'hint' }, 'Администратор — всё. Регистратура — записи, сообщения, новости. Врач — только свои записи и расписание в боте (нужна связь с карточкой врача).'),
      h('div', { class: 'field' }, h('label', {}, isNew ? 'Пароль' : 'Новый пароль'), pw),
      !isNew ? h('label', { class: 'switch' }, active, 'Аккаунт активен') : null, err),
    actions: [
      !isNew ? h('button', { class: 'btn ghost-danger', style: { marginRight: 'auto' }, type: 'button', onclick: async () => { if (await confirmBox(`Удалить сотрудника ${u.name}?`)) { try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); m.close(); load(); } catch (e) { toast(e.message, 'err'); } } } }, 'Удалить') : null,
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Отмена'),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        try {
          if (isNew) await api('/api/admin/users', { method: 'POST', body: { name: name.value, login: login.value, role: role.value, password: pw.value, staff_id: stf.value || null } });
          else await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { name: name.value, role: role.value, staff_id: stf.value || null, active: active.checked, ...(pw.value ? { password: pw.value } : {}) } });
          toast('Сохранено'); m.close(); load();
        } catch (ex) { err.textContent = ex.message; }
      } }, 'Сохранить')] });
  }
  const bc = h('textarea', { rows: 3, placeholder: 'Например: «Завтра планёрка в 8:45»' });
  el.replaceChildren(pageTop('Сотрудники и Telegram', h('button', { class: 'btn primary', type: 'button', onclick: () => edit(null) }, ic('plus'), 'Добавить сотрудника')),
    h('div', { class: `banner ${bot.enabled ? 'info' : ''}` }, ic('tg'), h('div', { class: 'grow' }, bot.enabled ? h('span', {}, h('b', {}, `Бот работает: @${bot.username}. `), 'Нажмите «Привязать Telegram» у сотрудника и отправьте ему ссылку.') : h('span', {}, h('b', {}, 'Бот выключен. '), 'Подключите его в разделе «Настройки» → «Telegram-бот»: нужен токен от @BotFather.'))),
    box,
    h('div', { class: 'card', style: { marginTop: '16px' } }, h('h2', {}, 'Объявление всем в Telegram'), h('div', { class: 'form' }, bc,
      h('div', {}, h('button', { class: 'btn dark', type: 'button', disabled: !bot.enabled, onclick: async (e) => { if (!bc.value.trim()) return; e.currentTarget.disabled = true; try { const r = await api('/api/admin/broadcast', { method: 'POST', body: { text: bc.value } }); toast(`Отправлено: ${r.sent}`); bc.value = ''; } catch (ex) { toast(ex.message, 'err'); } e.currentTarget.disabled = false; } }, ic('send'), 'Отправить всем')))));
  await load();
}

/* ============ Настройки ============ */
export async function settingsView(el) {
  const s = await api('/api/admin/settings');
  const inp = (k, label, extra = {}) => h('div', { class: 'field' }, h('label', {}, label), h('input', { name: k, value: s[k] || '', ...extra }));
  const days = String(s.work_days).split(',').map(Number);
  const dayBox = h('div', { class: 'days' }, [[1, 'Пн'], [2, 'Вт'], [3, 'Ср'], [4, 'Чт'], [5, 'Пт'], [6, 'Сб'], [0, 'Вс']].map(([n, l]) => h('label', {}, h('input', { type: 'checkbox', value: n, checked: days.includes(n) }), h('span', {}, l))));
  const round = s.work_start === '00:00' && s.work_end === '24:00';
  const startIn = inp('work_start', 'Начало', { type: 'time', value: round ? '09:00' : s.work_start });
  const endIn = inp('work_end', 'Конец', { type: 'time', value: round ? '18:00' : s.work_end });
  const roundBox = h('input', { type: 'checkbox', name: 'round_clock', checked: round, onchange: () => syncRound() });
  function syncRound() {
    for (const el of [startIn, endIn, dayBox]) $$('input', el).forEach((i) => { i.disabled = roundBox.checked; });
    if (roundBox.checked) $$('input', dayBox).forEach((i) => { i.checked = true; });
  }
  syncRound();
  const botCard = telegramCard(s.bot);
  const err = h('p', { class: 'err' });
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const body = Object.fromEntries(new FormData(form).entries());
    body.work_days = $$('input:checked', dayBox).map((i) => i.value).join(',');
    if (roundBox.checked) { body.work_start = '00:00'; body.work_end = '24:00'; body.work_days = '0,1,2,3,4,5,6'; }
    body.pt_remind = form.elements.pt_remind.checked ? '1' : '0';
    try { await api('/api/admin/settings', { method: 'PUT', body }); toast('Настройки сохранены'); } catch (ex) { err.textContent = ex.message; }
  } },
  h('div', { class: 'card form' }, h('h2', {}, 'Контакты на сайте'),
    h('div', { class: 'row' }, inp('phone', 'Телефон'), inp('email', 'Email (необязательно)', { type: 'email' })),
    h('div', { class: 'row' }, inp('address_ru', 'Адрес (RU)'), inp('address_uz', 'Адрес (UZ)')),
    h('div', { class: 'row' }, inp('map_url', 'Google Maps — ссылка (если пусто — поиск по адресу)', { type: 'url', placeholder: 'https://maps.app.goo.gl/…' }), inp('map_url_yandex', 'Яндекс Карты — ссылка (если пусто — поиск по адресу)', { type: 'url', placeholder: 'https://yandex.uz/maps/…' })),
    h('div', { class: 'row' }, inp('telegram_channel', 'Telegram-канал клиники (ссылка)', { type: 'url', placeholder: 'https://t.me/…' }), inp('instagram', 'Instagram (ссылка)', { type: 'url', placeholder: 'https://instagram.com/…' })),
    h('div', { class: 'row' }, inp('public_url', 'Адрес сайта (для ссылок в Telegram и поисковиков)', { type: 'url', placeholder: 'https://ваш-домен.uz' })),
    h('p', { class: 'hint' }, 'Только домен, без пути. Если пусто — берётся переменная PUBLIC_URL на сервере.')),
  h('div', { class: 'card form' }, h('h2', {}, 'График приёма (определяет свободные слоты в онлайн-записи)'),
    h('div', { class: 'field' }, h('label', {}, 'Рабочие дни'), dayBox),
    h('label', { class: 'check', style: { marginBottom: '10px' } }, roundBox, h('span', {}, ' Круглосуточно, без выходных (24/7)')),
    h('div', { class: 'row row3' }, startIn, endIn, inp('slot_min', 'Длина слота, мин', { type: 'number', min: 10, max: 240 }))),
  h('div', { class: 'card form' }, h('h2', {}, 'Telegram-бот: автоматика'),
    h('div', { class: 'row row3' }, inp('digest_time', 'Утренняя сводка в', { type: 'time' }), inp('remind_min', 'Напоминать о приёме за, мин', { type: 'number', min: 5, max: 240 }), inp('nudge_min', 'Пинг «пациент ждёт» через, мин', { type: 'number', min: 5, max: 240 })),
    h('p', { class: 'hint' }, 'Время указывается по часовому поясу клиники (по умолчанию Asia/Tashkent, меняется переменной CLINIC_TZ на сервере).')),
  h('div', { class: 'card form' }, h('h2', {}, 'Напоминания пациентам в Telegram'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'pt_remind', checked: s.pt_remind === '1' }), h('span', {}, ' Отправлять пациентам напоминания и уведомления об изменении записи')),
    h('div', { class: 'row' }, inp('pt_day_h', 'Первое напоминание за, часов', { type: 'number', min: 2, max: 169 }), inp('pt_soon_h', 'Второе напоминание за, часов', { type: 'number', min: 1, max: 99 })),
    h('p', { class: 'hint' }, 'Второе напоминание должно быть ближе к приёму, чем первое. Пациент подключает Telegram сам — кнопкой после записи на сайте — либо вы отправляете ему ссылку из карточки записи. Работает только при подключённом боте (карточка «Telegram-бот» выше).')),
  err, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Сохранить настройки')));

  const old = h('input', { type: 'password', autocomplete: 'current-password' }), nw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'минимум 8 символов' }), perr = h('p', { class: 'err' });
  el.replaceChildren(pageTop('Настройки'), botCard, form,
    h('div', { class: 'card form', style: { marginTop: '16px' } }, h('h2', {}, 'Сменить мой пароль'),
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'Текущий пароль'), old), h('div', { class: 'field' }, h('label', {}, 'Новый пароль'), nw)), perr,
      h('div', {}, h('button', { class: 'btn dark', type: 'button', onclick: async () => { perr.textContent = ''; try { await api('/api/admin/password', { method: 'POST', body: { old: old.value, new: nw.value } }); old.value = nw.value = ''; toast('Пароль изменён'); } catch (ex) { perr.textContent = ex.message; } } }, 'Изменить пароль'))));
}
void prettyPhone;

/* Карточка подключения Telegram-бота. Токен уходит на сервер, обратно не возвращается — только статус и последние 4 символа. */
function telegramCard(initial) {
  const wrap = h('div', { class: 'card form', style: { marginBottom: '16px' } });
  const tokenIn = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: '123456789:AAH…', name: 'bot_token_input' });
  const err = h('p', { class: 'err' });
  let st = initial;
  const fromEnv = () => st.source === 'env';
  async function run(fn, okText) {
    err.textContent = ''; btn.disabled = true;
    try { st = await fn(); state.bot = st; tokenIn.value = ''; toast(okText); draw(); } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  }
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    if (!tokenIn.value.trim()) { err.textContent = 'Вставьте токен от @BotFather'; return; }
    run(() => api('/api/admin/telegram/token', { method: 'POST', body: { token: tokenIn.value.trim() } }), 'Бот подключён');
  } }, 'Подключить');
  const off = h('button', { class: 'btn danger', type: 'button', onclick: async () => {
    if (await confirmBox('Отключить бота? Уведомления сотрудникам и напоминания пациентам перестанут приходить, пока не подключите бота снова.', 'Отключить')) run(() => api('/api/admin/telegram/token', { method: 'DELETE' }), 'Бот отключён');
  } }, 'Отключить');
  function draw() {
    const on = st.enabled;
    wrap.replaceChildren(
      h('h2', {}, 'Telegram-бот'),
      h('div', { class: `banner ${on && st.running ? 'info' : ''}` }, ic('tg'), h('div', { class: 'grow' }, on
        ? (st.running
          ? h('span', {}, h('b', {}, `Бот работает: @${st.username}. `), `Токен ${st.hint}${fromEnv() ? ' задан в переменной окружения на сервере.' : ' сохранён в настройках.'}`)
          : h('span', {}, h('b', {}, 'Токен задан, но бот не запустился. '), 'Проверьте токен и доступ сервера к Telegram, затем подключите заново.'))
        : h('span', {}, h('b', {}, 'Бот выключен. '), 'Подключите его, и сотрудники начнут получать заявки, а пациенты — напоминания.'))),
      h('div', { class: 'field' }, h('label', {}, on ? 'Заменить токен' : 'Токен бота'), tokenIn),
      h('p', { class: 'hint' }, '1) В Telegram откройте @BotFather → /newbot → задайте имя и username. 2) Скопируйте токен (вида 123456789:AAH…) и вставьте сюда. Токен хранится на сервере и не показывается повторно. Любой, у кого он есть, управляет вашим ботом — не отправляйте его в чат и не публикуйте.'),
      err,
      h('div', { class: 'row-actions', style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } }, ...(st.source === 'admin' ? [btn, off] : [btn])),
      h('div', { class: 'field', style: { marginTop: '14px' } }, h('label', {}, 'Группа врачей'),
        st.group?.connected
          ? h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } },
            h('span', {}, h('b', {}, `Подключена: ${st.group.title || 'группа'}. `), 'Новые записи и сообщения пациентов приходят туда с кнопками.'),
            h('button', { class: 'btn danger', type: 'button', onclick: async () => {
              if (await confirmBox('Отключить группу? Заявки и сообщения снова будут приходить сотрудникам в личные сообщения.', 'Отключить')) run(() => api('/api/admin/telegram/group', { method: 'DELETE' }), 'Группа отключена');
            } }, 'Отключить группу'))
          : h('span', { class: 'hint' }, 'Не подключена. Добавьте бота в группу врачей, сделайте его администратором и напишите в группе /setgroup (команду может отправить только администратор с подключённым Telegram). Тогда записи и сообщения пациентов будут приходить в группу с кнопками «Подтвердить», «Отклонить», «Ответить»; личные сообщения по этим событиям отключатся. Внимание: участники группы видят имена и телефоны пациентов — добавляйте только сотрудников.')),
      ...(fromEnv() ? [h('p', { class: 'hint' }, 'Токен из переменной окружения будет заменён, если подключить бота здесь. Отключение здесь вернёт токен из переменной.')] : []),
    );
  }
  draw();
  return wrap;
}
