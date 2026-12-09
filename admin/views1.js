import { $, h, ic, api, state, toast, modal, confirmBox, fmtD, fmtDT, fmtTime, ago, prettyPhone, STATUS, statusBadge, debounce } from './ui.js';

const pageTop = (title, ...right) => h('div', { class: 'top' }, h('h1', {}, title), h('div', { class: 'sp' }), ...right, h('span', { class: 'live', title: 'Данные обновляются сами' }, h('i'), 'онлайн'));
const empty = (icon, text) => h('div', { class: 'empty' }, ic(icon), h('div', {}, text));
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/* =========================== ОБЗОР =========================== */
export async function dashboardView(el, app) {
  async function render() {
    const s = await api('/api/admin/stats');
    const today = s.now.date;
    const todayList = await api(`/api/admin/appointments?date=${today}`);
    const max = Math.max(3, ...s.series.map((x) => x.count));
    const W = 640, H = 190, bw = W / s.series.length;
    const bars = s.series.map((p, i) => {
      const bh = Math.round((p.count / max) * 130), x = i * bw + 4, y = 150 - bh;
      const cls = p.date === today ? 'today' : p.date > today ? 'future' : '';
      return `<rect class="bar ${cls}" x="${x}" y="${y}" width="${bw - 8}" height="${Math.max(bh, 3)}" rx="5"><title>${p.date}: ${p.count}</title></rect>` +
        (p.count ? `<text class="val" x="${x + (bw - 8) / 2}" y="${y - 6}" text-anchor="middle">${p.count}</text>` : '') +
        (i % 3 === 0 ? `<text x="${x + (bw - 8) / 2}" y="170" text-anchor="middle">${p.date.slice(8)}.${p.date.slice(5, 7)}</text>` : '');
    }).join('');
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chart.setAttribute('class', 'chart'); chart.setAttribute('viewBox', `0 0 ${W} ${H}`); chart.setAttribute('role', 'img'); chart.setAttribute('aria-label', 'Записи по дням');
    chart.innerHTML = bars;

    const total = Object.values(s.statuses).reduce((a, b) => a + b, 0) || 1;
    const colors = { new: '#31f7ae', confirmed: '#12c585', done: '#1a2780', cancelled: '#bdb7a8', noshow: '#c4381a' };
    const stack = h('div', { class: 'stack' }, Object.entries(s.statuses).map(([k, v]) => h('i', { style: { width: `${(v / total) * 100}%`, background: colors[k] }, title: `${STATUS[k]?.[0]}: ${v}` })));

    el.replaceChildren(
      pageTop('Обзор'),
      !s.setup_done && state.user.role === 'admin' ? h('div', { class: 'banner' }, ic('alert'), h('div', { class: 'grow' }, h('b', {}, 'Проверьте данные клиники. '), 'Телефон, адрес и круглосуточный график взяты с вывески и Google Maps — сверьте и сохраните в настройках, чтобы скрыть это сообщение.'), h('a', { class: 'btn dark sm', href: '#/settings' }, 'Открыть настройки')) : null,
      !s.bot.enabled && state.user.role === 'admin' ? h('div', { class: 'banner info' }, ic('tg'), h('div', { class: 'grow' }, h('b', {}, 'Telegram-бот выключен. '), 'Создайте бота в @BotFather и вставьте токен в Настройки → Telegram-бот — уведомления сотрудникам заработают.'), h('a', { class: 'btn dark sm', href: '#/settings' }, 'Подключить')) : null,
      h('div', { class: 'grid kpis' },
        h('a', { class: 'card kpi', href: '#/appointments?range=today' }, ic('cal'), h('small', {}, 'Записей сегодня'), h('b', {}, s.today)),
        h('a', { class: `card kpi ${s.pending ? 'hot' : ''}`, href: '#/appointments?status=new' }, ic('bell'), h('small', {}, 'Ждут подтверждения'), h('b', {}, s.pending)),
        h('a', { class: `card kpi ${s.unread ? 'hot' : ''}`, href: '#/messages' }, ic('chat'), h('small', {}, 'Непрочитанные сообщения'), h('b', {}, s.unread)),
        h('div', { class: 'card kpi' }, ic('clock'), h('small', {}, 'На 7 дней вперёд'), h('b', {}, s.week))),
      h('div', { class: 'grid two', style: { marginBottom: '16px' } },
        h('div', { class: 'card' }, h('h2', {}, 'Записи: две недели назад → неделя вперёд'), chart,
          h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: '#1a2780' } }), 'прошлые'), h('span', {}, h('i', { style: { background: '#4aa3ff' } }), 'сегодня'), h('span', {}, h('i', { style: { background: '#31f7ae' } }), 'будущие'))),
        h('div', { class: 'card' }, h('h2', {}, 'Статусы заявок'), stack,
          h('ul', { class: 'list-plain' }, Object.entries(s.statuses).map(([k, v]) => h('li', {}, statusBadge(k), h('b', {}, v)))),
          h('h2', { style: { marginTop: '22px' } }, 'Популярные услуги'),
          h('ul', { class: 'list-plain' }, s.topServices.map((t) => h('li', {}, h('span', {}, t.name), h('b', {}, t.c)))))),
      h('div', { class: 'grid two' },
        h('div', { class: 'card' }, h('h2', {}, `Сегодня, ${fmtD(today)}`),
          todayList.length ? todayList.sort((a, b) => a.time.localeCompare(b.time)).map((a) => h('div', { class: 'appt', style: { gridTemplateColumns: '70px 1fr auto', padding: '10px 14px' } },
            h('div', { class: 'when', style: { fontSize: '18px' } }, a.time), h('div', { class: 'who' }, h('b', {}, a.name), h('span', { class: 'c' }, a.service_name_ru || 'Консультация')), statusBadge(a.status))) : empty('cal', 'На сегодня записей нет')),
        h('div', { class: 'card' }, h('h2', {}, 'Последние действия'),
          s.activity.length ? h('ul', { class: 'list-plain feed' }, s.activity.map((a) => h('li', {}, h('span', {}, a.text), h('small', {}, `${a.actor} · ${ago(a.at)}`)))) : empty('clock', 'Пока пусто'))));
  }
  await render();
  app.live(debounce(() => render().catch(() => {}), 600));
}

