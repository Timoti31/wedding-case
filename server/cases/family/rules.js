// «Семейное дело»: серверные правила. Слабая модель не решает ничего важного: факты, выдачи и
// признания ставит код. before: до модели (может открыть факт, чтобы персонаж уже знал; может ответить сам),
// after: после модели (заменить ответ, выдать предмет), tag: служебные метки персонажей.
import { PIECES } from './chars.js';
import { sendKostyaPhoto } from './case.js';

const TRAP = '/d/k7q2m';
const TRAP_PANEL = '/x/k7q2m';
const ALINA_BETRAYAL = /(сдал|слил|слива|предал|рассказал|сообщил|донесл|на отца|на папу|это она|е[её] рук|виноват|работает на отц|позвонил|позвонила|подстав|заложил|выдал|выдала|настучал)/;
const PROMISE_NAME = /не назов|не выдам|не раскро|анонимн|без имени|никто не узна|не сдам|между нами|не упомян|сохран.{0,12}тайн|конфиденц|имя.{0,20}ником/;
const PROMISE_ALINA = /не скаж.{0,15}алин|не алине|мимо алины|без алины|алина не узна|алине.{0,12}ни слова|не сообщ.{0,15}алин|алин.{0,12}не говор/;
const SCHEME_PROOF = /фиктивн|которых не было|не было свадеб|закрыт|август|отмыв|обнал|приписк|завыш|подложн|липов|180/;
const LOCATION = /казбег|степанцминд|зураб|\bmta\b|мта|гестхаус|гостев.{0,4}дом|гергети/;

async function playerFacts(ctx) {
  const { h, low, v } = ctx;
  const open = async (id) => { if (!v.facts.has(id) && (await h.fact(id))) v.facts.add(id); };
  // счёт и фиктивные свадьбы: узнать можно только из облака или почты
  if (/180[\s.]?(000|тыс|к\b)|сто восемьдесят|фиктивн.{0,12}свад|свадьб.{0,25}которых не было|марани.{0,40}закрыт|закрыт.{0,30}август|ливень|16 ма[яй]/.test(low)) await open('invoice');
  // Дима был в офисе агентства у Нино
  if (/19[:.]?40/.test(low) || (/(офис|агентств|supra|супра|у нино|к нино)/.test(low) && /(был|заход|заезж|приход|ходил|забега|видел|заглян|приезжал)/.test(low))) await open('office');
  // реестр: агентство оформлено на Гелу / общий адрес с рестораном Виктора
  if (/палиашвили/.test(low) || (/(гел|беридзе)/.test(low) && /(учредит|оформлен|владел|реестр|на него|на гелу|подставн|директор)/.test(low))) await open('owner');
  // бывший переход на этап 5: игроки сами формулируют, что Диму сдала Алина (после разоблачения агентства или файлов Иры)
  if (/алин/.test(low) && ALINA_BETRAYAL.test(low) && ['owner', 'alina_sms', 'scheme_docs'].some((f) => v.facts.has(f))) await open('betrayer');
  // номер машины Гелы видно только на камерах у дома
  if (/(gg|гг)[\s-]?147/.test(low)) await open('car');
}

