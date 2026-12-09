import { esc, fmtDate, getLang, pick, spiralPath } from './common.js';

// [от, до, цвет текста поверх]
export const GRAD = [['#ff6f4e', '#ffc857', '#0b1e2b'], ['#18b7a0', '#9be8d0', '#0b1e2b'], ['#1b4155', '#18b7a0', '#f7f1e7'], ['#ff9277', '#ff6f4e', '#0b1e2b'], ['#12303f', '#ff6f4e', '#f7f1e7']];

export function newsCard(n, i = 0) {
  const uz = getLang() === 'uz';
  const g = GRAD[(n.id || i) % GRAD.length];
  const cover = n.cover ? `<img src="${esc(n.cover)}" alt="" loading="lazy">` : `<div class="gen" style="background:linear-gradient(135deg,${g[0]},${g[1]})"><svg viewBox="0 0 48 48"><path d="${spiralPath()}"/></svg></div>`;
  return `<a class="ncard" href="/news/${esc(n.slug)}" data-reveal style="--d:${(i % 3) * 0.1}s">
    <div class="ncover">${cover}</div>
    <div class="nbody"><time datetime="${esc(n.published_at)}">${esc(fmtDate(n.published_at))}</time><h3>${esc(pick(n, 'title'))}</h3><p>${esc(pick(n, 'excerpt'))}</p>
    <span class="more">${uz ? 'O‘qish' : 'Читать'} <svg><use href="#i-arrow"/></svg></span></div></a>`;
}
