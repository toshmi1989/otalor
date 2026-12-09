import { $, h, ic, api, state, toast, beep, ROLES } from './ui.js';
import { dashboardView, appointmentsView, messagesView } from './views1.js';
import { contentView, usersView, settingsView } from './views2.js';

const app = {
  params: new URLSearchParams(), liveHandler: null,
  live(fn) { this.liveHandler = fn; },
  go(hash) { location.hash = hash; },
  async refreshBadges() {
    if (state.user.role === 'doctor') return;
    try {
      const s = await api('/api/admin/stats');
      state.bot = s.bot;
      const set = (id, n) => { const el = $(`#cnt-${id}`); if (el) { el.textContent = n; el.hidden = !n; } };
      set('appointments', s.pending); set('messages', s.unread);
    } catch { /* не критично */ }
  },
};

const NAV = [
  ['dashboard', 'Обзор', 'dash', ['admin', 'reception']],
  ['appointments', 'Записи', 'cal', ['admin', 'reception', 'doctor']],
  ['messages', 'Сообщения', 'chat', ['admin', 'reception']],
  ['news', 'Новости', 'news', ['admin', 'reception']],
  ['staff', 'Врачи и персонал', 'team', ['admin']],
  ['services', 'Услуги', 'service', ['admin']],
  ['users', 'Сотрудники и Telegram', 'users', ['admin']],
  ['settings', 'Настройки', 'settings', ['admin']],
];
const VIEWS = {
  dashboard: dashboardView, appointments: appointmentsView, messages: messagesView,
  news: (el, a) => contentView('news', el, a), staff: (el, a) => contentView('staff', el, a), services: (el, a) => contentView('services', el, a),
  users: usersView, settings: settingsView,
};