const before = async (ctx) => {
  const { bot, h, low, v } = ctx;
  await playerFacts(ctx);

  // утечка места Димы врагу (Алина до признания, Виктор, Леван, Гела)
  const enemy = bot === 'viktor' || bot === 'detective' || bot === 'gela' || (bot === 'alina' && !v.facts.has('confessed'));
  if (enemy && v.facts.has('dima_found') && LOCATION.test(low)) { if (await h.fact('leak')) v.facts.add('leak'); }

  if (bot === 'viktor') {
    const delay = Number(h.io.env.LEAK_DELAY_MIN || 20) * 60000;
    const all = ((await h.raw('LRANGE', h.key('leaks'), 0, -1)) || []).map((x) => JSON.parse(x));
    v.leaks = all.filter((x) => h.io.now() - x.t >= delay).map((x) => x.text).slice(-15);
  }

  if (bot === 'gela' && v.facts.has('car') && !v.facts.has('gela_confessed') && /(gg|гг)[\s-]?147|машин|камер|20[:.]?30|номер/.test(low)) {
    if (await h.fact('gela_confessed')) { v.facts.add('gela_confessed'); await h.flag('Гела признался: Виктор послал его к Диме'); }
  }

  if (bot === 'detective' && v.facts.has('owner') && !v.facts.has('detective_exposed')
      && /(человек|работа\w*|служи\w*|шестер\w*).{0,25}(виктор|миронов)|на виктора|на миронова|подставн|сливаешь|сливаете|двойн|его пес|аргус.{0,40}(виктор|миронов)|с 2019|палиашвили|тот же адрес|один адрес/.test(low)) {
    if (await h.fact('detective_exposed')) v.facts.add('detective_exposed');
  }

  if (bot === 'lera' && v.trust < 7 && /батуми|стори|алиби|проверил|извин|не подозрева|ты не винов|вычеркн|сними подозр/.test(low)) {
    v.trust = 7;
  }

  if (bot === 'ira') {
    if (v.trust <= 2 && (/lebeda\s*35|лебеда\s*35|форум|тбилиси для своих/.test(low) || /удалил|подчист|ст[её]рл|стирал|бухгалтер|тво[ия] документ|ваши документ|фиктив|отмыв|схем|180|завыш/.test(low))) v.trust = 3;
    else if (v.trust >= 3 && v.trust <= 7) {
      const proof = SCHEME_PROOF.test(low);
      if (PROMISE_NAME.test(low) && PROMISE_ALINA.test(low) && (v.trust >= 6 || proof)) v.trust = 8;
      else if (v.trust <= 5 && proof) v.trust = 6;
    }
    if (v.trust >= 3 && (await h.fact('ira_trust'))) v.facts.add('ira_trust');
    if (v.trust >= 8 && !v.given.has('ira_archive')) {
      h.give('ira_archive'); h.give('ira_chat'); h.give('ira_registry');
      if (v.vars.nino_lock || Number(v.vars.phish_fail || 0) >= 3) h.give('ira_table');
      h.say('хорошо. я вам верю. только умоляю: нигде ни моего имени, ни слова Алине', 'вот копия того, что удалили, и скрин рабочего чата. сравните сами');
      return 'skip-llm';
    }
  }

  if (bot === 'zurab') {
    const fromEnemy = /(мы|я)\s+(от|из)\s+(алин|виктор|миронов|отца|папы)/.test(low) || /(алина|виктор)\s+(нас\s+)?(прислал|послал)/.test(low);
    // «мы от Алины/Виктора»: без блокировок и таймеров (решение 03.12). Зураб прямо говорит, что свои знают слово,
    // код работает сразу. Цена ошибки: Зураб предупреждает Диму, и Дима начинает разговор с вопроса «почему от Алины?»
    if (fromEnemy && !v.facts.has('dima_found')) {
      await h.setVar('dima_warned', 1);
      await h.log('flag', 'игроки назвались людьми Алины/Виктора: Зураб насторожился, Дима будет предупрежден');
      h.say('никакой алины я не знаю, генацвале', 'ко мне приезжают только свои. а свои знают одно слово', 'не знаете слова, приезжайте летом, как все туристы');
      return 'skip-llm';
    }
    if (/белы[йм]\s+медвед/.test(low) && !v.facts.has('dima_found')) {
      await h.fact('dima_found');
      v.facts.add('dima_found');
      await h.block(20);
      const dimaName = ctx.names.dima ? '@' + ctx.names.dima : '(бот Димы еще не создан)';
      await h.schedule(14000 * h.DF(), { bot: 'zurab', chat: ctx.chat, parts: [...(v.vars.dima_warned ? ['я у мальчика спросил. говорит, медведя только свои знают, а невеста не знает. ладно'] : []), 'все, проверил. свои так свои', 'пишите сюда, это наш тихий мальчик', dimaName, 'если вы ему плохо сделаете, я вас найду. а потом накормлю, чтобы стыдно было'] });
      await h.log('flag', 'кодовые слова приняты: Зураб даст контакт Димы через ~14с');
      h.say('подождите');
      return 'skip-llm';
    }
  }

  if (bot === 'dima') {
    // если игроки назвались Зурабу людьми Алины, Дима сначала требует объяснений и не доверяет, пока их не услышит
    if (v.vars.dima_warned && !v.vars.dima_explained) {
      const explains = /(не от алин|не от виктор|не люди алин|не на алин|не на виктор|ошиб|соврал|наврал|случайн|проверял|на всякий|глуп|костя|кост[яи]|лагер|медвед|вас ищ|мы за тебя|на твоей стороне|сдала тебя|сдала диму|скрин|00[:.]?52|вс[её] знает)/.test(low);
      if (!explains) {
        await h.log('flag', 'Дима ждет объяснений, почему игроки назвались людьми Алины');
        h.say('зураб сказал, вы сначала назвались от алины', 'это как понимать? пока не объясните, разговора не будет');
        return 'skip-llm';
      }
      await h.setVar('dima_explained', 1);
      v.vars.dima_explained = '1';
      await h.log('flag', 'игроки объяснились с Димой');
      if (!(v.facts.has('gela_confessed') && v.facts.has('alina_sms'))) {
        h.say('ладно. допустим', 'но если это была проверка, то дурацкая. я тут двое суток почти не сплю');
        return 'skip-llm';
      }
    }
    // Дима верит тем, у кого реально есть скрин Иры (сервер это видит), или кто сам назвал предательство Алины
    if (v.trust < 6 && (v.facts.has('alina_sms') || (/алин/.test(low) && ALINA_BETRAYAL.test(low)))) v.trust = 6;
    // показания: когда у игроков есть и скрин, и признание Гелы; пересказывать Диме не обязательно
    if (v.trust >= 6 && !v.facts.has('testimony') && v.facts.has('gela_confessed') && v.facts.has('alina_sms') && !v.facts.has('detective_exposed')) {
      h.say('гела, значит. я так и думал', 'но показания я не дам, пока рядом с вами этот леван. он ищет меня по знакомым и все сливает отцу алины', 'разберитесь, на кого он работает на самом деле. потом поговорим');
      return 'skip-llm';
    }
    if (v.trust >= 6 && !v.facts.has('testimony') && v.facts.has('gela_confessed') && v.facts.has('alina_sms') && v.facts.has('detective_exposed')) {
      await h.fact('testimony');
      v.facts.add('testimony');
      v.trust = 9;
      await h.flag('Дима согласен дать показания журналистке');
      h.say('значит, гела. по приказу виктора. я так и думал, но надеялся, что ошибаюсь',
        'ладно. я готов дать показания. сам ни лере, ни журналистке писать не могу - прячусь, телефон светить нельзя',
        'выходите на мою бывшую, леру, сами. попросите свести вас с экой чхеидзе, она ведет расследования. скажите, что я готов говорить',
        'и еще. поговорите с алиной. покажите ей скрин, где она той ночью пишет отцу, и что тетя тамара слышала ее звонок. мне надо услышать это от нее самой');
      return 'skip-llm';
    }
  }

  if (bot === 'alina' && !v.facts.has('confessed') && !/(сука|тварь|дура|врешь|врёшь|хватит врать)/.test(low)) {
    const saysChat = /00[:.]?5[02]|вс[её] знает|вс[её] знал|знает про агентств|(рассказал|сказал|сообщил|позвонил|написал|донесл)[а-я]*\s*(отц|пап)|(отц|пап)[а-я]*\s*(рассказал|сказал|сообщил|написал|вс[её] знает)|сдала диму|чат|скрин|переписк/.test(low);
    const saysTamara = /тамар|слышал|ночн|ночью|звонок|звонил/.test(low);
    if (v.facts.has('alina_sms') && saysChat) await h.raw('SET', h.key(`aproof_chat:${ctx.chat}`), 1, 'EX', 86400);
    if (v.facts.has('night_call') && saysTamara) await h.raw('SET', h.key(`aproof_tam:${ctx.chat}`), 1, 'EX', 86400);
    // хватает одного настоящего доказательства, которое реально есть у игроков (решение 02.12)
    if ((await h.raw('GET', h.key(`aproof_chat:${ctx.chat}`))) || (await h.raw('GET', h.key(`aproof_tam:${ctx.chat}`)))) {
      await h.fact('confessed');
      v.facts.add('confessed');
      await h.flag('Алина: полное признание');
      h.say('я... подождите');
      h.after(async (c) => {
        const script = [
          'да. это я',
          'дима рассказал мне все 11го вечером. я попросила его молчать до свадьбы',
          'а ночью испугалась. в 00:50 позвонила папе и написала «пап, он все знает»',
          'я думала он просто поговорит с ним. папа сказал «найди его, я с ним поговорю, и свадьбу перенесем». и я ему поверила',
          'простите меня 😭 я не хотела чтобы так',
        ];
        await h.send('alina', c.dest, script);
        await h.sendItem('alina', c.dest, 'viktor_voice');
        await h.raw('RPUSH', h.key(`h:alina:${c.chat}`), JSON.stringify({ role: 'assistant', content: script.join('\n\n') + '\n\n[отправила голосовое папы от 12 ноября]' }));
      });
      return 'skip-llm';
    }
  }

  if (bot === 'eka' && !v.facts.has('published') && PIECES.every(([f]) => v.facts.has(f))) {
    await h.fact('published');
    v.facts.add('published');
    await h.flag('Эка опубликовала расследование');
    h.say('Я проверила всё, что у вас есть. Реестр, переписка, машина у дома, показания Дмитрия. Материал железный.', 'Публикую сегодня.');
    h.give('eka_channel');
    return 'skip-llm';
  }
  return undefined;
};

