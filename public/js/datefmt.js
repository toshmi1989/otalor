// Форматирование дат для RU/UZ. Узбекские названия заданы вручную: локаль uz-UZ есть не в каждом браузере
// (там выходило «M12 9, Wed»), а на сервере это та же функция — страницы новостей отдаются с готовыми датами.
const UZ_MON = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const UZ_DOW = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

/** formatDate('2026-12-09T00:00:00Z', 'uz', { weekday: true, tz: 'UTC' }) → «chorshanba, 9-dekabr» */
export function formatDate(input, lang, { weekday = false, year = false, tz = 'Asia/Tashkent' } = {}) {
  const d = input instanceof Date ? input : new Date(input);
  if (lang !== 'uz') {
    return d.toLocaleDateString('ru-RU', { weekday: weekday ? 'long' : undefined, day: 'numeric', month: 'long', year: year ? 'numeric' : undefined, timeZone: tz });
  }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d).map((x) => [x.type, x.value]));
  const dow = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
  return `${weekday ? `${UZ_DOW[dow]}, ` : ''}${+p.day}-${UZ_MON[+p.month - 1]}${year ? `, ${p.year}-yil` : ''}`;
}
