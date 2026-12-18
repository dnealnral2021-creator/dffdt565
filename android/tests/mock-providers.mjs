// שרת מדומה של ארבעת הספקים, בפורמטים האמיתיים שלהם (SSE): Gemini, Claude (Anthropic), OpenRouter ו־Hugging Face.
// בודק שהמפתח הגיע בכותרת הנכונה, ושומר את הבקשות לבדיקה.
import http from 'node:http';

export const KEYS = { gemini: 'AIzaTestKeyForJarvisAndroid000000000', anthropic: 'sk-ant-test-key-for-jarvis-android-000', openrouter: 'or-test-key-for-jarvis-android-0000', huggingface: 'hf_TestTokenForJarvisAndroid000000' };

export function startMockProviders() {
  const log = { requests: [] };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://x');
    const [, provider, ...rest] = url.pathname.split('/');
    const path = `/${rest.join('/')}`;
    const body = raw ? JSON.parse(raw) : null;
    log.requests.push({ provider, method: req.method, path, search: url.search, headers: req.headers, body });
    const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const auth = { gemini: req.headers['x-goog-api-key'], anthropic: req.headers['x-api-key'], openrouter: (req.headers.authorization ?? '').replace('Bearer ', ''), huggingface: (req.headers.authorization ?? '').replace('Bearer ', '') }[provider];
    if (auth !== KEYS[provider]) return json(401, { error: { message: 'invalid api key' } });
    if (provider === 'anthropic' && req.headers['anthropic-version'] !== '2023-06-01') return json(400, { error: { message: 'missing anthropic-version' } });

    const sse = async (events, delay = 15) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const e of events) {
        if (res.destroyed) return;
        res.write(e);
        await new Promise((r) => setTimeout(r, delay));
      }
      res.end();
    };
    const pieces = (t) => t.match(/.{1,6}/gsu);

    // ---------------- רשימות מודלים
    if (req.method === 'GET') {
      if (provider === 'gemini') return json(200, { models: [
        { name: 'models/gemini-3.1-flash', displayName: 'Gemini 3.1 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.1-pro', displayName: 'Gemini 3.1 Pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
      ] });
      if (provider === 'anthropic') return json(200, { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }, { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] });
      if (provider === 'openrouter') return json(200, { data: [
        { id: 'paid/model', pricing: { prompt: '0.1', completion: '0.2' } },
        { id: 'free/with-tools:free', name: 'Free With Tools', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'], context_length: 128000 },
        { id: 'free/no-tools:free', name: 'Free No Tools', pricing: { prompt: '0', completion: '0' }, supported_parameters: [], context_length: 32000 },
      ] });
      return json(200, { data: [{ id: 'meta-llama/Llama-3.3-70B-Instruct', providers: [{ supports_tools: true }] }, { id: 'Qwen/Qwen3.8-27B', providers: [{ supports_tools: true }] }] });
    }

    // ---------------- Gemini
    if (provider === 'gemini') {
      const last = body.contents.at(-1);
      const q = [...body.contents].reverse().find((c) => c.role === 'user' && c.parts.some((p) => p.text))?.parts.find((p) => p.text).text ?? '';
      const fr = last.parts.find((p) => p.functionResponse)?.functionResponse;
      if (fr?.name === 'design_3d') { log.designResults = [...(log.designResults ?? []), fr.response.result]; return sse([`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: /לא נבנה/.test(fr.response.result) ? 'לא הצלחתי לבנות.' : 'עיצבתי לך טבעת זהב עם יהלום.' }] }, finishReason: 'STOP' }] })}\n\n`]); }
      if (/תעצב/.test(q)) {
        const parts = /שבור/.test(q) ? [{ shape: 'dragon' }] : [
          { name: 'חישוק', shape: 'torus', radius: 9, tube: 1.2, color: '#d4af37', metalness: 0.95, roughness: 0.2 },
          { name: 'משבצת', shape: 'cylinder', radius_top: 2.2, radius_bottom: 1.4, height: 2, position: [0, 10.2, 0], color: '#d4af37', metalness: 0.95 },
          { name: 'יהלום', shape: 'cone', radius: 2.4, height: 3, position: [0, 1.5, 0], rotation: [180, 0, 0], color: '#e8f4ff', opacity: 0.7, parent: 'משבצת' },
        ];
        return sse([`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'design_3d', args: { title: 'טבעת יהלום', parts } } }] } }] })}\n\n`]);
      }
      if (last.parts.some((p) => p.functionResponse)) return sse([`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'שמרתי. ' }, { text: 'אני זוכר.' }] }, finishReason: 'STOP' }] })}\n\n`]);
      if (/תזכור/.test(q)) return sse([`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'remember', args: { fact: q.replace(/^.*?תזכור\s*(ש)?/, '') } }, thoughtSignature: 'gsig' }] } }] })}\n\n`]);
      if (/תפתח/.test(q)) return sse([`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'open_link', args: { url: 'https://www.youtube.com' } } }] } }] })}\n\n`]);
      if (/ארוך/.test(q)) return sse(Array.from({ length: 200 }, (_, i) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `מילה${i} ` }] } }] })}\n\n`), 60);
      const text = `שלום מ־Gemini! קיבלתי: "${q}". **מודגש** ו־[קישור](https://example.com/docs).`;
      return sse(pieces(text).map((p) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: p }] } }] })}\n\n`));
    }

    // ---------------- Claude
    if (provider === 'anthropic') {
      const lastMsg = body.messages.at(-1);
      const toolResult = Array.isArray(lastMsg.content) && lastMsg.content.some((b) => b.type === 'tool_result');
      const q = [...body.messages].reverse().flatMap((m) => (Array.isArray(m.content) ? [...m.content].reverse() : [])).find((b) => b.type === 'text')?.text ?? '';
      const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      const start = [ev('message_start', { message: { id: 'msg_1', role: 'assistant', content: [] } }),
        ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
        ev('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'חושב על זה' } }),
        ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'CLAUDE_SIG' } }),
        ev('content_block_stop', { index: 0 })];
      if (!toolResult && /תזכור/.test(q)) {
        return sse([...start,
          ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'remember', input: {} } }),
          ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"fact": "אני מתכנת' } }),
          ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: ' בפייתון"}' } }),
          ev('content_block_stop', { index: 1 }), ev('message_delta', { delta: { stop_reason: 'tool_use' } }), ev('message_stop', {})]);
      }
      const text = toolResult ? 'שמרתי שאתה מתכנת בפייתון.' : `שלום מ־Claude! קיבלתי: "${q}".`;
      return sse([...start, ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
        ...pieces(text).map((p) => ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: p } })),
        ev('content_block_stop', { index: 1 }), ev('message_delta', { delta: { stop_reason: 'end_turn' } }), ev('message_stop', {})]);
    }

    // ---------------- OpenRouter / Hugging Face (פורמט OpenAI)
    if (provider === 'openrouter' && body.model === 'free/no-tools:free' && body.tools) return json(404, { error: { message: 'No endpoints found that support tool use.' } });
    const q = [...body.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const name = provider === 'openrouter' ? 'OpenRouter' : 'Hugging Face';
    const text = `שלום מ־${name} (${body.model})! קיבלתי: "${q}".`;
    return sse([...pieces(text).map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`, 'data: [DONE]\n\n']);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, log, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) })));
}
