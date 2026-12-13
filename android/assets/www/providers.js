// הספקים: איך בונים בקשה לכל אחד, ואיך קוראים את התשובה בהזרמה (SSE), כולל קריאות לכלים.
// הודעות בפורמט פנימי אחד: { role: 'user'|'assistant'|'tool', content, toolCalls:[{id,name,args}], toolCallId, name, raw }
// raw = התוכן המקורי של הספק (חשיבה, חתימות), שמוחזר כמו שהוא בסבב הבא של אותה תשובה.

export const PROVIDERS = {
  gemini: { label: 'Gemini (Google)', note: 'יש גרסה חינמית', keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza…' },
  anthropic: { label: 'Claude (Anthropic)', note: 'הכי חכם לבנייה ולמשימות ארוכות', keyUrl: 'https://platform.claude.com/settings/keys', keyHint: 'sk-ant-…' },
  openrouter: { label: 'OpenRouter', note: 'מודלים חינמיים (Llama, DeepSeek, Qwen…)', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…' },
  huggingface: { label: 'Hugging Face', note: 'Qwen3.8 27B ועוד מאות מודלים פתוחים', keyUrl: 'https://huggingface.co/settings/tokens', keyHint: 'hf_…' },
};

// Claude: דגמים עם חשיבה אדפטיבית ורמת מאמץ
const ADAPTIVE = /^claude-(opus-(4-[678]|5)|sonnet-(4-6|5)|fable-|mythos-|haiku-5)/;

// ------------------------------------------------------------------ רשימות מודלים (מה־API, לא שמות קבועים)
export function modelsRequest(provider) {
  return { method: 'GET', path: { gemini: '/v1beta/models?pageSize=1000', anthropic: '/v1/models?limit=100', openrouter: '/v1/models', huggingface: '/v1/models' }[provider] };
}

/** מחזיר [{ id, name, tools }] מסודרים, הראשון = ברירת מחדל טובה. */
export function parseModels(provider, body) {
  const d = typeof body === 'string' ? JSON.parse(body) : body;
  if (provider === 'gemini') {
    const list = (d.models ?? [])
      .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ''), name: m.displayName || m.name, tools: true }))
      .filter((m) => !/embedding|aqa|imagen|veo|tts|image|live|audio|robotics|computer-use|learnlm/i.test(m.id));
    const ver = (id) => Number((/gemini-(\d+(\.\d+)?)/.exec(id) ?? [])[1] ?? 0);
    const score = (m) => ver(m.id) * 10 + (/flash/.test(m.id) && !/lite/.test(m.id) ? 3 : /pro/.test(m.id) ? 2 : 0) - (/preview|exp/.test(m.id) ? 1 : 0);
    return list.sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  }
  if (provider === 'anthropic') {
    const list = (d.data ?? []).map((m) => ({ id: m.id, name: m.display_name || m.id, tools: true }));
    const rank = (id) => (id === 'claude-opus-5-5' ? 0 : /opus/.test(id) ? 1 : /sonnet/.test(id) ? 2 : 3);
    return list.sort((a, b) => rank(a.id) - rank(b.id) || b.id.localeCompare(a.id));
  }
  if (provider === 'openrouter') {
    const free = (d.data ?? []).filter((m) => m?.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0);
    const list = free.map((m) => ({ id: m.id, name: m.name || m.id, tools: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : false, context: m.context_length ?? 0 }));
    return list.sort((a, b) => Number(b.tools) - Number(a.tools) || b.context - a.context || a.id.localeCompare(b.id));
  }
  // huggingface
  const list = (d.data ?? []).filter((m) => typeof m?.id === 'string').map((m) => ({
    id: m.id, name: m.id,
    tools: Array.isArray(m.providers) ? m.providers.some((p) => p?.supports_tools === true) : null,
  }));
  const score = (m) => (/^qwen\/qwen3\.8-27b$/i.test(m.id) ? 10 : 0) + (m.tools ? 4 : 0) + (/instruct|chat|qwen3|deepseek|gpt-oss/i.test(m.id) ? 2 : 0);
  return list.sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
}