/* =========================== ЗАПИСИ =========================== */
export async function appointmentsView(el, app) {
  const isDoctor = state.user.role === 'doctor';
  const f = { status: app.params.get('status') || '', range: app.params.get('range') || (app.params.get('status') || app.params.get('q') ? 'all' : 'upcoming'), q: app.params.get('q') || '', date: '' };
  let staff = [], services = [];
  if (!isDoctor) [staff, services] = await Promise.all([api('/api/admin/staff'), api('/api/admin/services')]);
  const list = h('div'); const chipsBox = h('div', { class: 'chips' }); const rangeBox = h('div', { class: 'chips' });

  async function load() {
    const today = (await api('/api/admin/stats').catch(() => null))?.now?.date || new Date().toISOString().slice(0, 10);
    const q = new URLSearchParams();
    if (f.status) q.set('status', f.status);
    if (f.range === 'today') q.set('date', today);
    if (f.range === 'tomorrow') q.set('date', addDays(today, 1));
    if (f.range === 'week') { q.set('from', today); q.set('to', addDays(today, 6)); }
    if (f.range === 'upcoming') q.set('from', today);
    if (f.range === 'date' && f.date) q.set('date', f.date);
    if (f.q) q.set('q', f.q);
    let rows = await api(`/api/admin/appointments?${q}`);
    if (f.range !== 'all') rows.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    draw(rows, today);
  }
  function draw(rows, today) {
    chipsBox.replaceChildren(...[['', 'Все'], ['new', 'Новые'], ['confirmed', 'Подтверждённые'], ['done', 'Состоялись'], ['cancelled', 'Отменённые'], ['noshow', 'Не пришли']].map(([k, label]) => h('button', { class: `chip ${f.status === k ? 'on' : ''}`, type: 'button', onclick: () => { f.status = k; load(); } }, label)));
    rangeBox.replaceChildren(...[['upcoming', 'Предстоящие'], ['today', 'Сегодня'], ['tomorrow', 'Завтра'], ['week', '7 дней'], ['all', 'Все даты']].map(([k, label]) => h('button', { class: `chip ${f.range === k ? 'on' : ''}`, type: 'button', onclick: () => { f.range = k; load(); } }, label)));
    if (!rows.length) return list.replaceChildren(h('div', { class: 'card' }, empty('cal', 'Записей по этим фильтрам нет')));
    list.replaceChildren(...rows.map((a, i) => apptRow(a, today, i)));
  }
  const act = (a, status, label, cls = '') => h('button', { class: `btn sm ${cls}`, type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; try { await api(`/api/admin/appointments/${a.id}`, { method: 'PATCH', body: { status } }); toast(`${label}: ${a.name}`); app.refreshBadges(); load(); } catch (ex) { toast(ex.message, 'err'); } } }, label);
  function apptRow(a, today, i) {
    const acts = [];
    if (a.status === 'new') acts.push(act(a, 'confirmed', 'Подтвердить', 'primary'), act(a, 'cancelled', 'Отклонить'));
    if (a.status === 'confirmed') acts.push(act(a, 'done', 'Состоялся', 'dark'), act(a, 'noshow', 'Не пришёл'));
    acts.push(h('button', { class: 'icon-btn', type: 'button', title: 'Открыть', 'aria-label': 'Открыть запись', onclick: () => edit(a) }, ic('edit')));
    return h('div', { class: `appt ${a.status === 'new' ? 'is-new' : ''}`, style: { animationDelay: `${Math.min(i, 12) * 25}ms` } },
      h('div', { class: 'when' }, a.time, h('small', {}, a.date === today ? 'сегодня' : fmtD(a.date))),
      h('div', { class: 'who' }, h('b', {}, a.name, a.pt_linked ? h('span', { title: 'Напоминания в Telegram подключены', style: { marginLeft: '6px' } }, '📲') : null), h('a', { href: `tel:${a.phone}` }, prettyPhone(a.phone)), a.comment ? h('div', { class: 'c' }, `💬 ${a.comment}`) : null, a.note ? h('div', { class: 'c' }, `📝 ${a.note}`) : null),
      h('div', { class: 'what' }, h('b', {}, a.service_name_ru || 'Консультация'), h('div', {}, a.staff_name_ru || 'Врач не выбран'), a.source !== 'site' ? h('div', {}, `источник: ${a.source}`) : null),
      statusBadge(a.status), h('div', { class: 'acts' }, acts));
  }
  /** Telegram-напоминания пациенту: статус или ссылка, которую можно отправить ему (например, после записи по телефону). */
  function tgBox(a) {
    if (isDoctor) return a.pt_linked ? h('div', { class: 'hint' }, '📲 Напоминания в Telegram подключены') : null;
    if (a.pt_linked) return h('div', { class: 'hint' }, '📲 Пациент подключил напоминания в Telegram');
    return h('div', { class: 'field' }, h('label', {}, 'Напоминания в Telegram'),
      h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        try {
          const r = await api(`/api/admin/appointments/${a.id}/tg-link`);
          if (!r.url) return toast('Бот не подключён: Настройки → Telegram-бот', 'err');
          await navigator.clipboard?.writeText(r.url); toast('Ссылка скопирована — отправьте её пациенту');
        } catch (ex) { toast(ex.message, 'err'); }
      } }, ic('copy'), 'Скопировать ссылку для пациента'));
  }
  function edit(a) {
    const sel = h('select', { name: 'status', value: a.status }, Object.entries(STATUS).map(([k, [l]]) => h('option', { value: k }, l)));
    const doc = h('select', { name: 'staff_id', disabled: isDoctor }, h('option', { value: '' }, '— не выбран —'), staff.map((s) => h('option', { value: s.id }, s.name_ru)));
    doc.value = a.staff_id || '';
    const date = h('input', { type: 'date', value: a.date }), time = h('input', { type: 'time', value: a.time, step: 300 });
    const note = h('textarea', { rows: 3, placeholder: 'Видна только персоналу' }, a.note);
    const err = h('p', { class: 'err' });
    const m = modal({ title: `Запись #${a.id} · ${a.name}`, body: h('div', { class: 'form' },
      h('div', { class: 'hint' }, `${prettyPhone(a.phone)} · ${a.service_name_ru || 'Консультация'} · создана ${fmtDT(a.created_at)} · источник: ${a.source}`),
      a.comment ? h('div', { class: 'card', style: { padding: '12px 14px' } }, `Комментарий пациента: ${a.comment}`) : null,
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'Статус'), sel), h('div', { class: 'field' }, h('label', {}, 'Врач'), doc)),
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'Дата'), date), h('div', { class: 'field' }, h('label', {}, 'Время'), time)),
      h('div', { class: 'field' }, h('label', {}, 'Заметка'), note),
      tgBox(a), err),
    actions: [
      !isDoctor ? h('button', { class: 'btn ghost-danger', type: 'button', style: { marginRight: 'auto' }, onclick: async () => { if (await confirmBox(`Удалить запись ${a.name}? Это необратимо.`)) { await api(`/api/admin/appointments/${a.id}`, { method: 'DELETE' }); m.close(); load(); app.refreshBadges(); } } }, 'Удалить') : null,
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Закрыть'),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        try {
          await api(`/api/admin/appointments/${a.id}`, { method: 'PATCH', body: { status: sel.value, staff_id: doc.value || null, date: date.value, time: time.value, note: note.value } });
          toast('Сохранено'); m.close(); load(); app.refreshBadges();
        } catch (ex) { err.textContent = ex.message; }
      } }, 'Сохранить')] });
  }
  const search = h('input', { type: 'search', value: f.q, placeholder: 'Имя или телефон…', 'aria-label': 'Поиск', oninput: debounce((e) => { f.q = e.target.value.trim(); load(); }, 350) });
  const dateIn = h('input', { type: 'date', 'aria-label': 'Дата', onchange: (e) => { f.range = 'date'; f.date = e.target.value; load(); } });
  el.replaceChildren(pageTop('Записи'), h('div', { class: 'toolbar' }, rangeBox, dateIn, search), h('div', { class: 'toolbar' }, chipsBox), list);
  await load();
  app.live(debounce(() => load().catch(() => {}), 500));
}

