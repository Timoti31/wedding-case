// Чистка ответа модели и разбор служебных меток. Списки хостов/телефонов приходят из дела.

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/;
export const hasCJK = (s) => CJK.test(s || '');
export const stripCJK = (s) => s.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]+/g, '').replace(/[ \t]{2,}/g, ' ');

export function sanitize(text, names, C) {
  const known = new Set(Object.values(names).filter(Boolean).map((x) => x.toLowerCase()));
  const hosts = C.hosts || [];
  const phones = C.phones || [];
  // служебные спецтокены модели (<|end|> и обрывки) не должны утекать игроку
  text = text.replace(/<\|[^>]*\|>(?::\/\/)?/g, '').replace(/<\|?[a-z_]+\|?>?/gi, '').trim();
  // {{role}} -> @username, неизвестная роль -> строка выкидывается
  text = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (names[k] ? '@' + names[k] : '{{BAD}}'));
  return text.split('\n').filter((line) => {
    if (line.includes('{{BAD}}')) return false;
    for (const m of line.matchAll(/@([A-Za-z0-9_]{3,})/g)) if (!known.has(m[1].toLowerCase())) return false;
    for (const m of line.matchAll(/\+?\d[\d\s()-]{7,}\d/g)) if (!phones.some((p) => p.test(m[0]))) return false;
    for (const m of line.matchAll(/https?:\/\/([^\s/]+)|\b([a-z0-9-]+\.(?:vercel\.app|app|com|ge|cz|pl|ru|net|io))\b/gi)) {
      const host = (m[1] || m[2] || '').toLowerCase();
      if (!hosts.some((h) => host.includes(h))) return false;
    }
    return true;
  }).join('\n');
}

export function parse(out, C) {
  const tags = [];
  let text = out.replace(/\[\[\s*(\w+)\s*(?::([^\]]*))?\]\]/g, (_, k, v) => {
    tags.push({ k: k.toLowerCase(), v: (v || '').trim() });
    return '';
  });
  text = text.replace(/[—–]/g, '-');
  // настоящие ссылки идут только через предметы: URL, написанные моделью руками, вырезаем
  text = text.replace(/https?:\/\/\S+/gi, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,:;!?])/g, '$1').trim();
  if (C.textFix) text = C.textFix(text);
  // строки-ремарки модели вида «[отправляет фото]» игроку не нужны
  text = text.split('\n').filter((l) => !/^\s*[\[(*][^\])]*(пересыла|отправля|присыла|голосов|фото|скрин|ссылк)[^\])]*[\])*]\s*$/i.test(l)).join('\n').trim();
  const parts = text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean).slice(0, 4);
  return { parts, tags };
}

// Входящее сообщение -> текст с пометками (одинаково в вебхуке для склейки и в ядре)
export function inboundText(m) {
  let t = m.text || m.caption || '';
  if (m.photo) t = '[прислал(а) картинку] ' + t;
  if (m.voice) t = '[прислал(а) голосовое, ты его пока не можешь прослушать] ' + t;
  if (m.forward_origin || m.forward_date) t = '[переслано] ' + t;
  return t.trim();
}