// ------------------------------------------------------------------ בניית בקשה
function geminiContents(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', parts: [{ text: String(m.content ?? '') }] });
    else if (m.role === 'assistant') out.push(m.raw?.gemini ?? { role: 'model', parts: [...(m.content ? [{ text: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ functionCall: { name: c.name, args: c.args ?? {} } }))] });
    else if (m.role === 'tool') {
      const part = { functionResponse: { name: m.name, response: { result: String(m.content ?? '') } } };
      const last = out.at(-1);
      if (last?.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

function claudeMessages(messages) {
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', m.content ? [{ type: 'text', text: String(m.content) }] : []);
    else if (m.role === 'assistant') {
      if (m.raw?.anthropic) { push('assistant', m.raw.anthropic); continue; }
      push('assistant', [...(m.content ? [{ type: 'text', text: m.content }] : []), ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} }))]);
    } else if (m.role === 'tool') push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: String(m.content ?? '') }]);
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '(המשך)' }] });
  return out;
}

function openaiMessages(system, messages) {
  const out = system ? [{ role: 'system', content: system }] : [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: String(m.content ?? '') });
    else if (m.role === 'assistant') out.push({ role: 'assistant', content: m.content ?? '', ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}) });
    else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: String(m.content ?? '') });
  }
  return out;
}

