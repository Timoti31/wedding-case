// Панель ведущего: /api/admin?key=ADMIN_KEY. Движок v2: состояние активного дела (g:<дело>:*).
import { io } from '../engine/io.js';
import { activeCase, allCases } from '../engine/cases.js';
import * as E from '../engine/core.js';
import { PIECES } from '../cases/family/chars.js';

const r = (...a) => io.r(...a);

async function state(C) {
  const k = E.K(C);
  const [v, leaks, logRaw, chatsRaw, main, guests, outN, cfgRaw, trustRaw, names] = await Promise.all([
    E.view(C), r('LRANGE', k('leaks'), 0, -1), r('LRANGE', k('log'), 0, 120), r('HGETALL', k('chats')),
    r('GET', k('chat:main')), r('GET', k('chat:guests')), r('ZCARD', k('out')), r('HGETALL', 'g:cfg'), r('HGETALL', k('trust')), E.usernames(C),
  ]);
  const trust = {}, blocked = {}, botChats = {};
  for (const b of Object.keys(C.chars)) {
    trust[b] = { start: C.chars[b].startTrust, chats: {} };
    blocked[b] = !!(await r('GET', k(`block:${b}`)));
    botChats[b] = (await r('SMEMBERS', k(`cb:${b}`))) || [];
  }
  for (const [key, val] of Object.entries(E.toObj(trustRaw))) {
    const i = key.indexOf(':'); const b = key.slice(0, i), c = key.slice(i + 1);
    if (!trust[b]) continue;
    trust[b].chats[c] = { v: Number(val), blocked: !!(await r('GET', k(`block:${b}:${c}`))) };
  }
  const bots = {};
  for (const [role, u] of Object.entries(names)) if (u) bots[role] = u;
  const factList = Object.entries(C.facts).map(([id, f]) => ({ id, label: f.label, branch: f.branch, terminal: !!f.terminal, open: v.facts.has(id) }));
  const pieces = (C.finale?.checklist || (C.id === 'family' ? PIECES : [])).map(([id, label]) => ({ id, label, open: v.facts.has(id) }));
  const host = C.finale?.from || Object.keys(C.chars).find((x) => C.chars[x].relayToMain) || Object.keys(C.chars)[0];
  const roleNames = { panel: 'Ведущий' };
  for (const [x, ch] of Object.entries(C.chars)) roleNames[x] = (ch.short || ch.name || x).split(' ')[0];
  let unlocked = null;
  try { unlocked = C.finale?.decide ? C.finale.decide(v, true) : null; } catch { unlocked = null; }
  const readyLine = C.finale?.panelLine ? C.finale.panelLine(v) : null;
  return {
    caseId: C.id, caseTitle: C.title, factList, pieces, endings: Object.keys(C.finale?.endings || {}),
    cases: allCases().map((x) => ({ id: x.id, title: x.title })), host, roleNames, slots: C.slots || {}, unlocked, readyLine, endingLabels: C.finale?.labels || {},
    trust, blocked, given: [...v.given], flags: [...v.flags], main, guests, outbox: outN, bots, botChats,
    chats: Object.entries(E.toObj(chatsRaw)).map(([id, x]) => ({ id, ...JSON.parse(x) })), cfg: E.toObj(cfgRaw),
    final: { confessed: v.facts.has('confessed'), dimaOpen: v.facts.has('dima_found'), published: v.facts.has('published'), leak: v.facts.has('leak') },
    finale: { state: v.vars.finale || null, deadline: Number(v.vars.deadline || 0), ended: v.vars.ended || null },
    env: { llm_order: process.env.LLM_ORDER || '', groq_model: process.env.GROQ_MODEL || '' },
    leaks: (leaks || []).map((x) => JSON.parse(x)),
    log: (logRaw || []).map((x) => JSON.parse(x)),
  };
}

