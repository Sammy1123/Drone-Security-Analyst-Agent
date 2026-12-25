// Language-model layer. The model never sees the whole day: it queries the local
// index through tools, so the prompt stays small however long the footage gets.
// The key stays on the server (api/agent.js); tools run here, next to the data.
import { parseTimes } from './qa.js';
import { zoneFromText } from './perceive.js';

const MAX_ROUNDS = 6;

async function call(body) {
  const res = await fetch('/api/agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Model service returned ${res.status}`);
  return res.json();
}

function runTool({ name, arguments: raw }, analyst) {
  try {
    const args = JSON.parse(raw || '{}');
    if (name === 'sql_select') return analyst.store.select(args.query);
    if (name === 'check_presence') {
      const zone = zoneFromText(analyst.agent.site, args.zone ?? '');
      const [t] = parseTimes(args.time ?? '');
      if (!zone || t == null) return { error: 'Give a known zone name and a time as HH:MM.' };
      return analyst.presence(zone, t, null, false).text;
    }
    return { error: 'Unknown tool.' };
  } catch (e) {
    return { error: e.message };
  }
}

export async function askModel(question, history, analyst) {
  const messages = [...history.slice(-6), { role: 'user', content: question }];
  const trace = [];
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const { message } = await call({ task: 'ask', messages });
    if (!message.tool_calls?.length) return { text: message.content, trace };
    messages.push(message);
    for (const tc of message.tool_calls) {
      const result = runTool(tc.function, analyst);
      trace.push({ tool: tc.function.name, input: tc.function.arguments });
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 6000) });
    }
  }
  throw new Error('The model did not finish in time.');
}

export const summariseWithModel = (facts) => call({ task: 'summary', facts }).then((r) => r.message.content);
export const describeImage = (image) => call({ task: 'describe', image }).then((r) => r.message.content);