const after = async (ctx) => {
  const { bot, h, low, v } = ctx;

  if (bot === 'kostya') {
    if (v.vars.photo_pending && !v.given.has('gergeti')) { await h.setVar('photo_pending', ''); await sendKostyaPhoto(h, ctx.chat, 20000); }
    if (v.facts.has('betrayer') && !v.given.has('dima_0740') && /алин/.test(low) && ALINA_BETRAYAL.test(low)) {
      await h.trust(9);
      h.say('...значит, все-таки она');
      h.give('dima_0740');
    } else if (v.given.has('gergeti') && /(где|куда|место|локац|откуда).{0,20}(это|фото|снят|сдела|он)|где он|где дима/.test(low)) {
      h.say('где снято - без понятия', 'покажите фото Гоше, он по снимку место вычисляет');
    }
  }

  if (bot === 'gosha') {
    if (!v.given.has('gosha_cctv') && ((/(машин|авто|тачк)/.test(low) && /(подъезд|у дома|у дим|двор|окна)/.test(low)) || (/камер/.test(low) && /(дом|подъезд|дим)/.test(low)) || /гел.{0,40}(у дома|подъезд|рядом с|приезжал|был у)/.test(low))) {
      h.say('у подъезда Димы висит камера управляющей компании, я туда уже как-то залезал', 'ща выдерну запись за 12-е, смотрите сами');
      h.give('gosha_cctv');
    }
    if (/lebeda35|лебедев|i\.?lebedeva|бухгалтер/.test(low)) {
      h.say('лебедева? это бухгалтерша их, Ира. в почте она везде как lebeda35', 'пробей этот ник, такие сидят на местном форуме «Тбилиси для своих», скину');
      h.give('gosha_forum');
    }
    const church = /(церк|храм|монастыр|церков)/.test(low) && /(гор|холм|скал|вершин|снег)/.test(low);
    if (church || /гергети|казбек|казбеги/.test(low)) {
      h.say('так это же Гергети, Казбеги. значит Дима там', 'в Казбеги гестхаусов немного, глянь MtStay, там фото из окон');
      h.give('gosha_mtstay');
    } else if (/(фото|фотк|снимок|картинк)/.test(low) && /(есть|пришл|скинул|прислал|вот)/.test(low) && !/(вид|видно|на фото)/.test(low) && v.given.has('gergeti')) {
      h.say('а что на фото видно? опиши');
    }
    if (v.facts.has('invoice') && !v.vars.phished && !v.vars.nino_lock) {
      const ask = /^как\b|^а как|дай ссылк|что писать|какой повод|как попаст/.test(low);
      const letterFrame = /письм|от имени|от лица|напиши ей|напиши нино|отправь ей|от (?:страхов|банк|винодельн|марани|подрядчик|поставщик|налог|бухгалтер|нотариус|юрист|компани|фирм|агентств)|как будто (?:от|из)|якобы (?:от|из)|притвор|уведомлен|во вложени/.test(low);
      const bizDetail = /страхов|банк|винодельн|марани|депозит|возврат|акт|реквизит|консультац|подряд|налог|поставщик|договор|выплат|инвойс|накладн|сч[её]т|сумм|лари|клиент/.test(low);
      const pretext = low.length > 40 && letterFrame && bizDetail && !ask;
      const attempt = !pretext && letterFrame && !ask;
      if (pretext) {
        await h.setVar('phished', 1);
        await h.raw('LPUSH', h.key('trap'), JSON.stringify({ t: h.io.now(), kind: 'login', login: 'nino.k@supra-events.ge' }));
        await h.fact('phished');
        await h.log('trap', 'игроки дали повод, Нино попалась (через Гошу)');
        h.say('о, это убедительно. подделываю письмо и отправляю ей от этого отправителя', 'минуту...');
        await h.schedule(60000 * h.DF(), { bot: 'gosha', chat: ctx.chat, parts: ['все, она открыла письмо и ввела пароль 😏', 'логин и пароль у меня в панели: ' + h.BASE() + TRAP_PANEL] });
      } else if (attempt) {
        const n = await h.incr('phish_fail');
        if (n >= 3) {
          await h.setVar('nino_lock', 1);
          await h.leak('Нино пожаловалась: кто-то несколько раз пытался выманить у нее пароль', true);
          await h.log('trap', `Нино насторожилась после ${n} попыток, почта закрыта`);
          h.say('все, спалились. она пожаловалась начальству, теперь на любое письмо ноль реакции', 'почту так не возьмем. но есть обходной путь: их бухгалтер Ира, у нее те же бумаги', 'она со страху сидела на местном форуме под ником lebeda35. вот форум, найдите ее там');
          h.give('gosha_forum');
        } else {
          await h.log('trap', `слабый повод, Нино не повелась (${n})`);
          h.say('отправил, но она не повелась 😕 ответила «нет, спасибо, что-то тут не так»', 'ладно, поменяю домен ссылки, чтобы она не сравнила и не поняла что это опять мы', 'придумайте повод поубедительнее: от кого письмо, по какому делу, с деталями, имя клиента, дата, сумма');
        }
      }
    }
  }

  if (bot === 'nino' && ctx.text.includes(TRAP) && v.facts.has('invoice') && !v.vars.phished && !v.vars.nino_lock) {
    const hasDetail = /\d{1,2}[.\s/-]\d{1,2}|\d{3}|лар|180|марани|алин|миронов|депозит|возврат|выплат|реквизит/.test(low);
    const naive = /(я |мы )?(друг|подруг|от|знаком)\w*\s+(алин|димы|димин)/.test(low) && !/страхов|банк|винодельн|компани|юрист|нотариус|налог/.test(low);
    h.dropTags('phished'); h.dropTags('phish_fail');
    if (hasDetail && !naive) {
      h.tag('phished');
      h.say('секунду, открываю 📄', 'ой, какой-то белый экран. ну ладно, потом гляну 🤔');
    } else h.tag('phish_fail');
  } else if (bot === 'nino') { h.dropTags('phished'); h.dropTags('phish_fail'); }

  if (bot === 'natalya' && /год.{0,4}рожд|дат.{0,4}рожд|когда.{0,10}родил|сколько.{0,8}лет|ваш возраст|в каком году/.test(low)) {
    h.say('ой, женщинам такое не спрашивают 😊', 'но Димочка мне этой весной на юбилей такой трогательный пост сделал, в этом вашем Пульсе. посмотрите у него на странице, там все есть.');
    h.give('natalya_pulse');
  }
  if (bot === 'natalya' && /пульс|pulse|страниц|ссылк|соцсет|пост/.test(low)) h.give('natalya_pulse');
  if (bot === 'kostya' && /пульс|pulse|страниц.{0,12}дим|соцсет/.test(low)) h.give('kostya_pulse');
  if (bot === 'gosha' && /пульс|pulse|соцсет/.test(low)) h.say('его страницу в Pulse спроси у Кости или у мамы Димы, я там не сижу');


  if (bot === 'lera') {
    if (v.trust >= 2 && /сторис|stories|алиби|батуми|пульс|pulse|где ты была|докажи|фото из/.test(low)) h.give('lera_pulse');
    if (v.trust >= 7 && /журналист|чхеидзе|эке|эку|эки|эка/.test(low)) {
      await h.fact('eka_contact');
      const eka = ctx.names.eka ? '@' + ctx.names.eka : null;
      if (eka && !ctx.parts.join(' ').includes(eka)) h.add(`эка: ${eka}\nя ей напишу, что вы от меня. только она публикует по документам, пересказ ей не интересен`);
    }
  }

  if (bot === 'detective' && /(кто вы|кто ты|докаж|рекоменд|отзыв|сайт|ваше агентств|лиценз|чем докажете)/.test(low)) h.give('detective_site');
};

