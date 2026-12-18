// בדיקת קצה לקצה של הממשק: האפליקציה האמיתית (assets/www) ב־Chromium בגודל של טלפון, עם גשר שמחקה את NativeBridge.java:
// המפתחות נשמרים "בצד של אנדרואיד" (כאן: ב־Node), הממשק מקבל רק יש/אין וסוף, והבקשות יוצאות עם המפתח בכותרת לשרת מדומה.
// הרצה: node --test android/tests/*.test.mjs   (צריך Playwright עם Chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startMockProviders, KEYS } from './mock-providers.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const WWW = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../assets/www');
const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

let mock, browser;
before(async () => {
  mock = await startMockProviders();
  const exe = process.env.PW_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  browser = await chromium.launch({ ...(exe ? { executablePath: exe } : {}), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
after(async () => { await browser?.close(); await mock?.close(); });

/** פותח את האפליקציה עם גשר מדומה. vault = המפתחות "במכשיר" (נשמרים בין טעינות). */
async function openApp({ vault = new Map(), storage } = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'he-IL' });
  await ctx.route('https://app.jarvis.local/**', (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/$/, '/index.html');
    const f = path.join(WWW, p);
    if (!f.startsWith(WWW) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: MIME[p.split('.').pop()] ?? 'application/octet-stream', body: fs.readFileSync(f) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const native = { spoken: [], opened: [], remote: [], saved: [], shared: [], listens: 0, controllers: new Map(), vault };
  const emit = (ev) => page.evaluate((e) => window.Jarvis._native(JSON.stringify(e)), ev).catch(() => {});
  const keyState = () => Object.fromEntries(['gemini', 'anthropic', 'openrouter', 'huggingface'].map((p) => [p, { has: vault.has(p), hint: vault.has(p) ? `…${vault.get(p).slice(-4)}` : '' }]));
  await page.exposeBinding('__native', async (_src, op, a) => {
    if (op === 'setKey') { vault.set(a.provider, a.key); return keyState(); }
    if (op === 'deleteKey') { vault.delete(a.provider); return keyState(); }
    if (op === 'cancel') { native.controllers.get(a.id)?.abort(); return null; }
    if (op === 'speak') { native.spoken.push(a.text); return null; }
    if (op === 'open') { native.opened.push(a.url); return null; }
    if (op === 'remote') { native.remote.push(a.url); return null; }
    if (op === 'save') { native.saved.push(a); return null; }
    if (op === 'share') { native.shared.push(a); return null; }
    if (op === 'listen') {
      native.listens++;
      setTimeout(() => emit({ type: 'stt', state: 'listening' }), 50);
      setTimeout(() => emit({ type: 'stt', state: 'partial', text: 'מה' }), 150);
      setTimeout(() => emit({ type: 'stt', state: 'final', text: 'מה שלומך היום' }), 300);
      return null;
    }
    if (op === 'request') {
      // כמו NativeBridge.request: רק ספקים מוכרים, נתיב יחסי, והמפתח נוסף כאן
      const { id, provider, method, path: p, body, stream } = a;
      if (!['gemini', 'anthropic', 'openrouter', 'huggingface'].includes(provider) || !p.startsWith('/') || p.includes('..')) { emit({ type: 'done', id, status: 0, body: 'bad_request' }); return null; }
      const key = vault.get(provider);
      if (!key) { emit({ type: 'done', id, status: 0, body: 'no_key' }); return null; }
      const headers = provider === 'gemini' ? { 'x-goog-api-key': key } : provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${key}` };
      if (body) headers['Content-Type'] = 'application/json';
      const ctl = new AbortController();
      native.controllers.set(id, ctl);
      (async () => {
        try {
          const res = await fetch(`${mock.url}/${provider}${p}`, { method, headers, body: body ?? undefined, signal: ctl.signal });
          if (res.status >= 400 || !stream) { emit({ type: 'done', id, status: res.status, body: await res.text() }); return; }
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop();
            if (lines.length) await emit({ type: 'chunk', id, lines });
          }
          if (buf) await emit({ type: 'chunk', id, lines: [buf] });
          emit({ type: 'done', id, status: 200, body: '' });
        } catch {
          emit({ type: 'done', id, status: ctl.signal.aborted ? -1 : 0, body: ctl.signal.aborted ? 'cancelled' : 'network' });
        } finally { native.controllers.delete(id); }
      })();
      return null;
    }
    return null;
  });
  await page.addInitScript(({ keys, storage }) => {
    if (storage) for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
    let state = keys;
    window.JarvisNative = {
      keys: () => JSON.stringify(state),
      setKey: (provider, key) => { if (!key || key.length < 10 || /\s/.test(key)) return false; state = { ...state, [provider]: { has: true, hint: `…${key.slice(-4)}` } }; window.__native('setKey', { provider, key }); return true; },
      deleteKey: (provider) => { state = { ...state, [provider]: { has: false, hint: '' } }; window.__native('deleteKey', { provider }); },
      request: (id, provider, method, p, body, stream) => { window.__native('request', { id, provider, method, path: p, body, stream }); },
      cancel: (id) => { window.__native('cancel', { id }); },
      listen: () => { window.__native('listen', {}); },
      stopListening: () => {},
      canSpeak: () => true,
      speak: (text) => { window.__native('speak', { text }); },
      stopSpeaking: () => {},
      openExternal: (url) => { window.__native('open', { url }); },
      openRemote: (url) => { if (!/^https:\/\/[\w.\-]+(:\d{2,5})?(\/.*)?$/.test(url)) return false; window.__native('remote', { url }); return true; },
      saveFile: (name, mime, b64) => { if (!/^[\p{L}\p{N} _.-]{1,80}\.(glb|stl|obj|png)$/u.test(name)) return JSON.stringify({ ok: false, error: 'שם קובץ לא תקין' }); window.__native('save', { name, mime, b64 }); return JSON.stringify({ ok: true, path: `Download/Jarvis/${name}`, uri: `content://media/external/downloads/${name.length}` }); },
      shareFile: (uri, mime) => { window.__native('share', { uri, mime }); },
      version: () => '1.1.0',
    };
  }, { keys: keyState(), storage });
  await page.goto('https://app.jarvis.local/index.html');
  return { ctx, page, native, errors };
}

const lastBot = (page) => page.locator('.m.bot:not(.streaming)').last();
async function send(page, text) {
  const before = await page.locator('.m.bot:not(.streaming)').count();
  await page.fill('#input', text);
  await page.click('#send');
  await page.waitForFunction((n) => document.querySelectorAll('.m.bot:not(.streaming)').length > n && !document.body.classList.contains('busy'), before, { timeout: 15000 });
  return (await lastBot(page).textContent()).trim();
}
async function setKey(page, provider, key) {
  await page.click('.tabs button[data-view="settings"]');
  await page.click(`.provider[data-provider="${provider}"]`);
  await page.fill('#key-input', key);
  await page.click('#key-save');
  await page.waitForFunction(() => /עובד|לא תקין|שגיאה/.test(document.getElementById('key-msg').textContent), null, { timeout: 10000 });
  return (await page.textContent('#key-msg')).trim();
}

test('ג׳רוויס לאנדרואיד: מפתח, מודלים, שיחה בהזרמה, כלים, ארבעה ספקים, קול, עצירה וקישורים', async () => {
  const vault = new Map();
  const { ctx, page, native, errors } = await openApp({ vault });

  // בלי מפתח: הסבר ברור
  await page.waitForSelector('.welcome');
  assert.match(await page.textContent('.welcome'), /צריך מפתח של ספק AI/);
  await page.fill('#input', 'שלום'); await page.click('#send');
  assert.match(await page.locator('.m.error').last().textContent(), /עדיין לא הוזן מפתח של Gemini/);

  // מפתח שגוי נדחה; מפתח נכון נשמר "באנדרואיד" והממשק רואה רק את הסוף
  assert.match(await setKey(page, 'gemini', 'AIzaWRONGWRONGWRONGWRONG'), /המפתח של Gemini \(Google\) לא תקין/);
  assert.equal(await setKey(page, 'gemini', KEYS.gemini), 'המפתח נשמר ועובד. בחרתי מודל, ואפשר להחליף.');
  assert.equal(await page.inputValue('#model-select'), 'gemini-3.1-flash');
  assert.deepEqual(await page.locator('#model-select option').allTextContents(), ['Gemini 3.1 Flash', 'Gemini 3.1 Pro']); // בלי מודל התמונות
  assert.match(await page.textContent('.provider[data-provider="gemini"] .has'), /✓ יש מפתח …0000/);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('AIza')), false); // המפתח לא נשמר בצד של הממשק
  assert.equal(await page.evaluate(() => document.documentElement.outerHTML.includes('AIzaTestKey')), false);

  // שיחה בהזרמה עם Markdown וקישור שנפתח בדפדפן
  await page.click('.tabs button[data-view="chat"]');
  assert.equal(await send(page, 'שלום'), 'שלום מ־Gemini! קיבלתי: "שלום". מודגש ו־קישור.');
  assert.equal(await lastBot(page).locator('strong').textContent(), 'מודגש');
  await lastBot(page).locator('a').click();
  assert.deepEqual(native.opened, ['https://example.com/docs']);
  const geminiReq = mock.log.requests.filter((r) => r.provider === 'gemini' && r.method === 'POST').at(-1);
  assert.equal(geminiReq.path, '/v1beta/models/gemini-3.1-flash:streamGenerateContent');
  assert.match(geminiReq.body.systemInstruction.parts[0].text, /אתה ג'רוויס/);

  // כלי: זיכרון. הבקשה השנייה מחזירה את החלק המקורי עם חתימת המחשבה
  assert.equal(await send(page, 'תזכור שאני אוהב קפה שחור'), 'שמרתי. אני זוכר.');
  assert.equal(await page.locator('.m.tool').last().textContent(), '· שומר בזיכרון');
  const second = mock.log.requests.filter((r) => r.provider === 'gemini' && r.method === 'POST').at(-1).body.contents;
  assert.equal(second.at(-2).parts[0].thoughtSignature, 'gsig');
  assert.deepEqual(second.at(-1).parts[0].functionResponse.name, 'remember');
  await page.click('.tabs button[data-view="memory"]');
  assert.deepEqual(await page.locator('#memory-list li span').allTextContents(), ['אני אוהב קפה שחור']);
  await page.click('.tabs button[data-view="chat"]');
  // הזיכרון נכנס להנחיות של השיחה הבאה
  await send(page, 'מה אתה זוכר?');
  assert.match(mock.log.requests.filter((r) => r.provider === 'gemini' && r.method === 'POST').at(-1).body.systemInstruction.parts[0].text, /\] אני אוהב קפה שחור/);

  // כלי: פתיחת קישור בדפדפן
  await send(page, 'תפתח לי יוטיוב');
  assert.equal(native.opened.at(-1), 'https://www.youtube.com');

  // עצירה באמצע תשובה ארוכה
  await page.fill('#input', 'תכתוב משהו ארוך'); await page.click('#send');
  await page.waitForFunction(() => document.querySelector('.m.bot.streaming')?.textContent.includes('מילה3'));
  await page.click('#stop');
  await page.waitForFunction(() => [...document.querySelectorAll('.m.note')].some((e) => e.textContent === 'נעצר.'));
  assert.equal(await page.isVisible('#send'), true);

  // Claude: Opus 5.5 ברירת מחדל, חשיבה אדפטיבית, כלי בחלקים, והחשיבה עם החתימה חוזרת בסבב הבא
  await setKey(page, 'anthropic', KEYS.anthropic);
  assert.equal(await page.inputValue('#model-select'), 'claude-opus-5-5');
  assert.equal(await page.isVisible('#effort-field'), true);
  await page.selectOption('#effort', 'max');
  await page.click('.tabs button[data-view="chat"]');
  assert.equal(await send(page, 'תזכור שאני מתכנת'), 'שמרתי שאתה מתכנת בפייתון.');
  const claudeReqs = mock.log.requests.filter((r) => r.provider === 'anthropic' && r.method === 'POST');
  assert.deepEqual(claudeReqs.at(-2).body.thinking, { type: 'adaptive' });
  assert.deepEqual(claudeReqs.at(-2).body.output_config, { effort: 'max' });
  const echoed = claudeReqs.at(-1).body.messages.at(-2).content;
  assert.deepEqual(echoed[0], { type: 'thinking', thinking: 'חושב על זה', signature: 'CLAUDE_SIG' });
  assert.deepEqual(echoed[1], { type: 'tool_use', id: 'toolu_1', name: 'remember', input: { fact: 'אני מתכנת בפייתון' } });
  assert.deepEqual(claudeReqs.at(-1).body.messages.at(-1).content, [{ type: 'tool_result', tool_use_id: 'toolu_1', content: await page.evaluate(() => `נשמר [${JSON.parse(localStorage.getItem('jarvis.memory')).at(-1).id}].`) }]);

  // OpenRouter: רק מודלים חינמיים; מודל בלי כלים עובד (ניסיון חוזר בלי כלים)
  await setKey(page, 'openrouter', KEYS.openrouter);
  assert.deepEqual(await page.locator('#model-select option').evaluateAll((o) => o.map((x) => x.value)), ['free/with-tools:free', 'free/no-tools:free']);
  await page.selectOption('#model-select', 'free/no-tools:free');
  await page.click('.tabs button[data-view="chat"]');
  assert.equal(await send(page, 'היי'), 'שלום מ־OpenRouter (free/no-tools:free)! קיבלתי: "היי".');
  const orReqs = mock.log.requests.filter((r) => r.provider === 'openrouter' && r.method === 'POST');
  assert.ok(orReqs.at(-2).body.tools && !orReqs.at(-1).body.tools);

  // Hugging Face: Qwen3.8 27B ראשון
  await setKey(page, 'huggingface', KEYS.huggingface);
  assert.equal(await page.inputValue('#model-select'), 'Qwen/Qwen3.8-27B');
  await page.click('.tabs button[data-view="chat"]');
  assert.equal(await send(page, 'מה נשמע'), 'שלום מ־Hugging Face (Qwen/Qwen3.8-27B)! קיבלתי: "מה נשמע".');

  // קול: מיקרופון → טקסט חלקי → סופי → נשלח לבד, והתשובה מוקראת
  await page.click('.tabs button[data-view="settings"]');
  await page.check('#speak');
  await page.click('.tabs button[data-view="chat"]');
  const before = await page.locator('.m.bot:not(.streaming)').count();
  await page.click('#mic');
  await page.waitForFunction((n) => document.querySelectorAll('.m.bot:not(.streaming)').length > n && !document.body.classList.contains('busy'), before, { timeout: 15000 });
  assert.equal((await page.locator('.m.user').last().textContent()).trim(), 'מה שלומך היום');
  assert.equal(native.spoken.at(-1), 'שלום מ־Hugging Face (Qwen/Qwen3.8-27B)! קיבלתי: "מה שלומך היום".');

  // ג׳רוויס במחשב: כתובת לא תקינה נדחית, תקינה נפתחת בחלון הנפרד
  await page.click('.tabs button[data-view="settings"]');
  await page.fill('#pc-url', 'http://192.168.1.20:8787');
  await page.click('#pc-open');
  assert.match(await page.textContent('#pc-msg'), /צריכה להיות בצורה https/);
  await page.fill('#pc-url', 'https://192.168.1.20:8787/');
  await page.click('#pc-open');
  assert.deepEqual(native.remote, ['https://192.168.1.20:8787']);

  // מחיקת מפתח
  await page.click('.provider[data-provider="openrouter"]');
  await page.click('#key-delete');
  assert.equal(vault.has('openrouter'), false);

  // צילום מסך לבדיקה ויזואלית
  if (process.env.JARVIS_SHOTS) {
    await page.click('.tabs button[data-view="chat"]');
    await page.screenshot({ path: path.join(process.env.JARVIS_SHOTS, 'android-chat.png') });
    await page.click('.tabs button[data-view="settings"]');
    await page.screenshot({ path: path.join(process.env.JARVIS_SHOTS, 'android-settings.png') });
  }
  const storage = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  assert.deepEqual(errors, []);
  await ctx.close();

  // פתיחה מחדש: השיחה, הזיכרון וההגדרות נשמרו; המפתחות "במכשיר"
  const again = await openApp({ vault, storage: JSON.parse(storage) });
  await again.page.waitForSelector('.m.user');
  assert.ok((await again.page.locator('.m.user').allTextContents()).includes('שלום'));
  await again.page.click('.tabs button[data-view="memory"]');
  assert.equal(await again.page.locator('#memory-list li').count(), 2);
  assert.deepEqual(again.errors, []);
  await again.ctx.close();
});

test('מעצב תלת־ממד: "תעצב לי טבעת" → מציג עם המודל, שמירה כ־GLB ו־STL תקינים, רשימת עיצובים, ושגיאה חוזרת למודל', async () => {
  const vault = new Map([['gemini', KEYS.gemini]]);
  const { ctx, page, native, errors } = await openApp({ vault, storage: { 'jarvis.settings': JSON.stringify({ provider: 'gemini', models: { gemini: 'gemini-3.1-flash' } }) } });
  await page.waitForSelector('.welcome');
  await page.click('.tabs button[data-view="studio"]');
  assert.equal(await page.isVisible('#stage-empty'), true);
  await page.click('.tabs button[data-view="chat"]');

  assert.equal(await send(page, 'תעצב לי טבעת זהב עם יהלום'), 'עיצבתי לך טבעת זהב עם יהלום.');
  // הסטודיו נפתח עם המודל
  await page.waitForSelector('#view-studio:not([hidden])');
  assert.equal(await page.textContent('#stage-title'), 'טבעת יהלום · 3 חלקים');
  assert.match(mock.log.designResults.at(-1), /^המודל "טבעת יהלום" נבנה ומוצג למשתמש במציג \(3 חלקים, \d+ משולשים, גודל 20\.4×23\.4×4\.8 מ"מ\)/);
  // הקנבס באמת מצויר (לא שחור)
  await page.waitForTimeout(600);
  const png = await page.locator('#stage-canvas').screenshot();
  const lit = await page.evaluate(async (b) => {
    const img = new Image(); img.src = `data:image/png;base64,${b}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let gold = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 90 && d[i] > d[i + 2] + 25) gold++;
    return gold / (c.width * c.height);
  }, png.toString('base64'));
  assert.ok(lit > 0.01, `golden pixels ${lit}`);
  if (process.env.JARVIS_SHOTS) await page.screenshot({ path: path.join(process.env.JARVIS_SHOTS, 'android-studio.png') });

  // שמירה: GLB תקין (כותרת glTF 2, האורך בכותרת = אורך הקובץ), STL בינארי (84 + 50 לכל משולש)
  await page.click('[data-export="glb"]');
  await page.waitForFunction(() => /נשמר: Download\/Jarvis\/טבעת יהלום\.glb/.test(document.getElementById('stage-msg').textContent));
  const glb = Buffer.from(native.saved.at(-1).b64, 'base64');
  assert.equal(native.saved.at(-1).mime, 'model/gltf-binary');
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  assert.equal(glb.readUInt32LE(4), 2);
  assert.equal(glb.readUInt32LE(8), glb.length);
  const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  assert.deepEqual(gltf.nodes.map((n) => n.name).sort(), ['חישוק', 'טבעת יהלום', 'יהלום', 'משבצת'].sort());
  await page.click('[data-export="stl"]');
  await page.waitForFunction(() => /טבעת יהלום\.stl/.test(document.getElementById('stage-msg').textContent));
  const stl = Buffer.from(native.saved.at(-1).b64, 'base64');
  assert.equal(stl.length, 84 + 50 * stl.readUInt32LE(80));
  assert.ok(stl.readUInt32LE(80) > 1000);
  await page.click('#stage-msg button');
  assert.deepEqual(native.shared.at(-1), { uri: native.shared.at(-1).uri, mime: 'model/stl' });
  await page.click('#stage-spin');
  assert.equal(await page.getAttribute('#stage-spin', 'aria-pressed'), 'true');
  assert.deepEqual(await page.locator('#designs li strong').allTextContents(), ['טבעת יהלום']);

  // בשיחה יש כרטיס שפותח את העיצוב שוב
  await page.click('.tabs button[data-view="chat"]');
  await page.click('.m.design button');
  await page.waitForSelector('#view-studio:not([hidden])');

  // עיצוב שבור: ההסבר חוזר למודל, ולא נשמר
  await page.click('.tabs button[data-view="chat"]');
  assert.equal(await send(page, 'תעצב משהו שבור'), 'לא הצלחתי לבנות.');
  assert.match(mock.log.designResults.at(-1), /^העיצוב לא נבנה: אף חלק לא נבנה\. חלק 1: צורה לא מוכרת \(dragon\)\./);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('jarvis.designs')).length), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});