export default async function handler(req, res) {
  if (req.query.key !== process.env.ADMIN_KEY) return res.status(401).send('нужен ключ');
  const op = req.query.op;
  const C = await activeCase();
  const k = E.K(C);
  try {
    if (op === 'state') return res.json(await state(C));
    if (op === 'tick') return res.json({ sent: await E.tick(C) });
    if (req.method === 'POST') {
      const b = req.body || {};
      if (op === 'trust') await E.setTrust(C, b.bot, b.chat, Number(b.value));
      if (op === 'unblock') await r('DEL', b.chat ? k(`block:${b.bot}:${b.chat}`) : k(`block:${b.bot}`));
      if (op === 'unblockall') { const keys = (await r('KEYS', k('block:*'))) || []; for (const x of keys) await r('DEL', x); }
      if (op === 'start') await E.startGame(C, b.chat);
      if (op === 'forget') { await r('HDEL', k('chats'), b.chat); for (const x of Object.keys(C.chars)) await r('SREM', k(`cb:${x}`), b.chat); }
      if (op === 'delplayer') {
        const c = String(b.chat || '');
        if (c) {
          for (const x of Object.keys(C.chars)) {
            await r('SREM', k(`players:${x}`), c); await r('SREM', k(`cb:${x}`), c); await r('HDEL', k('trust'), `${x}:${c}`);
            await r('DEL', k(`block:${x}:${c}`)); await r('DEL', k(`h:${x}:${c}`)); await r('DEL', k(`burst:${x}:${c}`)); await r('DEL', k(`burstmeta:${x}:${c}`));
            await r('ZREM', k('burst_due'), `${x}:${c}`);
          }
          await r('HDEL', k('chats'), c); await r('DEL', k(`aproof_chat:${c}`)); await r('DEL', k(`aproof_tam:${c}`));
        }
      }
      if (op === 'guests') await r('SET', k('chat:guests'), b.chat);
      if (op === 'reset') await E.resetGame(C);
      if (op === 'case' && allCases().some((x) => x.id === b.id)) {
        await r('SET', 'g:active', b.id);
        // боты общие: ники по ролям нового дела и имена персонажей (как /api/setup&names=1, без вебхуков)
        const N = allCases().find((x) => x.id === b.id);
        await Promise.all(Object.entries(N.slots).map(async ([slot, role]) => {
          try {
            const me = await E.tg(N, role, 'getMe');
            await r('HSET', 'g:slotnames', slot, me.username); await r('HSET', 'g:bots', role, me.username);
            if (N.chars[role]?.name) await E.tg(N, role, 'setMyName', { name: N.chars[role].name });
          } catch (e) { await E.log(N, 'error', 'panel', `смена дела, ${slot} ${role}: ${e.message}`); }
        }));
        await E.log(N, 'stage', 'panel', `активное дело: ${N.title}, боты переименованы`);
      }
      if (op === 'cfg') { for (const x of ['llm_order', 'groq_model']) { if (b[x]) await r('HSET', 'g:cfg', x, String(b[x]).trim()); else await r('HDEL', 'g:cfg', x); } }
      if (op === 'fact') {
        if (b.on) await E.addFact(C, b.id, 'panel'); else { await r('SREM', k('facts'), b.id); await E.log(C, 'fact', 'panel', `закрыт вручную: ${b.id}`); }
        await E.settle(C);
      }
      if (op === 'ending') {
        await r('SET', k('finale_done'), 1); // ручная выдача отключает авто-резолвер
        await E.sendEnding(C, b.which, 'panel');
      }
      if (op === 'say') {
        await E.tg(C, b.bot, 'sendMessage', { chat_id: b.chat, text: b.text });
        await r('RPUSH', k(`h:${b.bot}:${b.chat}`), JSON.stringify({ role: 'assistant', content: b.text }));
        await E.log(C, 'say', b.bot, b.text, { chat: String(b.chat), who: 'Ведущий' });
      }
      return res.json({ ok: true });
    }
  } catch (e) {
    await E.log(C, 'error', 'panel', `${op}: ${e.message}`).catch(() => {});
    return res.status(500).json({ error: e.message });
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(PAGE);
}

const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Панель ведущего</title>
<style>
:root{--bg:#15120d;--pan:#201b14;--pan2:#19150f;--line:#352c20;--fg:#ece4d6;--mut:#9a8f7d;--blue:#d9a441;--grn:#5fae6a;--amb:#e0a94a;--red:#d7352f;--pur:#b07fb0;--cy:#e0564e}
*{box-sizing:border-box}
body{font:14px/1.45 ui-sans-serif,system-ui,Segoe UI,Roboto,sans-serif;margin:0;background:var(--bg);color:var(--fg)}
.top{position:sticky;top:0;z-index:10;background:#120f0a;border-bottom:1px solid var(--line);display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:9px 14px}
.top .ttl{font-weight:700;letter-spacing:.3px}
.dots{display:flex;gap:5px;align-items:center}
.dot{width:20px;height:20px;border-radius:6px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--mut);background:var(--pan2)}
.dot.on{background:var(--blue);color:#06101d;border-color:var(--blue);font-weight:700}
.kpi{font-size:12.5px;color:var(--mut)}.kpi b{color:var(--fg)}
.kpi.alert b{color:var(--amb)}
.spacer{flex:1}
.tbtn{background:var(--pan2);border:1px solid var(--line);color:var(--mut);border-radius:8px;padding:6px 11px;cursor:pointer;font:inherit;font-size:13px}
.tbtn.on{background:var(--blue);color:#06101d;border-color:var(--blue);font-weight:600}
.tabsw{display:flex;gap:6px}
main{padding:14px;display:flex;flex-direction:column;gap:14px}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.card{background:var(--pan);border:1px solid var(--line);border-radius:14px;padding:14px}
.card.wide{grid-column:1/-1}
h3{margin:0 0 10px;font-size:13px;letter-spacing:.4px;color:var(--cy);text-transform:uppercase}
h3 small{color:var(--mut);text-transform:none;letter-spacing:0;font-weight:400}
button{border:0;background:var(--blue);color:#06101d;border-radius:8px;padding:7px 11px;cursor:pointer;font:inherit;font-weight:600;margin:2px 2px 2px 0}
button.sec{background:var(--pan2);color:var(--fg);border:1px solid var(--line);font-weight:400}
button.red{background:var(--red);color:#1a0608}
button.mini{padding:5px 9px;font-size:13px;margin:0}
button:hover{filter:brightness(1.08)}
input,select,textarea{font:inherit;padding:7px;border:1px solid var(--line);border-radius:8px;width:100%;background:var(--pan2);color:var(--fg);margin:3px 0}
input[type=number]{width:56px}
label small,.mut{color:var(--mut)}
/* players */
.players{display:flex;gap:10px;flex-wrap:wrap}
.pc{flex:1 1 220px;min-width:200px;background:var(--pan2);border:1px solid var(--line);border-radius:11px;padding:11px}
.pc .nm{font-weight:700;display:flex;justify-content:space-between;align-items:center}
.pc .seen{font-size:11px;color:var(--mut)}
.pc .seen.stuck{color:var(--amb)}
.tchip{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;margin:3px 3px 0 0}
.tl0{color:var(--red)}.tl1{color:var(--amb)}.tl2{color:var(--grn)}
/* evidence */
.ev{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px}
.ev .bx{width:16px;height:16px;border-radius:5px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:11px;flex-shrink:0}
.ev.has .bx{background:var(--grn);color:#06101d;border-color:var(--grn)}
.ev.has{color:var(--fg)}.ev.no{color:var(--mut)}
.leak{font-size:12.5px;padding:5px 8px;border-left:2px solid var(--pur);background:#241a2a;border-radius:0 7px 7px 0;margin:5px 0;color:#dcd2f5}
.leak small{color:var(--mut)}
.ready{font-size:12.5px;line-height:1.8}
.ready b{color:var(--fg)}
.pill{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:600}
.pill.bad{background:#3a1416;color:var(--red)}.pill.good{background:#123a1b;color:var(--grn)}.pill.best{background:#2a1740;color:var(--pur)}
/* dialogs */
#threads{display:flex;gap:11px;overflow-x:auto;padding-bottom:6px}
.th{flex:0 0 272px;max-width:300px;border:1px solid var(--line);border-radius:11px;display:flex;flex-direction:column;max-height:58vh;background:var(--pan2)}
.th.new{border-color:var(--cy);box-shadow:0 0 0 1px var(--cy),0 0 16px rgba(54,214,255,.25)}
.thh{background:#17120b;padding:7px 9px;font-weight:600;font-size:12.5px;border-bottom:1px solid var(--line);border-radius:11px 11px 0 0;display:flex;justify-content:space-between;align-items:center}
.thh small{font-weight:400;color:var(--mut)}
.thh .nb{color:var(--cy)}
.thb{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:5px;flex:1}
.m{font-size:12.5px;padding:5px 8px;border-radius:9px;max-width:94%;white-space:pre-wrap;word-break:break-word;line-height:1.35}
.m small{opacity:.55;font-size:10.5px;margin-right:4px}
.mi{background:#2a2117;align-self:flex-start}
.mo{background:#342a1a;align-self:flex-end}
.ms{background:#3a3016;align-self:center;font-style:italic;color:#ffe4a3}
.rep{display:flex;gap:5px;padding:7px;border-top:1px solid var(--line)}
.rep input{margin:0}
/* telegram-style chat nav */
.nav{display:flex;flex-direction:column;gap:12px;max-height:62vh;overflow:auto}
.plg{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--pan2)}
.plh{display:flex;align-items:center;gap:8px;padding:8px 11px;background:#17120b;border-bottom:1px solid var(--line)}
.plh .pnm{font-weight:700}
.plh .pseen{margin-left:auto;font-size:11px;color:var(--mut)}
.ubadge{background:var(--cy);color:#06101d;font-size:11px;font-weight:700;border-radius:999px;padding:0 7px;line-height:17px;min-width:17px;text-align:center}
.crow{display:flex;align-items:center;gap:10px;padding:8px 11px;cursor:pointer;border-top:1px solid #2a2318}
.crow:hover{background:#231c13}
.crow.new{background:#2a2213}
.cav{width:30px;height:30px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-weight:700;color:#06101d;font-size:13px}
.cmid{display:flex;flex-direction:column;min-width:0;flex:1}
.cnm{font-weight:600;font-size:13px}
.cprev{font-size:11.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmeta{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--mut);flex-shrink:0}
.dotnew{width:9px;height:9px;border-radius:50%;background:var(--cy);box-shadow:0 0 7px var(--cy)}
.tmini{font-size:11px;font-weight:700;border:1px solid var(--line);border-radius:999px;padding:0 6px}
.chatview{display:flex;flex-direction:column}
.cvh{display:flex;align-items:center;gap:10px;padding-bottom:10px;border-bottom:1px solid var(--line);margin-bottom:10px}
.cvt{font-size:14px}.cvtr{margin-left:auto;display:flex;gap:7px;align-items:center}
.cvb{display:flex;flex-direction:column;gap:6px;max-height:54vh;overflow:auto;padding:4px}
.cvr{display:flex;gap:7px;margin-top:10px}
.cvr textarea{margin:0;resize:vertical}
.ndet{margin-top:10px;padding:9px 12px;background:var(--pan2);border:1px solid var(--line);border-radius:10px;font-size:12.5px}
svg g[data-node]{transition:opacity .12s}svg g[data-node]:hover{opacity:.78}
*::-webkit-scrollbar{width:10px;height:10px}*::-webkit-scrollbar-thumb{background:#3a3020;border-radius:6px}*::-webkit-scrollbar-track{background:transparent}
/* events */
.chips{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px}
.chip{background:var(--pan2);border:1px solid var(--line);color:var(--mut);border-radius:999px;padding:4px 11px;cursor:pointer;font-size:12.5px}
.chip.on{background:var(--blue);color:#06101d;border-color:var(--blue);font-weight:600}
#evlist{max-height:60vh;overflow:auto;font-size:12.5px}
.l{padding:4px 0;border-bottom:1px solid #2a2318;display:flex;gap:7px}
.l small{color:var(--mut);flex-shrink:0}
.l b{flex-shrink:0}
.k-in b{color:var(--mut)}.k-out b{color:var(--blue)}.k-say b{color:var(--amb)}
.k-stage{color:var(--grn);font-weight:600}.k-give{color:var(--amb)}.k-leak{color:var(--pur)}
.k-trust{color:var(--mut)}.k-flag{color:var(--cy)}.k-trap{color:var(--amb)}
.k-error,.k-warn,.k-blocked{color:var(--red)}
.tedit{display:flex;flex-direction:column;gap:9px}
.tp{background:var(--pan2);border:1px solid var(--line);border-radius:10px;padding:9px 12px}
.tpn{font-weight:700;margin-bottom:7px}
.trow{display:flex;flex-wrap:wrap;gap:7px}
.tcell{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);border-radius:999px;padding:2px 7px 2px 12px;font-size:12.5px}
.tcell input{width:46px;margin:0;text-align:center;padding:4px;border-radius:7px;background:var(--bg)}
.tcell.tl0{border-color:#52232a}.tcell.tl0 input{color:var(--red)}
.tcell.tl1{border-color:#52432a}.tcell.tl1 input{color:var(--amb)}
.tcell.tl2{border-color:#1f4a33}.tcell.tl2 input{color:var(--grn)}
hr{border:0;border-top:1px solid var(--line);margin:12px 0}
.tree{display:flex;flex-direction:column;gap:2px}
.tbr{border-left:2px solid var(--line);margin:8px 0 0 6px;padding:2px 0 2px 14px}
.tbr.done{border-color:var(--grn)}
.tbr.cur{border-color:var(--cy)}
.tbr.dark.on{border-color:var(--pur)}
.tbt{font-weight:600;font-size:13px;margin-bottom:3px}
.tbt.cur{color:var(--cy)}
.leaf{display:flex;align-items:center;gap:9px;margin:4px 0;font-size:12.5px}
.leaf.off{color:var(--mut)}
.d{width:11px;height:11px;border-radius:50%;border:1.5px solid var(--line);flex-shrink:0}
.d.on{background:var(--grn);border-color:var(--grn);box-shadow:0 0 7px rgba(53,196,107,.5)}
.tbr.dark .d.on{background:var(--pur);border-color:var(--pur);box-shadow:0 0 7px rgba(185,139,255,.5)}
.next{margin-top:12px;font-size:13px;color:var(--cy);font-weight:600}
</style></head><body>
<div class="top">
 <span class="ttl" id="ttl">Панель</span>
 <span class="dots" id="dots"></span>
 <span class="kpi">игроки: <b id="kp">0</b></span>
 <span class="kpi" id="kq"></span>
 <span class="kpi" id="knew"></span>
 <span class="kpi" id="kfin"></span>
 <span class="spacer"></span>
 <span class="kpi" id="kupd"></span>
 <button class="tbtn" data-act="pause" id="pausebtn">авто</button>
 <button class="tbtn" data-act="refresh">обновить</button>
 <span class="tabsw"><button class="tbtn on" data-act="tab" data-v="pult" id="tabp">Пульт</button><button class="tbtn" data-act="tab" data-v="story" id="tabs">Сюжеты</button></span>
</div>
<main id="main"></main>
<script>
const K=new URLSearchParams(location.search).get('key');
const api=op=>'/api/admin?key='+encodeURIComponent(K)+'&op='+op;
const NAMES={alina:'Алина',viktor:'Виктор',kostya:'Костя',gosha:'Гоша',lera:'Лера',nino:'Нино',ira:'Ира',tamara:'Тамара',natalya:'Наталья',zurab:'Зураб',dima:'Дима',gela:'Гела',detective:'Леван',eka:'Эка',panel:'Ведущий'};
const SLOTMAP={alina:'char_1',viktor:'char_2',kostya:'char_3',gosha:'char_4',lera:'char_5',nino:'char_6',ira:'char_7',tamara:'char_8',natalya:'char_9',zurab:'char_10',dima:'char_11',gela:'char_12',detective:'char_13',eka:'char_14'};
const PROOFS=[['dima_2310','голосовое 23:10'],['dima_0740','голосовое 07:40'],['ira_chat','скрин чата'],['ira_archive','архив удаленных'],['ira_table','таблица/реестр'],['gergeti','фото Гергети'],['viktor_voice','голос Виктора']];
const EFILT=[['all','все'],['talk','реплики'],['give','улики'],['trust','доверие'],['leak','утечки'],['trap','фишинг'],['stage','факты'],['err','ошибки']];
const EFMAP={talk:['in','out','say'],give:['give'],trust:['trust'],leak:['leak'],trap:['trap'],stage:['stage','flag','confess','fact','event'],err:['error','warn','blocked']};
const STORY=[
 {st:1,t:'Этап 1 · Где был Дима',nodes:[
   {l:'Голосовое Димы 23:10 (Костя)',on:(s,h)=>h('dima_2310')},
   {l:'Дима заходил в офис агентства',on:s=>s.stage>=2},
 ]},
 {st:2,t:'Этап 2 · Облако и счета',nodes:[
   {l:'Вскрыто облако Димы со счетами',on:s=>s.stage>=3},
 ]},
 {st:3,t:'Этап 3 · Кто за агентством',nodes:[
   {l:'Скрин рабочего чата (Ира)',on:(s,h)=>h('ira_chat')},
   {l:'Архив удаленных файлов (Ира)',on:(s,h)=>h('ira_archive')},
   {l:'Реестр: фирма на водителя Виктора',on:(s,h)=>h('ira_table')||s.stage>=4},
   {l:'Запись голоса Виктора',on:(s,h)=>h('viktor_voice')},
 ]},
 {st:4,t:'Этап 4 · Та ночь',nodes:[
   {l:'Тетя: ночной звонок Алины отцу',on:s=>s.stage>=5},
   {l:'Назван предатель: Алина сдала Диму',on:s=>s.stage>=5},
 ]},
 {st:5,t:'Этап 5 · Найти Диму',nodes:[
   {l:'Второе голосовое 07:40 (Костя)',on:(s,h)=>h('dima_0740')},
   {l:'Фото Гергети',on:(s,h)=>h('gergeti')},
   {l:'Место вычислено, Дима найден',on:s=>s.final.dimaOpen},
 ]},
];
// Дерево кооп-сюжета: ветки ДЕНЬГИ / НОЧЬ / ГЕЛА / РОЗЫСК / ДЕТЕКТИВ, сходятся в ФИНАЛ (Эка)
const TLANES=[[70,'ДЕНЬГИ'],[195,'НОЧЬ'],[275,'ГЕЛА'],[400,'РОЗЫСК'],[535,'ДЕТЕКТИВ']];
const TNODES=[
 {id:'start',label:'Старт',x:50,y:300,on:()=>true},
 {id:'alina',label:'Алина',x:150,y:300,on:(s,h,fl,e)=>!!s.main||e('alina')},
 // Деньги
 {id:'nino',label:'Нино',x:300,y:70,on:(s,h,fl,e)=>e('nino')},
 {id:'bill',label:'Счёт 180к',x:450,y:70,on:s=>s.stage>=3},
 {id:'phish',label:'Взлом почты Нино',x:450,y:130,on:s=>s.phished},
 {id:'forum',label:'Форум / ник Иры',x:610,y:100,on:(s,h,fl,e)=>h('gosha_forum')||e('ira')},
 {id:'ira',label:'Ира',x:750,y:80,on:(s,h,fl,e)=>e('ira')},
 {id:'irachat',label:'Скрин чата',x:895,y:50,on:(s,h)=>h('ira_chat')},
 {id:'iratable',label:'Реестр: Виктор',x:895,y:120,on:(s,h)=>h('ira_table')},
 // Ночь
 {id:'tamara',label:'Тамара',x:300,y:195,on:(s,h,fl,e)=>e('tamara')},
 {id:'tamvoice',label:'Ночной звонок',x:450,y:195,on:(s,h)=>h('tamara_voice')},
 {id:'cctv',label:'Камеры 20:30',x:610,y:195,on:(s,h)=>h('gosha_cctv')},
 // Гела
 {id:'gela',label:'Гела',x:450,y:275,on:(s,h,fl,e)=>e('gela')},
 {id:'gelaok',label:'Гела раскрыт',x:640,y:275,on:(s,h,fl)=>fl(/Гела призна/i)},
 // Розыск
 {id:'kostya',label:'Костя',x:300,y:400,on:(s,h,fl,e)=>e('kostya')},
 {id:'v2310',label:'Голос 23:10',x:450,y:360,on:(s,h)=>h('dima_2310')},
 {id:'gosha',label:'Гоша',x:450,y:435,on:(s,h,fl,e)=>e('gosha')},
 {id:'cloud',label:'Облако/пароль',x:610,y:435,on:(s,h)=>h('gosha_terminal')||h('gosha_skybox')},
 {id:'gergeti',label:'Фото Гергети',x:610,y:360,on:(s,h)=>h('gergeti')},
 {id:'geoloc',label:'Гео (MtStay)',x:750,y:400,on:(s,h)=>h('gosha_mtstay')},
 {id:'zurab',label:'Зураб',x:880,y:400,on:(s,h,fl,e)=>e('zurab')},
 {id:'v0740',label:'Голос 07:40',x:750,y:465,on:(s,h)=>h('dima_0740')},
 {id:'dima',label:'Дима найден',x:1020,y:400,on:s=>s.final.dimaOpen},
 // Детектив
 {id:'lera',label:'Лера',x:300,y:535,on:(s,h,fl,e)=>e('lera')},
 {id:'detective',label:'Детектив Леван',x:470,y:535,on:(s,h,fl,e)=>e('detective')},
 {id:'detexp',label:'Детектив = Виктор',x:660,y:535,on:(s,h,fl,e)=>e('detective')&&h('ira_table')},
 // Финал
 {id:'viktor',label:'Виктор / утечки',x:1020,y:130,on:s=>((s.leaks&&s.leaks.length)||s.stage>=4)},
 {id:'confess',label:'Признание Алины',x:1020,y:235,on:s=>s.final.confessed},
 {id:'eka',label:'Эка',x:850,y:535,on:(s,h,fl,e)=>e('eka')},
 {id:'ekapub',label:'Эка опубликовала',x:1030,y:535,on:(s,h,fl)=>fl(/Эка опубликова/i)},
 {id:'final',label:'ФИНАЛ',x:1170,y:330,on:s=>s.final.dimaOpen||s.final.confessed||s.final.proofs>=3},
];
const TEDGES=[['start','alina'],
 ['alina','nino'],['nino','bill'],['nino','phish'],['phish','forum'],['forum','ira'],['ira','irachat'],['ira','iratable'],['cloud','bill'],
 ['alina','tamara'],['tamara','tamvoice'],['tamvoice','cctv'],['tamara','gela'],
 ['cctv','gelaok'],['gela','gelaok'],
 ['alina','kostya'],['kostya','v2310'],['kostya','gosha'],['gosha','cloud'],['kostya','gergeti'],['gergeti','geoloc'],['gosha','geoloc'],['geoloc','zurab'],['zurab','dima'],['kostya','v0740'],['v0740','dima'],
 ['alina','lera'],['lera','detective'],['detective','detexp'],['iratable','detexp'],
 ['iratable','viktor'],['viktor','confess'],['tamvoice','confess'],
 ['lera','eka'],['eka','ekapub'],['confess','ekapub'],['dima','ekapub'],['gelaok','ekapub'],['iratable','ekapub'],
 ['ekapub','final'],['dima','final'],['confess','final']];
let S=null,TAB='pult',EF='all',paused=false,prevIn={},cfgInit=false,CUR_SC='chameleon';
let OPEN=null,DRAFT={},PQ='',NODEMAP={},SELNODE=null,JUSTOPENED=false;
function esc(s){return String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function el(id){return document.getElementById(id)}
function hm(t){return new Date(t).toLocaleTimeString().slice(0,5)}
function H2(){return (S&&S.host)||'alina'}
function nm(b){return (S&&S.roleNames&&S.roleNames[b])||NAMES[b]||b}
function cname(id){const c=(S.chats||[]).find(x=>String(x.id)===String(id));return c?(c.title||'').replace('личка: ',''):id}
function tlev(v){return v>=7?'tl2':(v>=4?'tl1':'tl0')}
function ago(t){if(!t)return'';const m=Math.round((Date.now()-t)/60000);return m<1?'только что':(m+' мин назад')}

async function pull(){const res=await fetch(api('state'));S=await res.json()}
async function post(op,b){const res=await fetch(api(op),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});const j=await res.json();if(j.error)alert(j.error);await pull();render()}

function persons(){
 const map={};
 (S.chats||[]).forEach(c=>{if(c.type==='private'||+c.id>0){map[c.id]={id:c.id,name:(c.title||'').replace('личка: ','')||c.id,bots:{},last:0}}});
 for(const b in S.trust){for(const cid in S.trust[b].chats){if(+cid>0){(map[cid]=map[cid]||{id:cid,name:cid,bots:{},last:0}).bots[b]=S.trust[b].chats[cid]}}}
 (S.log||[]).forEach(l=>{if(l.chat&&+l.chat>0&&map[l.chat]){map[l.chat].last=Math.max(map[l.chat].last,l.t);if(l.who&&l.kind==='in'&&(map[l.chat].name===l.chat))map[l.chat].name=l.who}});
 return Object.values(map).sort((a,b)=>b.last-a.last);
}

function renderTop(){try{const t=document.getElementById('ttl');if(t&&S&&S.caseTitle)t.textContent=S.caseTitle}catch(e){}

 el('dots').innerHTML='<span class="dot on" title="открыто фактов">'+(S.factList||[]).filter(f=>f.open).length+'/'+(S.factList||[]).length+'</span>';
 el('kp').textContent=persons().length;
 el('kq').innerHTML=S.outbox?('очередь: <b>'+S.outbox+'</b>'):'';
 el('kupd').textContent='обновлено '+new Date().toLocaleTimeString();
 el('pausebtn').textContent=paused?'▶ возобновить':'⏸ пауза';el('pausebtn').title='Авто-обновление панели каждые 15 сек. Пауза останавливает, чтобы читать не дергаясь.';el('pausebtn').classList.toggle('on',paused);
 el('tabp').classList.toggle('on',TAB==='pult');el('tabs').classList.toggle('on',TAB==='story');
 const f=S.finale||{};
 if(f.ended)el('kfin').innerHTML='<b style="color:var(--grn)">концовка: '+esc(f.ended)+'</b>';
 else if(f.state==='armed'){const left=Math.max(0,f.deadline-Date.now()),m=Math.floor(left/60000),s=Math.floor((left%60000)/1000);el('kfin').innerHTML='<b style="color:var(--red)">ФИНАЛ '+m+':'+String(s).padStart(2,'0')+'</b>';}
 else el('kfin').textContent='';
}

function render(){renderTop();if(TAB==='pult')renderPult();else renderStory()}

// ---------- общие помощники ----------
function avcol(b){const c={alina:'#d1a23e',viktor:'#c1483f',kostya:'#cf7b3a',gosha:'#5fa08a',lera:'#8a6fae',nino:'#5fae6a',ira:'#c96a3a',tamara:'#5f9e9e',natalya:'#c14b7a',zurab:'#9a8f5a',dima:'#5f87b0',gela:'#b08a3a',detective:'#9a8f7d',eka:'#c77fa0'};return c[b]||'#6b5e48'}
function liveLane(y){return y<170?'#d1a23e':y<250?'#8a6fae':y<330?'#c1483f':y<470?'#5fa08a':'#cf7b3a'}

// единый рендер дерева (плашки, подсветка, раскрытие по клику)
function drawTree(cfg){
 const coord=cfg.coord||'center';
 const WD=l=>Math.max(96,String(l).length*6.7+22);
 const N={};
 cfg.nodes.forEach(n=>{const w=WD(n.label);const cx=coord==='center'?n.x:n.x+w/2;const cy=coord==='center'?n.y:n.y+15;N[n.id]={id:n.id,label:n.label,d:n.d||'',lane:n.lane,w,cx,cy};NODEMAP[n.id]={label:n.label,d:n.d||''}});
 // авто-размер холста, чтобы ничего не обрезалось и долистывалось до конца
 let maxX=600,maxY=340;
 Object.values(N).forEach(o=>{if(o.cx+o.w/2>maxX)maxX=o.cx+o.w/2;if(o.cy+15>maxY)maxY=o.cy+15;});
 (cfg.bands||[]).forEach(B=>{if(cfg.bandStyle==='rect'&&(B.y+(B.h||0))>maxY)maxY=B.y+(B.h||0);});
 const CW=Math.ceil(maxX+36),CH=Math.ceil(maxY+24);
 let bands='';
 (cfg.bands||[]).forEach(B=>{
  if(cfg.bandStyle==='rect'){const c=B.color||'#888';bands+='<rect x="0" y="'+B.y+'" width="'+CW+'" height="'+B.h+'" fill="'+c+'" opacity="0.07" rx="10"/><text x="12" y="'+(B.y+17)+'" font-size="11" fill="'+c+'" font-weight="700" letter-spacing="1" opacity="0.9">'+esc(B.label)+'</text>';}
  else{bands+='<text x="6" y="'+(B.y-14)+'" font-size="11" fill="#8a7f6d" letter-spacing="1.5">'+esc(B.label)+'</text><line x1="0" y1="'+(B.y-4)+'" x2="'+CW+'" y2="'+(B.y-4)+'" stroke="#2a2318" stroke-width="1" stroke-dasharray="3 7"/>';}
 });
 const lit=cfg.lit;
 const edge=(a,b,dash)=>{const A=N[a],Bn=N[b];if(!A||!Bn)return'';const x1=A.cx+A.w/2,y1=A.cy,x2=Bn.cx-Bn.w/2,y2=Bn.cy,mx=(x1+x2)/2;const on=lit&&lit(a)&&lit(b);return '<path d="M '+x1+' '+y1+' C '+mx+' '+y1+' '+mx+' '+y2+' '+x2+' '+y2+'" fill="none" stroke="'+(on?'#35c46b':(dash?'#5a4c38':'#473c2c'))+'" stroke-width="'+(on?2.4:(dash?1.3:1.6))+'"'+(dash?' stroke-dasharray="4 6"':'')+'/>';};
 const edges=(cfg.edges||[]).map(e=>edge(e[0],e[1],false)).join('')+(cfg.cross||[]).map(e=>edge(e[0],e[1],true)).join('');
 const nodes=cfg.nodes.map(n=>{const o=N[n.id],on=lit?lit(n.id):null,c=cfg.accent?cfg.accent(n):'#6b5e48';
  const brd=lit?(on?'#5fae6a':'#473c2c'):c;const txt=lit?(on?'#f3ead9':'#9a8f7d'):'#ece4d6';const sel=SELNODE===n.id;
  return '<g data-node="'+esc(n.id)+'" style="cursor:pointer">'+
   '<rect x="'+(o.cx-o.w/2)+'" y="'+(o.cy-15)+'" width="'+o.w+'" height="30" rx="8" fill="'+(on?'#1f2a1c':'#241e16')+'" stroke="'+(sel?'#e0a94a':brd)+'" stroke-width="'+(sel?2.8:(on?2.4:1.7))+'"'+(on?' filter="url(#glw)"':'')+'/>'+
   '<rect x="'+(o.cx-o.w/2)+'" y="'+(o.cy-15)+'" width="5" height="30" rx="2" fill="'+c+'"/>'+
   '<text x="'+(o.cx-o.w/2+14)+'" y="'+(o.cy+4)+'" font-size="12.5" fill="'+txt+'" font-family="sans-serif">'+esc(n.label)+'</text></g>';}).join('');
 const sn=SELNODE&&NODEMAP[SELNODE];
 const det=sn?('<b>'+esc(NODEMAP[SELNODE].label)+'</b>'+(NODEMAP[SELNODE].d?' - '+esc(NODEMAP[SELNODE].d):'')):'<span class="mut">нажми на узел, чтобы раскрыть детали</span>';
 return '<div class="card wide"><h3>'+esc(cfg.title)+(cfg.sub?' <small>'+esc(cfg.sub)+'</small>':'')+'</h3>'+
  '<div style="overflow:auto;max-height:66vh;border:1px solid var(--line);border-radius:10px;background:var(--pan2);padding:6px"><svg viewBox="0 0 '+CW+' '+CH+'" style="width:'+CW+'px;max-width:none;height:auto;display:block">'+
  '<defs><filter id="glw" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>'+
  bands+edges+nodes+'</svg></div><div id="ndet" class="ndet">'+det+'</div></div>';
}
function liveTreeCfg(){
 const BR=['ДЕНЬГИ','НОЧЬ','ГЕЛА','РОЗЫСК','ДЕТЕКТИВ','ФИНАЛ'];const fl=S.factList||[];
 const lanes=BR.filter(b=>fl.some(f=>f.branch===b));const nodes=[],edges=[],lit={};
 lanes.forEach((b,li)=>{const y=60+li*80;let prev=null;fl.filter(f=>f.branch===b).forEach((f,i)=>{nodes.push({id:f.id,label:(f.terminal?'★ ':'')+f.label,d:f.id,x:150+i*250,y:y});lit[f.id]=f.open;if(prev)edges.push([prev,f.id]);prev=f.id;});});
 const done=fl.filter(f=>f.open).length;
 return {title:'Граф фактов · '+(S.caseTitle||''),sub:'зеленое - открыто ('+done+'/'+fl.length+') · ★ терминальные · клик раскрывает',
  coord:'center',nodes:nodes,edges:edges,cross:[],bands:lanes.map((b,li)=>({y:60+li*80-14,label:b})),bandStyle:'line',lit:id=>lit[id],accent:n=>liveLane(n.y)};
}
function designTreeCfg(sc){
 return {title:sc.title,sub:(sc.sub||'')+' · клик по узлу раскрывает детали',coord:'topleft',vb:'1260 600',w:1260,minw:1100,
  nodes:sc.nodes,edges:sc.edges,cross:sc.cross,bands:(sc.lanes||[]).map(L=>({y:L.y,h:L.h,label:L.t,color:LANECOL[L.lane]||'#888'})),
  bandStyle:'rect',lit:null,accent:n=>LANECOL[n.lane]||'#3a4559'};
}
// ---------- чаты (телеграм-навигатор) ----------
function buildThreads(){
 const threads={};
 for(const l of (S.log||[])){if((l.kind==='in'||l.kind==='out'||l.kind==='say')&&l.chat){const key=l.bot+'|'+l.chat;const t=threads[key]||(threads[key]={bot:l.bot,chat:l.chat,who:'',last:0,lastIn:0,items:[]});t.items.push(l);if(l.t>t.last)t.last=l.t;if(l.kind==='in'){if(l.t>t.lastIn)t.lastIn=l.t;if(l.who)t.who=l.who;}}}
 Object.values(threads).forEach(t=>{const key=t.bot+'|'+t.chat;t.isNew=prevIn[key]!=null&&t.lastIn>prevIn[key];prevIn[key]=t.lastIn;});
 return threads;
}
function renderChatNav(threads){
 const byP={};Object.values(threads).forEach(t=>{(byP[t.chat]=byP[t.chat]||[]).push(t);});
 const P=persons().filter(p=>Object.keys(p.bots).length||byP[p.id]);
 const rows=P.map(p=>{
  const bs={};(byP[p.id]||[]).forEach(t=>bs[t.bot]=t);Object.keys(p.bots).forEach(b=>{if(!bs[b])bs[b]={bot:b,chat:p.id,last:0,lastIn:0,items:[],isNew:false};});
  const chars=Object.values(bs).sort((a,b)=>b.last-a.last);
  const unread=chars.filter(c=>c.isNew).length;
  const chrows=chars.map(c=>{const o=p.bots[c.bot]||{};const last=c.items.length?c.items[c.items.length-1]:null;const prev=last?((last.kind==='in'?'':'вы: ')+last.text):'';
   const meta=c.isNew?'<span class="dotnew"></span>':(o.v!=null?'<span class="tmini '+tlev(o.v)+'">'+o.v+'</span>':'');
   return '<div class="crow'+(c.isNew?' new':'')+'" data-act="openchat" data-bot="'+c.bot+'" data-chat="'+p.id+'"><span class="cav" style="background:'+avcol(c.bot)+'">'+esc(nm(c.bot).slice(0,1))+'</span><span class="cmid"><span class="cnm">'+esc(nm(c.bot))+(o.blocked?' 🚫':'')+'</span><span class="cprev">'+esc(prev.slice(0,52))+'</span></span><span class="cmeta">'+(c.last?hm(c.last):'')+meta+'</span></div>';}).join('');
  return '<div class="plg" data-player="'+esc(String(p.name).toLowerCase())+'"><div class="plh"><span class="pnm">'+esc(p.name)+'</span>'+(unread?'<span class="ubadge">'+unread+'</span>':'')+'<span class="pseen">'+(p.last?ago(p.last):'')+'</span></div>'+chrows+'</div>';
 }).join('')||'<span class="mut">игроки появятся, когда напишут ботам</span>';
 return '<div class="card wide"><h3>Чаты <small>игрок -> персонаж · жми на персонажа, чтобы открыть диалог</small></h3><input id="psearch" data-act="psearch" placeholder="поиск игрока"><div class="nav" style="margin-top:8px">'+rows+'</div></div>';
}
function renderChatView(threads){
 const key=OPEN.bot+'|'+OPEN.chat;const t=threads[key]||{bot:OPEN.bot,chat:OPEN.chat,items:[]};
 const who=t.who||cname(OPEN.chat);
 const body=(t.items||[]).slice().sort((a,b)=>a.t-b.t).map(l=>{const tm='<small>'+hm(l.t)+'</small>';if(l.kind==='in')return '<div class="m mi">'+tm+esc(l.text)+'</div>';if(l.kind==='say')return '<div class="m ms">'+tm+'ведущий: '+esc(l.text)+'</div>';return '<div class="m mo">'+tm+esc(l.text)+'</div>';}).join('')||'<span class="mut" style="margin:auto">нет сохраненных сообщений (в истории только последние реплики)</span>';
 const o=((persons().find(p=>String(p.id)===String(OPEN.chat))||{}).bots||{})[OPEN.bot]||{};
 const blk=o.blocked?'<button class="sec mini" data-act="unblock" data-bot="'+OPEN.bot+'" data-chat="'+OPEN.chat+'">разблокировать</button>':'';
 const tr=o.v!=null?'<span class="tmini '+tlev(o.v)+'">доверие '+o.v+'</span>':'';
 return '<div class="card wide chatview"><div class="cvh"><button class="sec mini" data-act="closechat">← Назад</button><span class="cvt"><b>'+esc(nm(OPEN.bot))+'</b> <span class="mut">← '+esc(who)+'</span></span><span class="cvtr">'+tr+blk+'</span></div>'+
  '<div class="cvb" id="cvb">'+body+'</div>'+
  '<div class="cvr"><textarea id="cdraft" data-act="draftin" rows="2" placeholder="написать игроку как '+esc(nm(OPEN.bot))+'"></textarea><button data-act="sayrep" data-bot="'+OPEN.bot+'" data-chat="'+OPEN.chat+'">Отправить</button></div></div>';
}
function applyPQ(){document.querySelectorAll('.plg').forEach(g=>{g.style.display=(!PQ||g.dataset.player.indexOf(PQ)>=0)?'':'none';});}

function renderBots(){
 const SL=S.slots||{};const roles=Object.keys(S.roleNames||NAMES).filter(r=>r!=='panel');const rows=roles.map(r=>{const u=S.bots&&S.bots[r],slot=Object.keys(SL).find(k=>SL[k]===r)||SLOTMAP[r]||'—';
  return '<div style="display:flex;gap:12px;align-items:center;padding:5px 2px;border-bottom:1px solid #2a2318;font-size:13px"><b style="min-width:84px">'+esc(nm(r))+'</b><span class="mut" style="min-width:64px">'+slot+'</span><span>'+(u?'@'+esc(u):'<span style="color:#d7352f">не настроен</span>')+'</span></div>'}).join('');
 return '<div class="card wide"><h3>Боты <small>персонаж · слот char_N · @username — карта для настройки</small></h3>'+rows+'</div>';
}
// ---- Сюжеты: дизайн-деревья других дел (статические карты) ----
const SCENARIOS={
 chameleon:{title:'Безупречное дело (Хамелеон, акт 1)',sub:'дизайн-карта, 5 линий; живые данные появятся после сборки дела',
  lanes:[{y:16,h:120,lane:'time',t:'ВРЕМЯ - когда умер'},{y:150,h:86,lane:'imp',t:'ИМПЕРСОНАЦИЯ'},{y:250,h:86,lane:'ali',t:'АЛИБИ ЙОНАША'},{y:350,h:100,lane:'frame',t:'ПОДСТАВА (улики полиции)'},{y:462,h:100,lane:'cham',t:'ХАМЕЛЕОН'}],
  nodes:[
   {id:'start',x:40,y:280,lane:'start',label:'Йонаш арестован',d:'Премиса: вас нанял адвокат, дело закрыли слишком быстро.'},
   {id:'t_watch',x:260,y:40,lane:'time',label:'Часы: пульс 21:03',d:'Смарт-часы Радека: жёсткий якорь реального времени.'},
   {id:'t_cctv',x:260,y:80,lane:'time',label:'CCTV: часы 21:02 в кадре',d:'Таймкод 22:30, но настенные часы в кадре 21:02.'},
   {id:'t_tv',x:480,y:40,lane:'time',label:'ТВ-матч: гол 20:50',d:'Гол на трансляции в кадре был в 20:50.'},
   {id:'t_home',x:480,y:80,lane:'time',label:'Умный дом: 20:58',d:'Последняя команда Радека в 20:58.'},
   {id:'t_call',x:700,y:60,lane:'time',label:'Биллинг: чужая вышка',d:'Звонок 22:25 шёл не из дома.'},
   {id:'A',x:920,y:60,lane:'time',label:'Смерть ~21:00',d:'Вывод линии времени.'},
   {id:'i_voice',x:260,y:175,lane:'imp',label:'Голос не Радека',d:'Ева: имитация/монтаж.'},
   {id:'i_sil',x:480,y:175,lane:'imp',label:'Силуэт чужого роста',d:'В халате Радека другой человек.'},
   {id:'i_sms',x:700,y:175,lane:'imp',label:'СМС не его стилем',d:'Язык/подпись не как у Радека.'},
   {id:'B',x:920,y:175,lane:'imp',label:'Радека изображали',d:'Кто-то намеренно имитировал живого Радека.'},
   {id:'c_taxi',x:260,y:268,lane:'ali',label:'Такси: 20:55',d:'Павел увёз Йонаша.'},
   {id:'c_lucia',x:260,y:304,lane:'ali',label:'Люция: 21:00-21:40',d:'Была с ним.'},
   {id:'c_cafe',x:480,y:268,lane:'ali',label:'Чек кафе',d:'Подтверждает время.'},
   {id:'c_ping',x:480,y:304,lane:'ali',label:'Пинг у кафе',d:'Телефон весь час у кафе.'},
   {id:'C',x:920,y:286,lane:'ali',label:'Алиби на 21:00',d:'Твёрдо, когда доказано реальное время.'},
   {id:'d_print',x:260,y:372,lane:'frame',label:'Отпечатки с 20:50',d:'Радек сам давал подержать (Клара).'},
   {id:'d_tip',x:260,y:408,lane:'frame',label:'Анонимка подозрительна',d:'Слишком точная, подпись Хамелеона.'},
   {id:'d_mot',x:480,y:390,lane:'frame',label:'Мотив != присутствие',d:'Ссора есть у многих.'},
   {id:'D',x:920,y:390,lane:'frame',label:'Подстава разобрана',d:'Улики против Йонаша рушатся.'},
   {id:'e_guest',x:260,y:490,lane:'cham',label:'Гость Х фальшивый',d:'Рекомендации и фото поддельные.'},
   {id:'e_dis',x:480,y:490,lane:'cham',label:'Свидетели видят разных людей',d:'Он был несколькими за вечер (официант, гость, курьер) - потому описания расходятся.'},
   {id:'e_acc',x:700,y:490,lane:'cham',label:'Доступ к халату/камере',d:'Только он мог всё подделать.'},
   {id:'e_hand',x:480,y:528,lane:'cham',label:'Почерк на карточке',d:'Подпись «Вы аплодировали не тому» в каллиграфии. Сверка почерков сужает круг и частично раскрывает его. Сайт сверки почерков.'},
   {id:'E',x:920,y:490,lane:'cham',label:'Это Хамелеон',d:'Ускользает - задел на серию. Подпись связывает всю серию.'},
   {id:'fin',x:1090,y:280,lane:'fin',label:'ФИНАЛ: оправдан + вскрыт',d:'Лучшая концовка.'}],
  edges:[['start','t_watch'],['start','t_cctv'],['t_watch','A'],['t_cctv','A'],['t_tv','A'],['t_home','A'],['t_call','A'],['start','i_voice'],['i_voice','B'],['i_sil','B'],['i_sms','B'],['start','c_taxi'],['c_taxi','C'],['c_lucia','C'],['c_cafe','C'],['c_ping','C'],['start','d_print'],['d_print','D'],['d_tip','D'],['d_mot','D'],['e_guest','E'],['e_dis','E'],['e_acc','E'],['e_hand','E'],['A','fin'],['C','fin'],['E','fin']],
  cross:[['A','B'],['A','C'],['B','E'],['D','E'],['A','D']]},
 driver:{title:'Водитель грузовика (черновик)',sub:'PL: страховая афёра, Марсель, Павел-свидетель; виновен владелец фирмы',
  lanes:[{y:16,h:110,lane:'insur',t:'СТРАХОВКА'},{y:140,h:86,lane:'marseille',t:'МАРСЕЛЬ'},{y:240,h:86,lane:'witness',t:'ПАВЕЛ (свидетель)'},{y:340,h:100,lane:'owner',t:'ВЛАДЕЛЕЦ'}],
  nodes:[
   {id:'start',x:40,y:250,lane:'start',label:'Павел пропал (версия: сбежал)',d:'Снаружи выглядит иначе; игроки распутывают настоящую схему.'},
   {id:'i1',x:270,y:40,lane:'insur',label:'Груз застрахован выше нормы',d:'Страховка завышена перед рейсом.'},
   {id:'i2',x:510,y:40,lane:'insur',label:'Выплата по «ограблению»',d:'Инсценированное ограбление дало выплату.'},
   {id:'I',x:950,y:40,lane:'insur',label:'Афёра со страховкой',d:'Вывод линии страховки.'},
   {id:'m1',x:270,y:165,lane:'marseille',label:'Ограбление в Марселе',d:'Где «украли» груз.'},
   {id:'m2',x:510,y:165,lane:'marseille',label:'Грабителей наняли',d:'Исполнители по заказу.'},
   {id:'m3',x:750,y:165,lane:'marseille',label:'Требуют ещё',d:'Вышли из-под контроля, вымогают.'},
   {id:'M',x:950,y:165,lane:'marseille',label:'Наёмники вне контроля',d:'Держат заказчика на крючке.'},
   {id:'p1',x:270,y:262,lane:'witness',label:'Павел заметил неладное',d:'Увидел, что коллега замешан.'},
   {id:'p2',x:510,y:262,lane:'witness',label:'Коллега в деле',d:'Работник Павла участвует в схеме.'},
   {id:'P',x:950,y:262,lane:'witness',label:'Павла убрали как свидетеля',d:'Он стал опасен.'},
   {id:'o1',x:270,y:366,lane:'owner',label:'Владелец напуган',d:'Его же наёмники давят на него.'},
   {id:'o2',x:510,y:366,lane:'owner',label:'Он всё организовал',d:'Заказчик афёры.'},
   {id:'O',x:950,y:366,lane:'owner',label:'Виновен владелец фирмы',d:'Организатор.'},
   {id:'fin',x:1180,y:200,lane:'fin',label:'ФИНАЛ: владелец + судьба Павла',d:'Кто организовал и что с Павлом.'}],
  edges:[['start','i1'],['i1','i2'],['i2','I'],['start','m1'],['m1','m2'],['m2','m3'],['m3','M'],['start','p1'],['p1','p2'],['p2','P'],['start','o1'],['o1','o2'],['o2','O'],['I','fin'],['M','fin'],['P','fin'],['O','fin']],
  cross:[['I','M'],['M','O'],['P','O'],['I','O']]},
 cham2:{title:'Камуфляж (Хамелеон, акт 2)',sub:'идея зафиксирована, детальная карта не построена',
  lanes:[{y:16,h:120,lane:'imp',t:'УНИКАЛЬНАЯ МЕХАНИКА'}],
  nodes:[
   {id:'start',x:40,y:60,lane:'start',label:'Акт 2: Камуфляж',d:'Вторая встреча с Хамелеоном. Подпись серии связывает его с актом 1.'},
   {id:'mech',x:320,y:60,lane:'imp',label:'Механика: несколько свидетелей видят РАЗНОГО человека',d:'Один и тот же Хамелеон за вечер был несколькими людьми, поэтому описания расходятся. Фишка «подделанных улик» из акта 1 НЕ повторяется.'},
   {id:'next',x:760,y:60,lane:'cham',label:'Дальше: расписать линии',d:'Нужно: место (не Грузия, не Прага), жертва, 4-5 линий, финал с ускользанием.'}],
  edges:[['start','mech'],['mech','next']],cross:[]},
 cham3:{title:'Занавес (Хамелеон, акт 3)',sub:'идея зафиксирована, детальная карта не построена',
  lanes:[{y:16,h:120,lane:'imp',t:'УНИКАЛЬНАЯ МЕХАНИКА'}],
  nodes:[
   {id:'start',x:40,y:60,lane:'start',label:'Акт 3: Занавес',d:'Финал серии. Подпись «Вы аплодировали не тому» раскрывается полностью.'},
   {id:'mech',x:320,y:60,lane:'imp',label:'Механика: инсценированная смерть (вайб Асан/Люпен)',d:'Хамелеон инсценирует собственную гибель. Ловушка на подпись/почерк раскрывает его. Опережение по таймеру сохраняем.'},
   {id:'next',x:760,y:60,lane:'cham',label:'Дальше: расписать линии',d:'Нужно: место, механика ловушки на подпись, 4-5 линий, двойной финал.'}],
  edges:[['start','mech'],['mech','next']],cross:[]}
};
const LANECOL={time:'#5f87b0',imp:'#8a6fae',ali:'#5fa08a',frame:'#c1483f',cham:'#d7352f',route:'#5f87b0',cargo:'#8a6fae',people:'#5fa08a',stage2:'#c1483f',insur:'#8a6fae',marseille:'#cf7b3a',witness:'#5fa08a',owner:'#5f87b0',fin:'#5fae6a',start:'#d1a23e'};
function renderStory(){
 const btn=(k,lbl,tag)=>'<button class="tbtn'+(CUR_SC===k?' on':'')+'" data-act="scenario" data-v="'+k+'">'+esc(lbl)+(tag?' <small style="opacity:.6">'+esc(tag)+'</small>':'')+'</button>';
 const group=(title,inner)=>'<div style="margin-bottom:12px"><div style="font-size:11px;letter-spacing:1.5px;color:var(--mut);font-weight:700;margin-bottom:7px">'+esc(title)+'</div><div style="display:flex;gap:7px;flex-wrap:wrap">'+inner+'</div></div>';
 const nav=
  group('ОТДЕЛЬНЫЕ ДЕЛА',
   btn('wedding','Семейное дело','живое')+
   btn('driver','Водитель','черновик'))+
  group('СЕРИЯ «ХАМЕЛЕОН»',
   btn('chameleon','Акт 1 · Дублер','готово к игре')+
   btn('cham2','Акт 2 · Камуфляж','идея')+
   btn('cham3','Акт 3 · Занавес','идея'));
 let tree;
 if(CUR_SC==='wedding'){tree=drawTree(liveTreeCfg());}
 else{const sc=SCENARIOS[CUR_SC];if(!sc){CUR_SC='wedding';return renderStory();}tree=drawTree(designTreeCfg(sc));}
 el('main').innerHTML='<div class="card wide"><h3>Сюжеты <small>дела и серии</small></h3>'+nav+'</div>'+tree;
}
function renderChips(){el('chips').innerHTML=EFILT.map(([k,l])=>'<span class="chip '+(EF===k?'on':'')+'" data-act="ef" data-v="'+k+'">'+l+'</span>').join('')}
function renderEvents(){
 const events=el('main')._events||[];
 const show=EF==='all'?events:events.filter(l=>(EFMAP[EF]||[]).includes(l.kind));
 el('evlist').innerHTML=show.map(l=>'<div class="l k-'+l.kind+'"><small>'+hm(l.t)+'</small><b>'+esc(nm(l.bot))+'</b><span>'+esc(l.text)+'</span></div>').join('')||'<span class="mut">нет событий в этом фильтре</span>';
}

function renderPult(){
 const threads=buildThreads();
 let newCount=0;Object.values(threads).forEach(t=>{if(t.isNew)newCount++;});
 el('knew').innerHTML=newCount?('<b style="color:var(--cy)">новых: '+newCount+'</b>'):'';
 document.title=(newCount?'('+newCount+') ':'')+'Панель ведущего';
 const events=(S.log||[]).filter(l=>!((l.kind==='in'||l.kind==='out'||l.kind==='say')&&l.chat));

 // доверие (редактор)
 const P=persons().filter(p=>Object.keys(p.bots).length||p.last);
 const te=P.map(p=>{
  const cells=Object.entries(p.bots).map(([b,o])=>'<span class="tcell '+tlev(o.v)+'">'+esc(nm(b))+'<input type="number" min="0" max="10" value="'+o.v+'" data-trust data-bot="'+b+'" data-chat="'+p.id+'">'+(o.blocked?'<button class="sec mini" data-act="unblock" data-bot="'+b+'" data-chat="'+p.id+'">разблок</button>':'')+'</span>').join('');
  return '<div class="tp"><div class="tpn">'+esc(p.name)+' <span class="mut" style="font-size:11px;font-weight:400">'+(p.last?ago(p.last):'нет активности')+'</span> <button class="sec mini" data-act="delplayer" data-chat="'+p.id+'" title="удалить игрока">×</button></div><div class="trow">'+(cells||'<span class="mut" style="font-size:12px">еще не писал в личку</span>')+'</div></div>';
 }).join('')||'<span class="mut">игроки появятся, когда напишут ботам</span>';
 const bots=Object.keys(S.trust).filter(b=>S.bots[b]);
 const anyBlock=bots.filter(b=>S.blocked[b]).map(b=>'<button class="sec mini" data-act="unblock" data-bot="'+b+'">снять блок «'+esc(nm(b))+'» для всех</button>').join(' ');

 // улики и финал
 const has=k=>(S.given||[]).includes(k);
 const evlist=(S.pieces||[]).map(p=>'<div class="ev '+(p.open?'has':'no')+'"><span class="bx">'+(p.open?'✓':'')+'</span>'+esc(p.label)+'</div>').join('');
 const extra=S.given||[];
 const F=S.final||{};const EN=Object.assign({bad:'Плохая (утечка)',bad_time:'Плохая (не успели)',good:'Хорошая',best:'Лучшая'},S.endingLabels||{});
 let unlocked=S.unlocked||(F.leak?'bad':(F.published&&F.confessed?'best':(F.published?'good':'bad_time')));
 const H=S.host||'alina',HN=nm(H);
 const ready=S.readyLine||'Кусков у Эки: <b>'+(S.pieces||[]).filter(p=>p.open).length+'</b>/4 · опубликовано: <b>'+(F.published?'да':'нет')+'</b><br>признание Алины: <b>'+(F.confessed?'да':'нет')+'</b> · Дима найден: <b>'+(F.dimaOpen?'да':'нет')+'</b> · утечка места: <b>'+(F.leak?'ДА':'нет')+'</b>';
 const leaks=(S.leaks||[]).length?S.leaks.map(l=>'<div class="leak"><small>'+hm(l.t)+'</small> '+esc(l.text)+'</div>').join(''):'<span class="mut">пока нет</span>';
 const fbtn=w=>'<button class="'+(w===unlocked?'':'sec')+'" data-act="ending" data-v="'+w+'">'+(EN[w]||w)+'</button>';

 // чаты-группы
 const alinaIn=(S.botChats[H]||[]).map(String);
 const chats=S.chats.filter(c=>c.type!=='private').map(c=>{const here=alinaIn.includes(String(c.id));return '<div style="margin:8px 0;display:flex;gap:6px;align-items:center;flex-wrap:wrap">'+esc(c.title||c.id)+' <small class="mut">#'+esc(c.id)+'</small> <small style="color:'+(here?'var(--grn)':'var(--red)')+'">'+(here?HN+' в чате':HN+' нет в чате')+'</small> <button class="sec mini" data-act="forget" data-chat="'+c.id+'">×</button> '+(c.id==S.main?'<span class="pill good">основной</span>':'<button class="mini" data-act="start" data-chat="'+c.id+'">Начать игру</button>')+(c.id==S.guests?' <span class="pill best">гости</span>':' <button class="sec mini" data-act="guests" data-chat="'+c.id+'">чат гостей</button>')+'</div>';}).join('')||'<span class="mut">пока нет</span>';

 el('main').innerHTML=
  drawTree(liveTreeCfg())+
  (OPEN?renderChatView(threads):renderChatNav(threads))+
  '<div class="grid">'+
   '<div class="card"><h3>Улики и финал</h3>'+evlist+(extra.length?'<div class="mut" style="font-size:11.5px;margin-top:6px">выдано: '+extra.map(esc).join(', ')+'</div>':'')+'<hr><div class="ready">'+ready+'</div><div style="margin-top:8px">Сейчас выходит: <span class="pill '+unlocked+'">'+(EN[unlocked]||unlocked)+'</span></div>'+(S.endings||[]).map(fbtn).join('')+'</div>'+
   '<div class="card"><h3>Утечки Виктору <small>темная механика</small></h3>'+leaks+'</div>'+
   '<div class="card"><h3>Факты <small>ручное вмешательство</small></h3><div style="max-height:260px;overflow:auto">'+(S.factList||[]).map(f=>'<div style="margin:3px 0"><button class="mini '+(f.open?'':'sec')+'" data-act="fact" data-id="'+f.id+'" data-on="'+(f.open?0:1)+'">'+(f.open?'✓':'+')+'</button> <small>'+esc(f.branch)+'</small> '+esc(f.label)+'</div>').join('')+'</div><p class="mut" style="font-size:12px">Факты открываются сами по ходу игры. Кнопки: открыть или закрыть вручную.</p></div>'+
   '<div class="card"><h3>'+esc(HN)+' -> главный чат</h3>'+(S.main?'<textarea id="stx" rows="3" placeholder="сообщение в общий чат"></textarea><button data-act="sayalina">Отправить: '+esc(HN)+'</button>':'<span class="mut">главный чат не назначен: добавь бота '+esc(HN)+' в группу, напиши там, затем «Начать игру».</span>')+'<p class="mut" style="font-size:12px">Остальным персонажам пиши через раздел «Чаты» выше.</p></div>'+
   '<div class="card"><h3>Группы и старт</h3><div style="margin-bottom:8px">Дело: '+(S.cases||[]).map(c=>'<button class="mini '+(c.id===S.caseId?'':'sec')+'" data-act="setcase" data-id="'+c.id+'">'+esc(c.title)+'</button>').join(' ')+'</div>'+chats+'<p class="mut" style="font-size:12px">Добавь бота '+esc(HN)+' в группу, напиши там, группа появится. Затем «Начать игру». Смена дела не трогает состояние другого дела.</p></div>'+
   '<div class="card"><h3>Модели <small>без пересборки</small></h3><label><small>Порядок (gemini, groq, mistral, claude)</small><input id="c1" placeholder="groq"></label><label><small>Модели Groq через запятую</small><input id="c2" placeholder="openai/gpt-oss-120b,openai/gpt-oss-20b"></label><button data-act="cfg">Сохранить</button> <small id="cenv" class="mut"></small></div>'+
   '<div class="card"><h3>Опасная зона</h3><p class="mut" style="font-size:12px">Перед реальной игрой нажми сброс: обнулит факты, доверие, историю, утечки.</p><button class="red" data-act="reset">Сбросить игру</button></div>'+
  '</div>'+
  '<div class="card wide"><h3>Доверие <small>по игрокам, только активные линии</small></h3><div class="tedit">'+te+'</div><hr><button class="mini" data-act="unblockall">🔓 Снять ВСЕ блокировки</button>'+(anyBlock?' '+anyBlock:'')+'</div>'+
  renderBots()+
  '<div class="card wide"><h3>События</h3><div class="chips" id="chips"></div><div id="evlist"></div></div>';

 el('main')._events=events;renderChips();renderEvents();
 if(!cfgInit&&S.cfg){if(el('c1'))el('c1').value=S.cfg.llm_order||'';if(el('c2'))el('c2').value=S.cfg.groq_model||'';cfgInit=true;}
 else{if(el('c1'))el('c1').value=S.cfg.llm_order||'';if(el('c2'))el('c2').value=S.cfg.groq_model||'';}
 if(el('cenv'))el('cenv').textContent='в Vercel: '+(S.env.llm_order||'-')+' / '+(S.env.groq_model||'-');
 if(OPEN&&el('cvb')){const b=el('cvb');b.scrollTop=b.scrollHeight;const key=OPEN.bot+'|'+OPEN.chat;if(el('cdraft')){el('cdraft').value=DRAFT[key]||'';if(JUSTOPENED){el('cdraft').focus();JUSTOPENED=false;}}}
 if(el('psearch')){el('psearch').value=PQ;applyPQ();}
}

// делегирование событий
document.addEventListener('click',e=>{
 const nd=e.target.closest('[data-node]');if(nd){SELNODE=(SELNODE===nd.dataset.node?null:nd.dataset.node);render();return}
 const a=e.target.closest('[data-act]');if(!a)return;const d=a.dataset;
 if(d.act==='tab'){TAB=d.v;SELNODE=null;render();return}
 if(d.act==='scenario'){CUR_SC=d.v;SELNODE=null;renderStory();return}
 if(d.act==='openchat'){OPEN={bot:d.bot,chat:d.chat};JUSTOPENED=true;renderPult();return}
 if(d.act==='closechat'){OPEN=null;renderPult();return}
 if(d.act==='ef'){EF=d.v;renderChips();renderEvents();return}
 if(d.act==='pause'){paused=!paused;renderTop();return}
 if(d.act==='refresh'){pull().then(render);return}
 if(d.act==='fact'){post('fact',{id:d.id,on:d.on==='1'});return}
 if(d.act==='unblock'){post('unblock',{bot:d.bot,chat:d.chat||''});return}
 if(d.act==='unblockall'){post('unblockall',{});return}
 if(d.act==='setcase'){if(confirm('Переключить активное дело? Боты начнут играть за другое дело.'))post('case',{id:d.id});return}
 if(d.act==='start'){if(confirm('Начать игру в этом чате?'))post('start',{chat:d.chat});return}
 if(d.act==='forget'){if(confirm('Убрать чат из списка?'))post('forget',{chat:d.chat});return}
 if(d.act==='delplayer'){if(confirm('Удалить игрока '+(cname(d.chat)||d.chat)+'? Доверие, история и статус будут стерты.'))post('delplayer',{chat:d.chat});return}
 if(d.act==='guests'){post('guests',{chat:d.chat});return}
 if(d.act==='reset'){if(confirm('Сбросить игру? Факты, доверие, история, утечки удалятся.'))post('reset',{});return}
 if(d.act==='ending'){if(confirm('Отправить концовку в общий чат?'))post('ending',{which:d.v});return}
 if(d.act==='cfg'){post('cfg',{llm_order:el('c1').value,groq_model:el('c2').value});return}
 if(d.act==='sayalina'){const t=el('stx');if(!t.value.trim()||!S.main)return;const v=t.value;post('say',{bot:H2(),chat:S.main,text:v}).then(()=>{t.value=''});return}
 if(d.act==='sayrep'){const inp=el('cdraft');if(!inp||!inp.value.trim())return;const v=inp.value;const key=d.bot+'|'+d.chat;DRAFT[key]='';inp.value='';post('say',{bot:d.bot,chat:d.chat,text:v});return}
});
document.addEventListener('change',e=>{
 const t=e.target.closest('[data-trust]');if(t){post('trust',{bot:t.dataset.bot,chat:t.dataset.chat,value:t.value});return}
});
document.addEventListener('input',e=>{
 const a=e.target.closest('[data-act]');if(!a)return;
 if(a.dataset.act==='draftin'&&OPEN){DRAFT[OPEN.bot+'|'+OPEN.chat]=a.value;return}
 if(a.dataset.act==='psearch'){PQ=a.value.trim().toLowerCase();applyPQ();return}
});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&e.target.id==='cdraft'){e.preventDefault();const b=document.querySelector('[data-act=sayrep]');if(b)b.click()}});

async function boot(){await pull();render()}
boot();
setInterval(()=>{if(paused)return;fetch(api('tick')).then(()=>pull()).then(()=>{const ae=document.activeElement,typing=ae&&(ae.id==='cdraft'||ae.id==='psearch');if(typing)return;if(TAB==='pult')render();else renderTop()})},6000);
</script></body></html>`;
