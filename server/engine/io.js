// Ввод-вывод ядра: Redis, Telegram, LLM, время. В тестах подменяется через setIO (мок-стенд без сети).
import { r as redisR } from '../lib/redis.js';
import { complete as llmComplete } from '../lib/llm.js';

async function tgReal(token, method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json();
  if (!j.ok) { const e = new Error(`tg ${method}: ${j.description}`); e.migrateTo = j.parameters?.migrate_to_chat_id; throw e; }
  return j.result;
}

export const io = {
  r: redisR,
  tgRaw: tgReal,
  complete: llmComplete,
  sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  now: () => Date.now(),
  env: process.env,
};

export function setIO(patch) {
  Object.assign(io, patch);
}