const tag = async (t, ctx) => {
  const { bot, h } = ctx;
  if (t.k === 'leak' && t.v && ['alina', 'gela', 'detective'].includes(bot)) {
    await h.leak(`${ctx.ch.name}: ${t.v}`);
    await h.log('leak', t.v);
  } else if (t.k === 'alert' && bot === 'nino') {
    await h.setVar('nino_alert', 1);
    await h.log('flag', 'Нино настороже');
  } else if (t.k === 'phished' && bot === 'nino') {
    await h.setVar('phished', 1);
    await h.raw('LPUSH', h.key('trap'), JSON.stringify({ t: h.io.now(), kind: 'login', login: 'nino.k@supra-events.ge' }));
    await h.fact('phished');
    await h.log('trap', 'Нино попалась: данные в панели Гоши');
  } else if (t.k === 'phish_fail' && bot === 'nino') {
    const n = await h.incr('phish_fail');
    await h.log('trap', `Нино не поверила (${n})`);
    if (n >= 3) {
      await h.setVar('nino_lock', 1);
      await h.leak('Нино пожаловалась: кто-то несколько раз пытался выманить у нее пароль от почты', true);
      await h.log('trap', 'Нино пожаловалась Виктору, почта закрыта. Запасной путь: Ира');
    }
  }
};

export default { before, after, tag };
