// Минимальное дело для проверки ядра: два персонажа, три факта, предмет, событие, финал.
export default {
  id: 'demo',
  title: 'Демо',
  slots: { char_1: 'host', char_2: 'friend', char_3: 'hidden' },
  common: 'Общие правила. {EXTRA}',
  hosts: ['demo-site'],
  phones: [],
  facts: {
    office: { label: 'был в офисе', branch: 'A' },
    money: { label: 'счёт завышен', branch: 'A' },
    found: { label: 'нашли', branch: 'B' },
  },
  chars: {
    host: { name: 'Хозяйка', tier: 'main', startTrust: 8, greeting: 'привет', relayToMain: true, card: 'Ты хозяйка.', knows: [{ when: { facts: ['office'] }, text: 'ЗНАЕШЬ_ПРО_ОФИС' }] },
    friend: {
      name: 'Друг', tier: 'lite', startTrust: 4, greeting: 'йо', card: 'Ты друг.', canFacts: ['money'],
      knows: [{ when: { trust: 6 }, text: 'ДОВЕРЯЕШЬ' }],
    },
    hidden: { name: 'Скрытый', tier: 'main', startTrust: 3, greeting: 'кто это', card: 'Ты прячешься.', openWhen: { facts: ['found'] } },
  },
  items: {
    voice: { type: 'voice', url: '/m/v.ogg', by: 'friend', requires: { trust: 6 }, opens: ['office'] },
  },
  contacts: { host: { friend: { label: 'Друг, мой однокурсник', stem: /друг/ } } },
  events: [
    { id: 'office_reaction', when: { facts: ['office'] }, run: async (h) => { const m = await h.main(); if (m) await h.send('host', m, ['офис?!']); } },
  ],
  finale: {
    from: 'host', deadlineMs: 15 * 60000, arm: { facts: ['found'] },
    decide: (v, timeUp) => (v.facts.has('money') && v.vars.confessed ? 'best' : timeUp ? (v.facts.has('money') ? 'good' : 'bad') : null),
    endings: { best: 'ЛУЧШАЯ', good: 'ХОРОШАЯ', bad: 'ПЛОХАЯ' },
    summary: (v, w) => `итог: ${w}`,
    onArm: async (h) => { const m = await h.main(); if (m) await h.send('host', m, ['таймер пошёл']); },
  },
  start: async (h, chat) => { await h.send('host', chat, ['старт']); },
  rules: {
    after: async (ctx) => {
      const { h, bot, low } = ctx;
      if (bot === 'friend' && /пароль/.test(low)) { await h.trust(6); h.say('ладно, держи'); h.give('voice'); }
      if (bot === 'host' && /нашли/.test(low)) await h.fact('found');
    },
  },
};