function showLogin(msg = '') {
  closeLive();
  const err = h('p', { class: 'err', role: 'alert' }, msg);
  const form = h('form', { class: 'login-card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const btn = $('button', form); btn.disabled = true;
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: { login: form.login.value, password: form.password.value } });
      state.user = r.user; await boot();
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  } },
  h('div', { class: 'login-logo' }, logoSvg(), h('span', {}, 'OTA ', h('b', {}, 'LOR'), h('small', {}, 'CLINIC'))),
  h('p', { class: 'sub' }, 'Панель управления клиникой'),
  h('div', { class: 'field' }, h('label', { for: 'l1' }, 'Логин'), h('input', { id: 'l1', name: 'login', autocomplete: 'username', required: true, autofocus: true })),
  h('div', { class: 'field' }, h('label', { for: 'l2' }, 'Пароль'), h('input', { id: 'l2', name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  err, h('button', { class: 'btn primary', type: 'submit' }, 'Войти'));
  $('#app').replaceChildren(h('div', { class: 'login' }, form));
}
function logoSvg() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '232 142 816 909'); s.setAttribute('class', 'ic logo-ic');
  s.innerHTML = `<path d="M551.0 1040.9C500.1 1036.8 449.0 1023.4 402.5 1001.8C380.0 991.3 374.3 983.8 379.5 971.2C384.5 959.4 395.3 956.3 409.5 962.6C443.9 977.9 467.4 986.5 472.9 985.6C475.3 985.2 477.3 985.6 479.4 987.0C483.0 989.1 494.5 992.0 499.7 992.0C501.7 992.0 504.7 992.8 506.4 993.9C511.9 997.2 536.7 1000.6 566.8 1002.1C780.4 1012.7 968.5 846.0 995.2 622.5C996.9 607.8 997.0 550.2 995.2 536.0C978.6 401.4 901.8 291.0 783.3 231.6C733.5 206.7 682.2 194.3 624.5 193.3C579.0 192.5 563.3 194.8 561.4 202.6C560.2 207.3 558.7 207.4 550.0 203.5C541.9 199.8 541.9 199.8 531.7 202.0C498.5 209.2 467.6 220.3 432.9 237.5C414.1 246.8 409.8 247.8 403.0 244.1C391.2 237.8 389.6 220.6 400.1 212.8C405.4 208.9 422.9 199.5 438.4 192.3C568.7 131.9 720.7 139.9 837.0 213.3C1006.6 320.4 1079.6 527.9 1015.2 720.0C946.4 925.2 755.6 1057.1 551.0 1040.9Z" fill="#e6ecff"/><path d="M507.0 992.9C506.2 992.4 503.4 992.0 500.8 992.0C493.6 992.0 483.0 989.2 479.7 986.4C477.4 984.4 476.1 984.1 473.4 984.6C469.1 985.4 469.0 983.9 472.9 979.5C476.1 975.8 477.0 973.7 491.0 934.0C496.6 918.3 502.4 901.9 504.0 897.5C505.6 893.1 509.2 883.0 512.1 875.0C527.5 831.5 544.6 818.1 584.9 818.0C629.3 817.8 640.8 809.2 635.4 780.2C631.6 759.8 635.1 746.8 647.5 735.2C655.0 728.2 654.7 729.2 651.6 721.5C648.8 714.7 647.9 713.9 639.0 709.8C627.0 704.3 627.5 703.1 642.0 703.0C649.0 703.0 652.6 702.5 655.5 701.1C663.2 697.7 669.5 687.6 667.0 683.0C662.2 674.0 661.3 660.0 665.0 650.5C670.1 637.5 682.2 629.0 701.6 624.9C735.1 617.9 738.6 616.4 742.2 608.3C747.0 597.4 743.4 591.5 708.5 553.0C632.9 469.7 632.7 469.1 647.9 402.0C657.8 358.8 657.2 334.8 645.8 303.0C633.7 269.2 603.3 235.0 565.6 212.8C561.1 210.1 561.0 209.9 561.0 205.2C561.0 200.3 561.1 200.3 565.9 197.7C575.2 192.9 582.4 193.0 583.5 198.0C584.2 201.2 590.9 207.9 596.0 210.5C605.0 215.1 621.3 227.6 631.6 237.6C665.5 270.7 681.4 307.7 681.4 353.5C681.4 375.1 681.1 377.8 674.0 413.0C664.8 458.7 666.3 462.6 710.3 510.3C758.0 562.1 763.1 568.2 769.7 581.5C779.1 600.2 775.6 621.2 760.8 634.5C751.6 642.8 740.9 647.1 718.8 651.4C695.6 656.0 690.9 661.8 698.1 677.0C705.3 692.3 702.2 704.4 688.1 715.0C684.8 717.5 684.8 717.5 686.6 723.7C689.7 735.0 686.3 743.8 675.8 751.5C665.0 759.4 663.5 763.9 666.6 779.3C671.7 804.3 662.8 825.9 642.6 837.9C631.1 844.7 621.6 846.7 593.0 847.9C557.3 849.5 552.9 852.9 541.5 888.0C517.9 960.6 510.0 986.4 510.0 990.2C510.0 993.3 509.0 994.2 507.0 992.9ZM727.4 763.4C725.3 755.0 733.6 736.5 743.5 727.1C760.3 711.5 778.4 708.1 828.1 711.5C881.0 715.1 905.7 707.9 930.5 681.8C939.3 672.5 941.4 672.4 938.6 681.2C932.3 700.6 917.4 717.2 897.9 726.5C879.2 735.3 867.2 736.7 824.4 735.0C770.0 732.8 752.8 737.4 735.6 758.9C729.9 766.0 728.3 766.9 727.4 763.4Z" fill="#31f7ae"/><path d="M675.1 987.4C673.9 985.9 672.6 983.1 672.0 981.1C671.5 979.1 670.4 976.6 669.6 975.5C665.9 970.6 669.2 916.0 674.7 890.0C675.5 885.9 676.6 880.7 677.0 878.5C680.3 861.3 696.8 831.6 711.0 817.3C739.8 788.3 766.9 780.0 832.5 780.0C863.7 780.0 874.8 778.8 890.1 774.0C899.5 771.0 899.5 771.0 901.2 773.1C905.7 778.4 901.2 783.7 885.1 791.9C869.4 799.9 860.6 801.4 813.0 804.0C784.8 805.6 767.7 810.1 749.7 820.8C737.0 828.4 721.7 845.0 719.6 853.6C719.2 855.2 718.0 857.4 717.0 858.5C716.0 859.6 714.3 862.8 713.2 865.5C712.1 868.2 710.2 872.9 709.1 875.8C706.9 881.2 703.5 900.1 702.5 912.5C701.2 928.3 701.3 970.7 702.6 973.1C705.1 977.7 704.4 981.2 701.0 980.8C698.7 980.6 697.4 981.2 695.3 983.8C693.2 986.1 690.9 987.4 686.5 988.5C678.5 990.5 677.5 990.4 675.1 987.4ZM367.5 720.6C346.1 715.1 325.3 695.2 313.4 668.8C305.0 650.0 294.0 629.5 284.6 615.0C266.8 587.4 253.2 559.6 249.0 542.5C237.3 494.4 241.1 455.6 261.5 414.9C270.5 396.7 276.2 389.0 292.1 372.9C299.9 365.0 306.6 357.4 307.0 356.0C307.5 354.0 308.3 353.5 311.1 353.4C314.8 353.4 316.8 352.5 324.8 347.2C328.0 345.1 330.3 342.7 330.7 341.2C331.7 337.0 357.5 327.0 367.3 327.0C369.9 327.0 373.5 326.3 375.1 325.4C386.4 319.6 438.9 326.0 446.2 334.1C447.1 335.2 449.0 336.0 450.4 336.0C452.4 336.0 453.3 336.8 454.4 339.3C455.4 341.7 457.7 343.8 463.0 347.1C484.3 360.0 502.4 385.4 509.1 411.5C519.9 453.5 503.0 506.4 470.4 533.2C466.3 536.5 463.0 539.9 463.0 540.6C463.0 545.3 452.2 541.9 449.6 536.5C446.1 529.3 447.9 524.9 457.9 516.1C500.8 478.0 504.5 413.1 465.9 376.4C418.5 331.4 331.6 346.5 290.1 407.1C252.7 461.6 253.7 528.5 292.8 591.0C295.1 594.6 298.0 599.3 299.3 601.5C300.6 603.7 304.8 610.7 308.7 617.0C314.7 626.9 326.2 649.8 331.3 662.2C344.1 693.0 372.7 708.7 398.2 699.0C420.5 690.5 428.8 667.9 421.5 635.5C417.6 618.0 416.7 617.0 405.5 617.0C389.5 617.0 366.0 606.6 366.0 599.5C366.0 598.8 364.7 598.0 363.0 597.7C354.3 595.9 344.0 571.5 343.9 552.5C343.8 514.3 366.6 487.8 410.4 475.4C426.6 470.8 427.2 470.6 435.9 464.5C445.0 458.1 445.6 456.2 440.1 450.7C437.8 448.4 434.5 444.5 432.7 442.0C423.1 428.8 400.4 423.0 381.5 429.0C350.7 438.7 329.9 468.5 321.4 515.4C317.9 534.6 316.8 536.3 313.2 528.8C291.5 482.2 326.2 415.6 379.0 402.7C430.6 390.1 478.4 433.3 457.8 473.9C451.0 487.3 443.6 492.3 420.9 499.3C404.5 504.3 392.1 510.2 387.0 515.3C369.9 532.6 365.6 556.2 376.3 574.1C383.1 585.5 392.3 589.8 412.5 590.9C426.6 591.7 429.9 592.8 435.8 598.4C441.9 604.1 446.5 617.4 443.9 622.1C443.3 623.4 443.3 624.6 444.2 626.0C445.2 627.6 445.2 628.5 443.8 630.8C442.3 633.2 442.3 634.6 443.2 641.1C448.0 675.1 434.4 703.6 407.0 716.9C397.5 721.5 397.5 721.5 385.0 721.7C377.4 721.8 370.5 721.4 367.5 720.6Z" fill="#3d7bff"/>`;
  return s;
}

