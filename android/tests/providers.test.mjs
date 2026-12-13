// בדיקות יחידה לספקים: בניית בקשות, קריאת ההזרמה (טקסט, קריאות לכלים, חשיבה וחתימות), רשימות מודלים ושגיאות.
// הרצה: node --test android/tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChat, createParser, httpError, modelsRequest, parseModels } from '../assets/www/providers.js';

const TOOLS = [{ name: 'remember', description: 'd', parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } }];
const feedAll = (p, lines) => lines.flatMap((l) => p.feed(l)).map((e) => e.text).join('');

test('Gemini: בקשה בהזרמה, כלים, תשובת כלי, וחלקים מקוריים חוזרים כמו שהם (חתימת מחשבה)', () => {
  const raw = { role: 'model', parts: [{ functionCall: { name: 'remember', args: { fact: 'x' } }, thoughtSignature: 'sig' }] };
  const { path, body } = buildChat('gemini', { model: 'gemini-9-flash', system: 'sys', tools: TOOLS, messages: [
    { role: 'user', content: 'תזכור x' }, { role: 'assistant', content: '', toolCalls: [{ id: 'g0', name: 'remember', args: { fact: 'x' } }], raw: { gemini: raw } },
    { role: 'tool', toolCallId: 'g0', name: 'remember', content: 'נשמר' }, { role: 'tool', toolCallId: 'g1', name: 'remember', content: 'עוד' },
  ] });
  assert.equal(path, '/v1beta/models/gemini-9-flash:streamGenerateContent?alt=sse');
  assert.deepEqual(body.systemInstruction, { parts: [{ text: 'sys' }] });
  assert.equal(body.contents[1], raw);
  assert.deepEqual(body.contents[2], { role: 'user', parts: [{ functionResponse: { name: 'remember', response: { result: 'נשמר' } } }, { functionResponse: { name: 'remember', response: { result: 'עוד' } } }] });
  assert.equal(body.tools[0].functionDeclarations[0].name, 'remember');

  const p = createParser('gemini');
  const text = feedAll(p, ['data: {"candidates":[{"content":{"parts":[{"text":"חושב…","thought":true},{"text":"של"}]}}]}', '', 'data: {"candidates":[{"content":{"parts":[{"text":"ום"},{"functionCall":{"name":"remember","args":{"fact":"y"}},"thoughtSignature":"s2"}]},"finishReason":"STOP"}]}']);
  assert.equal(text, 'שלום');
  const out = p.finish();
  assert.deepEqual(out.toolCalls, [{ id: 'g0', name: 'remember', args: { fact: 'y' } }]);
  assert.equal(out.raw.gemini.parts.length, 4); // כולל המחשבה והחתימה
  assert.equal(out.stop, 'STOP');
  assert.throws(() => createParser('gemini').feed('data: {"error":{"code":429,"message":"quota"}}'), /quota/);
});

test('Claude: חשיבה אדפטיבית, tool_use בחלקים, חשיבה עם חתימה חוזרת כמו שהיא, ושגיאה בתוך ההזרמה', () => {
  const { path, body } = buildChat('anthropic', { model: 'claude-opus-5-5', system: 'sys', tools: TOOLS, effort: 'max', messages: [{ role: 'assistant', content: 'שלום' }, { role: 'user', content: 'היי' }] });
  assert.equal(path, '/v1/messages');
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.deepEqual(body.output_config, { effort: 'max' });
  assert.equal(body.max_tokens, 16000);
  assert.equal(body.stream, true);
  assert.equal(body.messages[0].role, 'user'); // מתחילים תמיד במשתמש
  assert.equal(body.tools[0].input_schema.type, 'object');
  assert.equal(buildChat('anthropic', { model: 'claude-3-haiku-x', messages: [] }).body.thinking, undefined);

  const p = createParser('anthropic');
  const lines = [
    'event: message_start', 'data: {"type":"message_start","message":{}}',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"צריך לזכור"}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"SIG"}}',
    'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"שומר."}}',
    'data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"tu1","name":"remember","input":{}}}',
    'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"fact\\":"}}',
    'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"\\"קפה\\"}"}}',
    'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}',
  ];
  assert.equal(feedAll(p, lines), 'שומר.');
  const out = p.finish();
  assert.deepEqual(out.toolCalls, [{ id: 'tu1', name: 'remember', args: { fact: 'קפה' } }]);
  assert.deepEqual(out.raw.anthropic[0], { type: 'thinking', thinking: 'צריך לזכור', signature: 'SIG' });
  assert.deepEqual(out.raw.anthropic[2], { type: 'tool_use', id: 'tu1', name: 'remember', input: { fact: 'קפה' } });
  assert.equal(out.stop, 'tool_use');
  // הסבב הבא מחזיר את התוכן המקורי ואת תוצאת הכלי
  const next = buildChat('anthropic', { model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'שומר.', toolCalls: out.toolCalls, raw: out.raw }, { role: 'tool', toolCallId: 'tu1', content: 'נשמר' }] }).body.messages;
  assert.deepEqual(next[1].content, out.raw.anthropic);
  assert.deepEqual(next[2].content, [{ type: 'tool_result', tool_use_id: 'tu1', content: 'נשמר' }]);
  assert.throws(() => createParser('anthropic').feed('data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), /Overloaded/);
});

