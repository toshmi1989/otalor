import { esc, fmtDate, getLang, pick, spiralPath } from './common.js';

// [от, до, цвет текста поверх]
export const GRAD = [['#31f7ae', '#4aa3ff', '#080c36'], ['#12c585', '#9dfbd9', '#080c36'], ['#1a2780', '#12c585', '#f2f5ff'], ['#7dffd2', '#31f7ae', '#080c36'], ['#0f1650', '#31f7ae', '#f2f5ff']];

export function newsCard(n, i = 0) {
  const uz = getLang() === 'uz';
  const g = GRAD[(n.id || i) % GRAD.length];
  const cover = n.cover ? `<img src="${esc(n.cover)}" alt="" loading="lazy">` : `<div class="gen" style="background:linear-gradient(135deg,${g[0]},${g[1]})"><svg viewBox="0 0 48 48"><path d="${spiralPath()}"/></svg></div>`;
  return `<a class="ncard" href="/news/${esc(n.slug)}" data-reveal style="--d:${(i % 3) * 0.1}s">
    <div class="ncover">${cover}</div>
    <div class="nbody"><time datetime="${esc(n.published_at)}">${esc(fmtDate(n.published_at))}</time><h3>${esc(pick(n, 'title'))}</h3><p>${esc(pick(n, 'excerpt'))}</p>
    <span class="more">${uz ? 'O‘qish' : 'Читать'} <svg><use href="#i-arrow"/></svg></span></div></a>`;
}