let es;
function closeLive() { es?.close(); es = null; }
function openLive() {
  closeLive();
  es = new EventSource('/api/admin/events');
  const note = (msg) => { toast(msg); beep(); };
  es.addEventListener('appointment', () => { note('🆕 Новая запись с сайта'); app.refreshBadges(); app.liveHandler?.('appointment'); });
  es.addEventListener('appointment_update', () => { app.refreshBadges(); app.liveHandler?.('appointment'); });
  es.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.from_patient) note(`💬 Сообщение от ${d.name || 'пациента'}`); app.refreshBadges(); app.liveHandler?.('message', d); });
  es.addEventListener('thread', () => { app.refreshBadges(); app.liveHandler?.('thread'); });
}

function route() {
  if (!state.user) return;
  const [name0, qs] = (location.hash.slice(2) || '').split('?');
  const allowed = NAV.filter((n) => n[3].includes(state.user.role)).map((n) => n[0]);
  const name = allowed.includes(name0) ? name0 : allowed[0];
  app.params = new URLSearchParams(qs || ''); app.liveHandler = null;
  $$nav(name);
  const view = $('#view');
  view.replaceChildren();
  $('.side')?.classList.remove('open');
  VIEWS[name](view, app).catch((e) => { view.replaceChildren(h('div', { class: 'card empty' }, 'Не удалось загрузить: ' + e.message)); });
  window.scrollTo(0, 0);
}
function $$nav(name) { document.querySelectorAll('.nav-i').forEach((a) => a.classList.toggle('on', a.dataset.r === name)); }