test('OpenAI (OpenRouter, Hugging Face): tool_calls בחלקים, [DONE], JSON שבור מסומן', () => {
  const { path, body } = buildChat('openrouter', { model: 'm:free', system: 'sys', tools: TOOLS, messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'remember', args: { fact: 'z' } }] }, { role: 'tool', toolCallId: 'c1', content: 'ok' }] });
  assert.equal(path, '/v1/chat/completions');
  assert.deepEqual(body.messages[0], { role: 'system', content: 'sys' });
  assert.equal(body.messages[2].tool_calls[0].function.arguments, '{"fact":"z"}');
  assert.deepEqual(body.messages[3], { role: 'tool', tool_call_id: 'c1', content: 'ok' });
  assert.equal(body.tools[0].type, 'function');

  const p = createParser('huggingface');
  const text = feedAll(p, [
    'data: {"choices":[{"delta":{"content":"היי "}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"x1","function":{"name":"remember","arguments":"{\\"fa"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ct\\":\\"w\\"}"}}]},"finish_reason":"tool_calls"}]}',
    'data: [DONE]',
  ]);
  assert.equal(text, 'היי ');
  assert.deepEqual(p.finish().toolCalls, [{ id: 'x1', name: 'remember', args: { fact: 'w' }, bad: false }]);
  const broken = createParser('openrouter');
  broken.feed('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"b","function":{"name":"remember","arguments":"{oops"}}]}}]}');
  assert.equal(broken.finish().toolCalls[0].bad, true);
});

test('רשימות מודלים: Gemini בלי מודלי תמונה/קול, Claude Opus 5.5 ראשון, OpenRouter רק חינמיים, Qwen3.8 27B ראשון', () => {
  assert.equal(modelsRequest('openrouter').path, '/v1/models');
  const g = parseModels('gemini', { models: [
    { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embedding-4', supportedGenerationMethods: ['embedContent'] },
  ] });
  assert.deepEqual(g.map((m) => m.id), ['gemini-3.1-flash', 'gemini-2.5-pro']);
  assert.equal(parseModels('anthropic', { data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-opus-5-5' }, { id: 'claude-haiku-5-5' }] })[0].id, 'claude-opus-5-5');
  const or = parseModels('openrouter', { data: [
    { id: 'paid/model', pricing: { prompt: '0.000001', completion: '0.000002' } },
    { id: 'a/free-no-tools:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: [] },
    { id: 'b/free-tools:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
  ] });
  assert.deepEqual(or.map((m) => m.id), ['b/free-tools:free', 'a/free-no-tools:free']);
  assert.equal(parseModels('huggingface', { data: [{ id: 'meta-llama/Llama-3.3-70B-Instruct', providers: [{ supports_tools: true }] }, { id: 'Qwen/Qwen3.8-27B' }] })[0].id, 'Qwen/Qwen3.8-27B');
});

test('שגיאות HTTP בעברית', () => {
  assert.equal(httpError('gemini', 0, 'no_key').code, 'no_key');
  assert.equal(httpError('anthropic', 401, '{"error":{"message":"invalid x-api-key"}}').message, 'המפתח של Claude (Anthropic) לא תקין או שאין לו הרשאה. (invalid x-api-key)');
  assert.equal(httpError('openrouter', 429, '').code, 'rate');
  assert.equal(httpError('huggingface', -1, 'cancelled').code, 'cancelled');
  assert.equal(httpError('gemini', 0, 'network: UnknownHostException').code, 'offline');
});
