// ג'רוויס לאנדרואיד: שיחה בהזרמה עם הספק שנבחר, כלים (זיכרון, פתיחת קישורים), קול, שיחות שנשמרות, וקישור לג'רוויס במחשב.
// אין כאן מפתחות: כל בקשה לספק עוברת דרך JarvisNative.request, שמוסיף את המפתח בצד של אנדרואיד.
import { PROVIDERS, buildChat, createParser, httpError, modelsRequest, parseModels } from './providers.js';
import { renderMarkdown } from './md.js';
import { DESIGN_TOOL, DESIGN_GUIDE } from './designer.js';

const N = window.JarvisNative;
const $ = (id) => document.getElementById(id);
const MAX_ROUNDS = 8;

// ------------------------------------------------------------------ שמירה מקומית (בלי סודות)
const store = {
  get(k, d) { try { const v = localStorage.getItem(`jarvis.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`jarvis.${k}`, JSON.stringify(v)); } catch { /* מלא */ } },
};
let settings = { provider: 'gemini', models: {}, effort: 'high', speak: false, autoSend: true, name: '', pcUrl: '', ...store.get('settings', {}) };
let memory = store.get('memory', []);
let history = store.get('history', []);
const saveSettings = () => store.set('settings', settings);
const saveHistory = () => store.set('history', history.slice(-80));
const saveMemory = () => store.set('memory', memory);

// ------------------------------------------------------------------ הגשר לאנדרואיד
const pending = new Map();
let seq = 0;
window.Jarvis = {
  _native(json) {
    const ev = typeof json === 'string' ? JSON.parse(json) : json;
    if (ev.type === 'chunk' || ev.type === 'done') {
      const p = pending.get(ev.id);
      if (!p) return;
      if (ev.type === 'chunk') { for (const l of ev.lines) p.onLine?.(l); return; }
      pending.delete(ev.id);
      p.resolve({ status: ev.status, body: ev.body });
    } else if (ev.type === 'stt') onStt(ev);
    else if (ev.type === 'tts') document.body.classList.toggle('speaking', ev.state === 'start');
  },
  back() {
    if (current !== 'chat') { show('chat'); return true; }
    return false;
  },
};

/** בקשה לספק דרך הגשר. stream: כל שורה ל־onLine. מחזיר { status, body }. */
function call(provider, method, path, body, { stream = false, onLine, signal } = {}) {
  const id = `r${++seq}`;
  return new Promise((resolve) => {
    pending.set(id, { resolve, onLine });
    signal?.addEventListener('abort', () => N.cancel(id), { once: true });
    N.request(id, provider, method, path, body == null ? null : JSON.stringify(body), stream);
  });
}

// ------------------------------------------------------------------ כלים
const TOOLS = [
  { name: 'remember', description: 'לשמור עובדה קצרה וחשובה על המשתמש לשיחות הבאות', parameters: { type: 'object', properties: { fact: { type: 'string', description: 'משפט קצר בעברית' } }, required: ['fact'] } },
  { name: 'forget', description: 'למחוק פריט מהזיכרון לפי המזהה שלו', parameters: { type: 'object', properties: { id: { type: 'string', description: 'המזהה שבסוגריים המרובעים' } }, required: ['id'] } },
  { name: 'open_link', description: 'לפתוח אתר או קישור בדפדפן של הטלפון (רק https)', parameters: { type: 'object', properties: { url: { type: 'string', description: 'כתובת מלאה שמתחילה ב־https://' } }, required: ['url'] } },
  DESIGN_TOOL,
];
const TOOL_LABEL = { remember: 'שומר בזיכרון', forget: 'מוחק מהזיכרון', open_link: 'פותח קישור', design_3d: 'מעצב בתלת־ממד' };

async function runTool(name, args) {
  if (args == null || typeof args !== 'object') return 'הפרמטרים לא תקינים (JSON שבור). תנסה שוב.';
  if (name === 'remember') {
    const fact = String(args.fact ?? '').trim().slice(0, 300);
    if (!fact) return 'חסרה עובדה.';
    const item = { id: Math.random().toString(16).slice(2, 8), text: fact, at: new Date().toISOString() };
    memory = [...memory, item].slice(-100); saveMemory(); renderMemory();
    return `נשמר [${item.id}].`;
  }
  if (name === 'forget') {
    const before = memory.length;
    memory = memory.filter((m) => m.id !== String(args.id ?? '')); saveMemory(); renderMemory();
    return memory.length < before ? 'נמחק.' : 'לא מצאתי פריט כזה.';
  }
  if (name === 'open_link') {
    const url = String(args.url ?? '');
    if (!/^https:\/\/[^\s]+$/.test(url)) return 'אפשר לפתוח רק כתובות https.';
    N.openExternal(url);
    return `נפתח: ${url}`;
  }
  if (name === 'design_3d') return design(args);
  return `אין כלי בשם ${name}.`;
}

function systemPrompt() {
  const who = settings.name || 'המשתמש';
  const now = new Intl.DateTimeFormat('he-IL', { dateStyle: 'full', timeStyle: 'short' }).format(new Date());
  return `אתה ג'רוויס, עוזר אישי חכם, חם וענייני, שרץ באפליקציה בטלפון של ${who}. אתה מדבר עברית טבעית (אלא אם פונים אליך בשפה אחרת).
- תשובות קצרות וברורות כברירת מחדל; מפורטות כשמבקשים או כשהנושא דורש. בלי הקדמות מיותרות.
- אם לא בטוח, אומר את זה. לא ממציא עובדות, מספרים, קישורים או מקורות.
- כש${who} משתף משהו שכדאי לזכור לאורך זמן (שם, העדפה, משפחה, עבודה, מטרה), שומר עם remember. מוחק עם forget כשמבקשים.
- open_link פותח אתר בדפדפן של הטלפון כשמבקשים ("תפתח לי…").
- התשובות עשויות להיות מוקראות בקול, אז בלי טבלאות ארוכות כשאין צורך.

${DESIGN_GUIDE}

מה שאתה זוכר על ${who}:
${memory.length ? memory.map((m) => `- [${m.id}] ${m.text}`).join('\n') : '(עוד כלום)'}

עכשיו: ${now}.`;
}

// ------------------------------------------------------------------ שיחה
const log = $('log');
let busy = false, controller = null;
const scrollDown = () => { log.scrollTop = log.scrollHeight; };

function bubble(kind, text = '') {
  log.querySelector('.welcome')?.remove();
  const el = document.createElement('div');
  el.className = `m ${kind}`;
  el.dir = 'auto';
  if (kind.startsWith('bot')) renderMarkdown(el, text); else el.textContent = text;
  log.append(el);
  scrollDown();
  return el;
}

function welcome() {
  const w = document.createElement('div');
  w.className = 'welcome';
  const h = document.createElement('h1'); h.textContent = settings.name ? `היי ${settings.name}, במה אפשר לעזור?` : 'היי, במה אפשר לעזור?';
  const p = document.createElement('p'); p.textContent = hasKey(settings.provider) ? 'אפשר לכתוב, או ללחוץ על המיקרופון ולדבר.' : 'כדי להתחיל צריך מפתח של ספק AI: עמוד ההגדרות.';
  const chips = document.createElement('div'); chips.className = 'chips';
  for (const t of ['תכתוב לי הודעה יפה ליום הולדת', 'תסביר לי משהו מעניין על החלל', 'תעזור לי לתכנן את השבוע']) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = t; b.onclick = () => ask(t); chips.append(b);
  }
  w.append(h, p, chips);
  log.replaceChildren(w);
}

function renderHistory() {
  log.replaceChildren();
  const shown = history.filter((m) => (m.role === 'user' || (m.role === 'assistant' && m.content && !m.toolCalls?.length)));
  if (!shown.length) { welcome(); return; }
  for (const m of shown.slice(-60)) bubble(m.role === 'user' ? 'user' : 'bot', m.content);
}

function setBusy(on, label) {
  busy = on;
  document.body.classList.toggle('busy', on);
  $('send').hidden = on; $('stop').hidden = !on;
  $('status').textContent = label ?? (on ? 'חושב…' : 'מוכן');
}

async function ask(text) {
  const q = String(text ?? '').trim();
  if (!q || busy) return;
  const provider = settings.provider;
  const model = settings.models[provider];
  bubble('user', q);
  if (!hasKey(provider)) { bubble('error', `עדיין לא הוזן מפתח של ${PROVIDERS[provider].label}. בעמוד ההגדרות מזינים מפתח, וזה לוקח דקה.`); return; }
  if (!model) { bubble('error', 'עדיין לא נבחר מודל. בוחרים אותו בעמוד ההגדרות.'); return; }
  history.push({ role: 'user', content: q });
  saveHistory();
  N.stopSpeaking();
  controller = new AbortController();
  setBusy(true);
  let el = null, tools = TOOLS, final = '', partial = '';
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const messages = history.slice(-40);
      while (messages.length && messages[0].role !== 'user') messages.shift(); // לא מתחילים באמצע סבב של כלים
      const { path, body } = buildChat(provider, { model, system: systemPrompt(), messages, tools, effort: settings.effort });
      const parser = createParser(provider);
      el = bubble('bot streaming');
      let shown = '', streamError = null;
      const res = await call(provider, 'POST', path, body, {
        stream: true, signal: controller.signal,
        onLine: (line) => {
          if (streamError) return;
          try {
            for (const ev of parser.feed(line)) { shown += ev.text; partial = shown; renderMarkdown(el, shown); scrollDown(); }
          } catch (err) { streamError = err; }
        },
      });
      if (res.status !== 200) {
        const e = httpError(provider, res.status, res.body);
        // מודל חינמי שלא תומך בכלים: מנסים שוב בלי כלים
        if (tools.length && (res.status === 400 || res.status === 404) && /tool|function/i.test(res.body)) { el.remove(); tools = []; round--; continue; }
        throw Object.assign(new Error(e.message), { code: e.code });
      }
      if (streamError) throw streamError;
      const out = parser.finish();
      el.classList.remove('streaming');
      const calls = out.toolCalls.filter((c) => c.name);
      if (!calls.length) {
        final = out.text.trim() || (out.stop === 'refusal' ? 'אני לא יכול לעזור עם זה.' : '(אין תשובה)');
        renderMarkdown(el, final);
        history.push({ role: 'assistant', content: final });
        break;
      }
      if (!out.text.trim()) el.remove();
      history.push({ role: 'assistant', content: out.text, toolCalls: calls, raw: out.raw });
      for (const c of calls) {
        bubble('tool', `· ${TOOL_LABEL[c.name] ?? c.name}`);
        history.push({ role: 'tool', toolCallId: c.id, name: c.name, content: c.bad ? 'הפרמטרים לא תקינים (JSON שבור). תנסה שוב.' : await runTool(c.name, c.args) });
      }
      if (round === MAX_ROUNDS - 1) { final = 'עצרתי אחרי יותר מדי צעדים.'; bubble('note', final); }
    }
  } catch (err) {
    el?.classList.remove('streaming');
    if (el && !el.textContent.trim()) el.remove();
    // תשובה שנעצרה באמצע נשמרת בהיסטוריה (כדי שהשאלה לא תישאר בלי תשובה)
    if (partial.trim() && history.at(-1)?.role === 'user') history.push({ role: 'assistant', content: `${partial.trim()} …(נעצר)` });
    if (err.code === 'cancelled' || controller.signal.aborted) bubble('note', 'נעצר.');
    else bubble('error', err.message);
  } finally {
    saveHistory();
    setBusy(false);
    controller = null;
  }
  if (final && settings.speak) N.speak(final.replace(/[*_`#>|]/g, '').replace(/https?:\/\/\S+/g, 'קישור'));
}

// ------------------------------------------------------------------ קול
let listening = false;
function onStt(ev) {
  if (ev.state === 'listening') { listening = true; $('mic').classList.add('rec'); $('status').textContent = 'מקשיב…'; return; }
  if (ev.state === 'partial') { $('input').value = ev.text; autoGrow(); return; }
  if (ev.state === 'processing') { $('status').textContent = 'מזהה…'; return; }
  listening = false;
  $('mic').classList.remove('rec');
  $('status').textContent = busy ? 'חושב…' : 'מוכן';
  if (ev.state === 'error') { bubble('note', ev.text); return; }
  if (ev.state === 'final') {
    $('input').value = ev.text; autoGrow();
    if (ev.text && settings.autoSend) { $('input').value = ''; autoGrow(); ask(ev.text); }
  }
}
$('mic').addEventListener('click', () => {
  if (listening) { N.stopListening(); return; }
  N.stopSpeaking();
  N.listen('he-IL');
});

// ------------------------------------------------------------------ הקלדה
const input = $('input');
function autoGrow() { input.style.height = 'auto'; input.style.height = `${Math.min(140, input.scrollHeight)}px`; }
input.addEventListener('input', autoGrow);
$('composer').addEventListener('submit', (e) => { e.preventDefault(); const t = input.value; input.value = ''; autoGrow(); ask(t); });
$('stop').addEventListener('click', () => { controller?.abort(); N.stopSpeaking(); });
$('new-chat').addEventListener('click', () => { if (busy) return; history = []; saveHistory(); N.stopSpeaking(); welcome(); show('chat'); });
log.addEventListener('click', (e) => { const a = e.target.closest('a[data-href]'); if (a) { e.preventDefault(); N.openExternal(a.dataset.href); } });

// ------------------------------------------------------------------ סטודיו תלת־ממד
let designs = store.get('designs', []);
let viewer = null, currentDesign = null;
const saveDesigns = () => store.set('designs', designs.slice(-30));
async function getViewer() {
  if (viewer) return viewer;
  const { createViewer } = await import('./viewer.js'); // three.js נטען רק כשצריך
  viewer = createViewer($('stage-canvas'));
  return viewer;
}
/** מציג עיצוב בסטודיו. מחזיר { stats, warnings } או זורק. */
async function openDesign(d) {
  const v = await getViewer();
  if (v.error) throw new Error(v.error);
  show('studio');
  const r = v.show(d.spec);
  currentDesign = d;
  $('stage-empty').hidden = true;
  $('stage-tools').hidden = false;
  $('stage-title').hidden = false;
  $('stage-title').textContent = `${d.title} · ${r.stats.parts} חלקים`;
  $('stage-msg').hidden = true;
  return r;
}
async function design(args) {
  const title = String(args.title ?? 'עיצוב').trim().slice(0, 80) || 'עיצוב';
  const spec = { title, background: args.background, parts: args.parts };
  if (JSON.stringify(spec).length > 400_000) return 'העיצוב גדול מדי. תצמצם את מספר החלקים או את הנקודות.';
  const d = { id: Math.random().toString(16).slice(2, 8), title, spec, at: new Date().toISOString() };
  let r;
  try { r = await openDesign(d); } catch (err) { return `העיצוב לא נבנה: ${err.message} תתקן ותשלח שוב.`; }
  designs = [...designs.filter((x) => x.title !== title), d].slice(-30);
  saveDesigns();
  renderDesigns();
  const card = bubble('design');
  const t = document.createElement('span'); t.textContent = `🧊 ${title}`;
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'לפתוח';
  b.onclick = () => openDesign(d).catch((err) => bubble('error', err.message));
  card.replaceChildren(t, b);
  const [w, h, dep] = r.stats.size;
  return `המודל "${title}" נבנה ומוצג למשתמש במציג (${r.stats.parts} חלקים, ${r.stats.triangles} משולשים, גודל ${w}×${h}×${dep} מ"מ). אפשר לשמור GLB/STL מהמציג.${r.warnings.length ? ` אזהרות: ${r.warnings.slice(0, 6).join(' | ')}` : ''}`;
}
function renderDesigns() {
  $('designs-empty').hidden = designs.length > 0;
  $('designs').replaceChildren(...[...designs].reverse().map((d) => {
    const li = document.createElement('li');
    const t = document.createElement('strong'); t.dir = 'auto'; t.textContent = d.title;
    const s = document.createElement('small'); s.textContent = `${d.spec.parts?.length ?? 0} חלקים`;
    const open = document.createElement('button'); open.type = 'button'; open.textContent = 'לפתוח';
    open.onclick = () => openDesign(d).catch((err) => msg('stage-msg', err.message, 'warn'));
    const del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = 'מחיקה';
    del.onclick = () => { designs = designs.filter((x) => x.id !== d.id); saveDesigns(); renderDesigns(); };
    li.append(t, s, open, del);
    return li;
  }));
}
const EXPORT = { glb: ['model/gltf-binary', 'glb'], stl: ['model/stl', 'stl'], obj: ['model/obj', 'obj'], png: ['image/png', 'png'] };
for (const b of document.querySelectorAll('[data-export]')) b.addEventListener('click', async () => {
  if (!currentDesign) return;
  const [mime, ext] = EXPORT[b.dataset.export];
  msg('stage-msg', 'שומר…', 'ok');
  try {
    const data = await (await getViewer()).exportFile(b.dataset.export);
    const safe = currentDesign.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'jarvis-3d';
    const r = JSON.parse(N.saveFile(`${safe}.${ext}`, mime, data));
    if (!r.ok) { msg('stage-msg', r.error, 'warn'); return; }
    msg('stage-msg', `נשמר: ${r.path}`, 'ok');
    const share = document.createElement('button'); share.type = 'button'; share.textContent = 'שיתוף';
    share.onclick = () => N.shareFile(r.uri, mime);
    $('stage-msg').append(share);
  } catch (err) { msg('stage-msg', `השמירה נכשלה: ${err.message}`, 'warn'); }
});
$('stage-spin').addEventListener('click', async (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  (await getViewer()).setAutoRotate(on);
});
$('stage-try').addEventListener('click', () => { show('chat'); ask('תעצב לי טבעת זהב עם יהלום'); });
window.addEventListener('resize', () => viewer?.resize?.());

// ------------------------------------------------------------------ זיכרון
function renderMemory() {
  $('memory-empty').hidden = memory.length > 0;
  $('memory-list').replaceChildren(...memory.map((m) => {
    const li = document.createElement('li');
    const t = document.createElement('span'); t.dir = 'auto'; t.textContent = m.text;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'מחיקה';
    b.onclick = () => { memory = memory.filter((x) => x.id !== m.id); saveMemory(); renderMemory(); };
    li.append(t, b);
    return li;
  }));
}
$('memory-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('memory-input').value.trim();
  if (v) { runTool('remember', { fact: v }); $('memory-input').value = ''; }
});

// ------------------------------------------------------------------ הגדרות
let keys = {};
const hasKey = (p) => !!keys[p]?.has;
function loadKeys() { try { keys = JSON.parse(N.keys()); } catch { keys = {}; } }
const msg = (id, text, kind = 'ok') => { const e = $(id); e.hidden = !text; e.className = `note ${kind}`; e.textContent = text ?? ''; };

function renderProviders() {
  $('providers').replaceChildren(...Object.entries(PROVIDERS).map(([id, p]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'provider'; b.setAttribute('role', 'radio'); b.dataset.provider = id;
    b.setAttribute('aria-checked', String(id === settings.provider));
    const s = document.createElement('strong'); s.textContent = p.label;
    const n = document.createElement('small'); n.textContent = p.note;
    b.append(s, n);
    if (hasKey(id)) { const h = document.createElement('span'); h.className = 'has'; h.textContent = `✓ יש מפתח ${keys[id].hint}`; b.append(h); }
    b.onclick = () => { settings.provider = id; saveSettings(); renderSettings(); if (hasKey(id)) loadModels(); };
    return b;
  }));
}

async function loadModels(check = false) {
  const p = settings.provider;
  const sel = $('model-select');
  if (!hasKey(p)) { sel.replaceChildren(new Option('צריך קודם מפתח', '')); return false; }
  sel.replaceChildren(new Option('טוען מודלים…', ''));
  const r = modelsRequest(p);
  const res = await call(p, r.method, r.path, null);
  if (res.status !== 200) {
    const e = httpError(p, res.status, res.body);
    sel.replaceChildren(new Option(settings.models[p] || 'לא נטען', settings.models[p] || ''));
    if (check) msg('key-msg', e.message, 'warn');
    return false;
  }
  let list;
  try { list = parseModels(p, res.body); } catch { list = []; }
  if (!list.length) { sel.replaceChildren(new Option('אין מודלים זמינים במפתח הזה', '')); return false; }
  sel.replaceChildren(...list.slice(0, 300).map((m) => new Option(`${m.name}${p === 'openrouter' && !m.tools ? ' (בלי כלים)' : ''}`, m.id)));
  if (!list.some((m) => m.id === settings.models[p])) { settings.models[p] = list[0].id; saveSettings(); }
  sel.value = settings.models[p];
  return true;
}

function renderSettings() {
  loadKeys();
  renderProviders();
  const p = PROVIDERS[settings.provider];
  $('key-label').textContent = `מפתח API של ${p.label}`;
  $('key-input').placeholder = hasKey(settings.provider) ? `להחלפה: להדביק מפתח חדש (עכשיו ${keys[settings.provider].hint})` : p.keyHint;
  $('key-delete').hidden = !hasKey(settings.provider);
  $('effort-field').hidden = settings.provider !== 'anthropic';
  $('effort').value = settings.effort;
  $('speak').checked = settings.speak;
  $('auto-send').checked = settings.autoSend;
  $('user-name').value = settings.name;
  $('pc-url').value = settings.pcUrl;
  if (!hasKey(settings.provider)) $('model-select').replaceChildren(new Option('צריך קודם מפתח', ''));
  else if (!$('model-select').options.length || !$('model-select').value) $('model-select').replaceChildren(new Option(settings.models[settings.provider] || 'טוען…', settings.models[settings.provider] || ''));
}

$('key-save').addEventListener('click', async () => {
  const k = $('key-input').value.trim();
  if (!k) { msg('key-msg', 'צריך להדביק מפתח.', 'warn'); return; }
  if (!N.setKey(settings.provider, k)) { msg('key-msg', 'המפתח לא נראה תקין (קצר מדי או עם רווחים).', 'warn'); return; }
  $('key-input').value = '';
  renderSettings();
  msg('key-msg', 'בודק את המפתח…', 'ok');
  if (await loadModels(true)) msg('key-msg', 'המפתח נשמר ועובד. בחרתי מודל, ואפשר להחליף.', 'ok');
  renderSettings();
});
$('key-delete').addEventListener('click', () => { N.deleteKey(settings.provider); msg('key-msg', 'המפתח נמחק מהמכשיר.', 'ok'); renderSettings(); });
$('key-get').addEventListener('click', () => N.openExternal(PROVIDERS[settings.provider].keyUrl));
$('model-select').addEventListener('change', (e) => { if (e.target.value) { settings.models[settings.provider] = e.target.value; saveSettings(); } });
$('effort').addEventListener('change', (e) => { settings.effort = e.target.value; saveSettings(); });
$('speak').addEventListener('change', (e) => { settings.speak = e.target.checked; saveSettings(); if (!e.target.checked) N.stopSpeaking(); });
$('auto-send').addEventListener('change', (e) => { settings.autoSend = e.target.checked; saveSettings(); });
$('user-name').addEventListener('change', (e) => { settings.name = e.target.value.trim().slice(0, 40); saveSettings(); });
$('pc-open').addEventListener('click', () => {
  const url = $('pc-url').value.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[\w.-]+(:\d{2,5})?(\/.*)?$/.test(url)) { msg('pc-msg', 'הכתובת צריכה להיות בצורה https://192.168.1.20:8787', 'warn'); return; }
  settings.pcUrl = url; saveSettings();
  msg('pc-msg', N.openRemote(url) ? 'פותח… בפעם הראשונה תתבקש לאשר את טביעת האצבע של המחשב.' : 'הכתובת לא תקינה.', 'ok');
});

// ------------------------------------------------------------------ ניווט
let current = 'chat';
function show(view) {
  current = view;
  for (const b of document.querySelectorAll('.tabs button')) b.toggleAttribute('aria-current', b.dataset.view === view);
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${view}`;
  if (view === 'settings') { renderSettings(); if (hasKey(settings.provider)) loadModels(); }
  if (view === 'memory') renderMemory();
  if (view === 'studio') { renderDesigns(); viewer?.start?.(); requestAnimationFrame(() => viewer?.resize?.()); } else viewer?.stop?.();
  if (view === 'chat' && !history.length) welcome();
}
for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => show(b.dataset.view));

// ------------------------------------------------------------------ התחלה
$('version').textContent = `ג'רוויס לאנדרואיד ${N.version()}`;
loadKeys();
renderHistory();
renderMemory();
if (!hasKey(settings.provider)) {
  const first = Object.keys(PROVIDERS).find(hasKey);
  if (first) { settings.provider = first; saveSettings(); }
}