/** tools = [{ name, description, parameters }] (JSON Schema). מחזיר { path, body }. */
export function buildChat(provider, { model, system, messages, tools = [], effort = 'high' }) {
  if (provider === 'gemini') {
    return {
      path: `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      body: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: geminiContents(messages),
        ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }] } : {}),
      },
    };
  }
  if (provider === 'anthropic') {
    return {
      path: '/v1/messages',
      body: {
        model, max_tokens: 16000, stream: true,
        ...(system ? { system } : {}),
        messages: claudeMessages(messages),
        ...(ADAPTIVE.test(model) ? { thinking: { type: 'adaptive' }, output_config: { effort } } : {}),
        ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
      },
    };
  }
  return {
    path: '/v1/chat/completions',
    body: { model, stream: true, messages: openaiMessages(system, messages), ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: t })) } : {}) },
  };
}

// ------------------------------------------------------------------ קריאת ההזרמה
/**
 * createParser(provider) → { feed(line) → [{ type:'text', text }], finish() → { text, toolCalls, raw, stop } }.
 * זורק שגיאה (Error עם code) כשהספק מחזיר שגיאה בתוך ההזרמה.
 */
export function createParser(provider) {
  let event = '';
  let text = '';
  const calls = new Map(); // index → { id, name, argsText }
  let stop = '';
  const rawParts = []; // gemini
  const blocks = []; // anthropic
  const fail = (msg, code = 'stream') => Object.assign(new Error(msg), { code });

  function feedData(data) {
    if (provider === 'gemini') {
      if (data.error) throw fail(data.error.message ?? 'שגיאה מ־Gemini', String(data.error.code ?? 'stream'));
      const cand = data.candidates?.[0];
      if (cand?.finishReason) stop = cand.finishReason;
      const out = [];
      for (const p of cand?.content?.parts ?? []) {
        rawParts.push(p);
        if (p.functionCall) calls.set(calls.size, { id: `g${calls.size}`, name: p.functionCall.name, args: p.functionCall.args ?? {} });
        else if (typeof p.text === 'string' && !p.thought) { text += p.text; out.push({ type: 'text', text: p.text }); }
      }
      return out;
    }
    if (provider === 'anthropic') {
      const t = data.type ?? event;
      if (t === 'error') throw fail(data.error?.message ?? 'שגיאה מ־Claude', data.error?.type ?? 'stream');
      if (t === 'content_block_start') { blocks[data.index] = { ...data.content_block, ...(data.content_block.type === 'tool_use' ? { _json: '' } : {}) }; return []; }
      if (t === 'content_block_delta') {
        const b = blocks[data.index];
        const dd = data.delta ?? {};
        if (!b) return [];
        if (dd.type === 'text_delta') { b.text = (b.text ?? '') + dd.text; text += dd.text; return [{ type: 'text', text: dd.text }]; }
        if (dd.type === 'input_json_delta') b._json += dd.partial_json ?? '';
        if (dd.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + dd.thinking;
        if (dd.type === 'signature_delta') b.signature = dd.signature;
        return [];
      }
      if (t === 'message_delta' && data.delta?.stop_reason) stop = data.delta.stop_reason;
      return [];
    }
    // openai / openrouter / huggingface
    if (data.error) throw fail(data.error.message ?? 'שגיאה מהספק', String(data.error.code ?? 'stream'));
    const ch = data.choices?.[0];
    if (!ch) return [];
    if (ch.finish_reason) stop = ch.finish_reason;
    const out = [];
    const dl = ch.delta ?? {};
    if (typeof dl.content === 'string' && dl.content) { text += dl.content; out.push({ type: 'text', text: dl.content }); }
    for (const tc of dl.tool_calls ?? []) {
      const i = tc.index ?? 0;
      const cur = calls.get(i) ?? { id: '', name: '', argsText: '' };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (tc.function?.arguments) cur.argsText += tc.function.arguments;
      calls.set(i, cur);
    }
    return out;
  }

  return {
    feed(line) {
      if (line.startsWith('event:')) { event = line.slice(6).trim(); return []; }
      if (!line.startsWith('data:')) return [];
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return [];
      let data;
      try { data = JSON.parse(payload); } catch { return []; }
      return feedData(data);
    },
    finish() {
      const parse = (s) => { if (!s) return {}; try { return JSON.parse(s); } catch { return null; } };
      if (provider === 'anthropic') {
        const raw = blocks.filter(Boolean).map((b) => {
          if (b.type !== 'tool_use') return b;
          const { _json, ...rest } = b;
          return { ...rest, input: parse(_json) ?? {} };
        });
        const toolCalls = raw.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input }));
        return { text, toolCalls, raw: { anthropic: raw }, stop };
      }
      if (provider === 'gemini') {
        return { text, toolCalls: [...calls.values()].map((c) => ({ id: c.id, name: c.name, args: c.args })), raw: { gemini: { role: 'model', parts: rawParts } }, stop };
      }
      const toolCalls = [...calls.values()].map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, args: parse(c.argsText), bad: parse(c.argsText) === null }));
      return { text, toolCalls, raw: null, stop };
    },
  };
}

/** הודעת שגיאה בעברית מתשובת HTTP של ספק. */
export function httpError(provider, status, body) {
  let msg = '';
  try { const b = JSON.parse(body); msg = b?.error?.message ?? (typeof b?.error === 'string' ? b.error : '') ?? ''; } catch { msg = String(body ?? '').slice(0, 200); }
  const name = PROVIDERS[provider]?.label ?? provider;
  if (status === 0 && body === 'no_key') return { code: 'no_key', message: `עדיין לא הוזן מפתח של ${name}. מזינים אותו בהגדרות.` };
  if (status === -1) return { code: 'cancelled', message: 'נעצר.' };
  if (status === 0) return { code: 'offline', message: 'אין חיבור לאינטרנט, או שהשרת לא ענה.' };
  if (status === 401 || status === 403) return { code: 'bad_key', message: `המפתח של ${name} לא תקין או שאין לו הרשאה.${msg ? ` (${msg})` : ''}` };
  if (status === 402) return { code: 'quota', message: `נגמר הקרדיט בחשבון ${name}.` };
  if (status === 404) return { code: 'no_model', message: `המודל לא זמין ב־${name}. אפשר לבחור אחר בהגדרות.${msg ? ` (${msg})` : ''}` };
  if (status === 429) return { code: 'rate', message: `יותר מדי בקשות ל־${name} כרגע. אפשר לנסות שוב עוד מעט.` };
  if (status === 529 || status === 503) return { code: 'busy', message: `${name} עמוס כרגע. אפשר לנסות שוב עוד מעט.` };
  return { code: 'http', message: `${name} החזיר שגיאה ${status}${msg ? `: ${msg}` : ''}` };
}
