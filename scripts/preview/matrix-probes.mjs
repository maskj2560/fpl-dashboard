/* global document, getComputedStyle, innerWidth, innerHeight, scrollX */
// Self-contained functions run in the page by Playwright. Measurements are in CSS pixels.
export function dimensions(deep) {
  const root = document.documentElement;
  const nav = document.querySelector('.topbar nav');
  const result = { width: innerWidth, height: innerHeight, client: root.clientWidth, scroll: root.scrollWidth,
    nav: getComputedStyle(nav).position, theme: root.dataset.theme, font: getComputedStyle(root).fontSize };
  if (!deep) return result;
  const overflow = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!el.clientWidth || !el.checkVisibility() || el.closest('.skip-link, .sr-only, svg, .visually-hidden')) continue;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (style.clipPath !== 'none' || style.clip !== 'auto') continue;
    const local = el.closest('.table-scroll, #live-player-scroll');
    const outside = !local && (r.left < -1 || r.right > innerWidth + 1);
    const clipped = el.scrollWidth > el.clientWidth + 2 && !['scroll','auto'].includes(style.overflowX);
    if (outside || clipped) overflow.add([el.id || el.className || el.tagName,
      outside ? 'utenfor' : style.overflowX, el.clientWidth, el.scrollWidth].join(' '));
  }
  // A page can fit and still print a trend arrow over its rank.
  for (const rank of document.querySelectorAll('td.rang')) {
    const arrow = rank.querySelector('span');
    if (!arrow || !rank.offsetWidth) continue;
    const range = document.createRange();
    range.selectNodeContents(rank.firstChild);
    if (range.getBoundingClientRect().right > arrow.getBoundingClientRect().left + 0.5) overflow.add('rang + pil');
  }
  result.overflow = [...overflow].slice(0, 25);
  return result;
}

export function lastColumn(box) {
  const row = [...box.querySelectorAll('tbody tr')].find(tr => tr.cells.length > 1 && tr.offsetWidth);
  if (!row || box.scrollWidth <= box.clientWidth + 1) return;
  const name = box.querySelector('caption')?.textContent.trim();
  const identity = [...row.cells].find(cell => getComputedStyle(cell).position === 'sticky')
    || row.querySelector('th') || row.cells[0];
  const geometry = el => el.getBoundingClientRect();
  const start = geometry(identity).x;
  const indicator = box.className;
  const left = geometry(box).left + box.clientLeft;
  const pageX = scrollX;
  box.scrollLeft = box.scrollWidth;
  const id = geometry(identity);
  const last = geometry(row.cells[row.cells.length - 1]);
  return { name, indicator, dx: scrollX - pageX, distance: box.scrollLeft, first: identity.innerText.slice(0, 60),
    retained: id.x >= left - 1 && id.right < last.x + 1, pinned: Math.abs(start - id.x) < 1,
    last: row.cells[row.cells.length - 1].innerText.slice(0, 60),
    visible: last.x >= left - 1 && last.right <= left + box.clientWidth + 1,
    gap: Math.round(last.x - id.right) };
}

