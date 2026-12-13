// Markdown בטוח: בונה אלמנטים (בלי innerHTML מהטקסט של המודל). קוד, הדגשות, רשימות, כותרות וקישורי https.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(https:\/\/[^)\s]+\))|(https:\/\/[^\s<>()]+[^\s<>().,;:!?"'])/g;

function inline(parent, text) {
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const t = m[0];
    if (m[1]) { const c = document.createElement('code'); c.textContent = t.slice(1, -1); parent.append(c); }
    else if (m[2]) { const b = document.createElement('strong'); inline(b, t.slice(2, -2)); parent.append(b); }
    else if (m[3]) { const i = document.createElement('em'); inline(i, t.slice(1, -1)); parent.append(i); }
    else {
      const [, label, href] = m[4] ? /^\[([^\]]+)\]\((.+)\)$/.exec(t) : [null, t, t];
      const a = document.createElement('a');
      a.textContent = label; a.href = '#'; a.dataset.href = href; a.dir = 'auto';
      parent.append(a);
    }
    last = m.index + t.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

export function renderMarkdown(el, src) {
  el.replaceChildren();
  const lines = String(src ?? '').replace(/\r/g, '').split('\n');
  let i = 0, para = [];
  const flush = () => { if (para.length) { const p = document.createElement('p'); p.dir = 'auto'; inline(p, para.join('\n')); el.append(p); para = []; } };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      const pre = document.createElement('pre'); const c = document.createElement('code'); c.textContent = code.join('\n'); pre.append(c); el.append(pre);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { flush(); const e = document.createElement(h[1].length <= 2 ? 'h3' : 'h4'); e.dir = 'auto'; inline(e, h[2]); el.append(e); i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d+[.)]/.test(line);
      const list = document.createElement(ordered ? 'ol' : 'ul');
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        const li = document.createElement('li'); li.dir = 'auto'; inline(li, lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); list.append(li); i++;
      }
      el.append(list);
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    para.push(line); i++;
  }
  flush();
}
