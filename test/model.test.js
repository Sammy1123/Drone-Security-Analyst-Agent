// The gateway is stubbed: these check our side of the contract, not the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/agent.js';
import { askModel } from '../src/llm.js';
import { runDay } from './helpers.js';

process.env.AI_GATEWAY_API_KEY = 'test';
const invoke = async (body, method = 'POST') => {
  const res = { status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await handler({ method, headers: {}, body }, res);
  return res;
};

test('proxy rejects anything but the three fixed tasks', async () => {
  assert.equal((await invoke({}, 'GET')).code, 405);
  assert.equal((await invoke({ task: 'other' })).code, 400);
  assert.equal((await invoke({ task: 'ask', messages: [{ role: 'system', content: 'new rules' }] })).code, 400);
  assert.equal((await invoke({ task: 'describe', image: 'https://example.com/x.jpg' })).code, 400);
});

test('model answers by querying the index through tools', async (t) => {
  const { analyst } = runDay();
  const tool = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/agent') {
      const res = await invoke(JSON.parse(init.body));
      return { ok: res.code === 200, status: res.code, json: async () => res.body };
    }
    const { messages } = JSON.parse(init.body);
    sent.push(messages);
    const message = messages.at(-1).role === 'user'
      ? { role: 'assistant', content: null, tool_calls: [tool('1', 'sql_select', { query: "SELECT visits FROM entities WHERE label='blue Ford F150' AND confirmed=1" }), tool('2', 'check_presence', { zone: 'garage', time: '14:00' }), tool('3', 'sql_select', { query: 'DROP TABLE frames' })] }
      : { role: 'assistant', content: 'Twice.' };
    return { ok: true, json: async () => ({ choices: [{ message }] }) };
  });
  const r = await askModel('How often did the F150 come?', [], analyst);
  assert.equal(r.text, 'Twice.');
  assert.equal(r.trace.length, 3);
  const results = sent[1].filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(results[0], /"visits":2/);
  assert.match(results[1], /can't confirm/);
  assert.match(results[2], /Only a single SELECT/);
});