export function colors() {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const pixels = new Map();
  function rgba(color) {
    if (!pixels.has(color)) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      pixels.set(color, Array.from(ctx.getImageData(0, 0, 1, 1).data));
    }
    return pixels.get(color);
  }
  function blend(color, bg, opacity = 1) {
    const a = color[3] / 255 * opacity;
    return bg.map((v, i) => Math.round(v * (1 - a) + color[i] * a));
  }
  const background = new Map([[null, [255, 255, 255]]]);
  function bg(el) {
    if (!background.has(el)) {
      const s = getComputedStyle(el);
      background.set(el, blend(rgba(s.backgroundColor), bg(el.parentElement), Number(s.opacity)));
    }
    return background.get(el);
  }
  function luminance(rgb) {
    return rgb.map(c => c / 255).reduce((sum, x, i) =>
      sum + [0.2126, 0.7152, 0.0722][i] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4), 0);
  }
  const pairs = new Map();
  const small = new Map();
  const gradients = new Set();
  const hex = rgb => '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('');
  const identifier = el => el.id || el.getAttribute('class') || el.tagName;
  let targets = 0;
  function record(el, kind, color, base, required, opacity = 1) {
    if (!color || color === 'none') return;
    const ink = blend(rgba(color), base, opacity);
    const a = luminance(ink) + 0.05, b = luminance(base) + 0.05;
    const ratio = Math.max(a/b, b/a);
    const key = [kind, hex(ink), hex(base)].join(' ');
    if (!pairs.has(key)) pairs.set(key, { pair: key, ratio: +ratio.toFixed(3), fail: ratio < required,
      example: identifier(el), count: 0 });
    pairs.get(key).count++;
  }
  for (const el of document.querySelectorAll('body *')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      !el.getClientRects().length || el.closest('.skip-link, .sr-only, .visually-hidden')) continue;
    const s = getComputedStyle(el);
    if (s.clipPath !== 'none' || s.clip !== 'auto') continue;
    if (s.backgroundImage.includes('gradient')) gradients.add(identifier(el));
    const special = el.closest('.banner, .source-warning') ? 'varsel' : el.closest('.fdr') ? 'FDR' :
      el.closest('.row-me,.row-rival,[aria-current]') ? 'valgt' : el.closest('.pitch,.match-pitch') ? 'bane' :
        el.closest('.hint,.dim') ? 'dempet' : 'tekst';
    if ([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) ||
        el.matches('select,input:not([type=checkbox],[type=radio])')) {
      if (special === 'bane' && !rgba(s.backgroundColor)[3] &&
          getComputedStyle(el.closest('.pitch,.match-pitch')).backgroundImage.includes('gradient')) {
        for (const stripe of ['--pitch-stripe-a','--pitch-stripe-b']) {
          record(el, special, s.color, rgba(s.getPropertyValue(stripe)).slice(0, 3), 4.5, Number(s.opacity));
        }
      } else record(el, special, el.matches('svg text') ? s.fill : s.color, bg(el), 4.5, Number(s.opacity));
    }
    if (el.matches('input:placeholder-shown[placeholder]')) {
      const p = getComputedStyle(el, '::placeholder');
      record(el, 'eksempel', p.color, bg(el), 4.5, Number(p.opacity));
    }
    if (el.matches('svg[role=img] :is(polyline,path,rect,circle,line)')) {
      record(el, el.matches('line') ? 'hjelpelinje' : 'graf', ['polyline','line'].includes(el.localName) || s.fill === 'none' ? s.stroke : s.fill,
        bg(el), 3, Number(s.opacity));
    }
    if (s.outlineStyle !== 'none' && el.matches(':focus-visible,:focus-within')) {
      record(el, 'fokus', s.outlineColor, bg(parseFloat(s.outlineOffset) < 0 ? el : el.parentElement), 3);
    }
    if (!el.matches('button,a[href],input,select,summary,textarea')) continue;
    if (parseFloat(s.borderTopWidth) && rgba(s.borderTopColor)[3]) {
      record(el, el.matches('.squad-alerts a,.marsk-link') ? 'skillelinje' : 'kant', s.borderTopColor, bg(el.parentElement), 3);
    }
    const target = el.labels?.[0]?.contains(el) ? el.labels[0] : el;
    const { width, height } = target.getBoundingClientRect();
    targets++;
    if (width < 43.99 || height < 43.99) {
      const key = identifier(target);
      const value = small.get(key) || { key, width: Infinity, height: Infinity, count: 0 };
      value.width = Math.min(value.width, +width.toFixed(1));
      value.height = Math.min(value.height, +height.toFixed(1));
      value.count++;
      small.set(key, value);
    }
  }
  return { targets, small: [...small.values()], pairs: [...pairs.values()], gradients: [...gradients] };
}