/* =========================== СООБЩЕНИЯ =========================== */
export async function messagesView(el, app) {
  let current = app.params.get('id') ? +app.params.get('id') : null, filter = 'open';
  const listBox = h('div', { class: 'threads' }), conv = h('div', { class: 'conv' });
  const layout = h('div', { class: 'chat-layout' }, listBox, conv);

  async function loadList() {
    const ts = await api(`/api/admin/threads?status=${filter}`);
    listBox.replaceChildren(
      h('div', { class: 'toolbar', style: { padding: '12px 14px', margin: 0, borderBottom: '1px solid var(--line)' } },
        h('div', { class: 'chips' }, [['open', 'Открытые'], ['closed', 'Закрытые']].map(([k, l]) => h('button', { class: `chip ${filter === k ? 'on' : ''}`, type: 'button', onclick: () => { filter = k; loadList(); } }, l)))),
      ...(ts.length ? ts.map((t) => h('button', { class: `th ${t.unread_staff ? 'unread' : ''} ${t.status === 'closed' ? 'closed' : ''} ${current === t.id ? 'on' : ''}`, type: 'button', onclick: () => openThread(t.id) },
        h('div', { class: 't1' }, h('span', {}, t.name, t.via_tg ? h('span', { title: 'Из Telegram-бота', style: { marginLeft: '6px' } }, '✈️') : null), h('small', {}, ago(t.last_at))),
        h('div', { class: 't2' }, `${t.last_sender === 'staff' ? 'Вы: ' : ''}${t.last_body || ''}`))) : [empty('chat', filter === 'open' ? 'Новых обращений нет' : 'Закрытых обращений нет')]));
  }
  async function openThread(id, keepScroll = false) {
    current = id; layout.classList.add('in-conv');
    const { thread, messages } = await api(`/api/admin/threads/${id}`);
    const body = h('div', { class: 'conv-body' }, messages.map((m) => h('div', { class: `msg ${m.sender === 'patient' ? 'p' : 's'}` }, m.body, h('small', {}, fmtTime(m.created_at)))));
    const ta = h('textarea', { rows: 1, placeholder: 'Ответ пациенту… (Enter — отправить, Shift+Enter — перенос)', 'aria-label': 'Ответ' });
    const send = async () => {
      const text = ta.value.trim(); if (!text) return;
      ta.value = ''; try { await api(`/api/admin/threads/${id}/messages`, { method: 'POST', body: { body: text } }); openThread(id); loadList(); } catch (ex) { ta.value = text; toast(ex.message, 'err'); }
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    conv.replaceChildren(
      h('div', { class: 'conv-head' }, h('button', { class: 'icon-btn back-btn', type: 'button', 'aria-label': 'Назад', onclick: () => layout.classList.remove('in-conv') }, ic('back')),
        h('div', {}, h('b', {}, thread.name), h('div', { class: 'hint' }, thread.phone ? h('a', { href: `tel:${thread.phone}` }, prettyPhone(thread.phone)) : 'телефон не указан', ` · с ${fmtDT(thread.created_at)}`, thread.via_tg ? ' · ✈️ Telegram: ответ придёт пациенту в бот' : '')), h('div', { class: 'sp' }),
        thread.phone ? h('a', { class: 'btn sm', href: `#/appointments?q=${encodeURIComponent(thread.phone)}` }, ic('cal'), 'Записи') : null,
        h('button', { class: 'btn sm', type: 'button', onclick: async () => { await api(`/api/admin/threads/${id}`, { method: 'PATCH', body: { status: thread.status === 'open' ? 'closed' : 'open' } }); toast(thread.status === 'open' ? 'Обращение закрыто' : 'Обращение открыто'); current = null; conv.replaceChildren(empty('chat', 'Выберите обращение слева')); layout.classList.remove('in-conv'); loadList(); } }, thread.status === 'open' ? 'Закрыть' : 'Открыть снова'),
        state.user.role === 'admin' ? h('button', { class: 'icon-btn', type: 'button', title: 'Удалить', 'aria-label': 'Удалить', onclick: async () => { if (await confirmBox(`Удалить переписку с ${thread.name}?`)) { await api(`/api/admin/threads/${id}`, { method: 'DELETE' }); current = null; conv.replaceChildren(empty('chat', 'Выберите обращение слева')); layout.classList.remove('in-conv'); loadList(); } } }, ic('trash')) : null),
      body, h('div', { class: 'conv-reply' }, ta, h('button', { class: 'btn primary', type: 'button', onclick: send }, ic('send'), 'Отправить')));
    body.scrollTop = body.scrollHeight; if (!keepScroll) ta.focus();
    app.refreshBadges(); loadList();
  }
  el.replaceChildren(pageTop('Сообщения'), layout);
  conv.replaceChildren(empty('chat', 'Выберите обращение слева'));
  await loadList();
  if (current) await openThread(current);
  app.live(debounce(async (type, d) => {
    await loadList();
    if (current && (type === 'message' && d?.thread_id === current)) openThread(current, true);
  }, 300));
}