function showShell() {
  const u = state.user;
  const side = h('aside', { class: 'side' },
    h('div', { class: 'brand' }, logoSvg(), h('span', {}, 'OTA ', h('b', {}, 'LOR'), h('small', {}, 'CLINIC'))),
    NAV.filter((n) => n[3].includes(u.role)).map(([id, label, icon]) => h('a', { class: 'nav-i', href: `#/${id}`, 'data-r': id }, ic(icon), label, ['appointments', 'messages'].includes(id) && u.role !== 'doctor' ? h('span', { class: 'cnt', id: `cnt-${id}`, hidden: true }) : null)),
    h('div', { class: 'grow' }),
    h('a', { class: 'nav-i', href: '/', target: '_blank', rel: 'noopener' }, ic('eye'), 'Открыть сайт'),
    h('div', { class: 'me' }, h('div', { class: 'av' }, u.name[0].toUpperCase()), h('div', {}, h('b', {}, u.name), h('small', {}, ROLES[u.role])),
      h('button', { type: 'button', title: 'Выйти', 'aria-label': 'Выйти', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); state.user = null; showLogin(); } }, ic('logout'))));
  const burger = h('button', { class: 'burger', type: 'button', 'aria-label': 'Меню', style: { margin: '14px 0 0 16px' }, onclick: () => side.classList.toggle('open') }, ic('menu'));
  $('#app').replaceChildren(h('div', { class: 'shell' }, side, h('div', {}, burger, h('main', { class: 'main', id: 'view' }))));
}

async function boot() {
  try {
    const me = await api('/api/admin/me');
    if (!me.user) return showLogin();
    state.user = me.user; state.bot = me.bot;
  } catch { return showLogin(); }
  state.onUnauthorized = () => { if (state.user) { state.user = null; showLogin('Сессия истекла — войдите снова'); } };
  showShell(); openLive(); app.refreshBadges(); route();
}
addEventListener('hashchange', route);
boot();
