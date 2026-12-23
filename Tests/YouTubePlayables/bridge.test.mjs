import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { platform, jslib, readLibrary, createPage, readyPage, settle } from './harness.mjs';

const never = () => new Promise(() => {});
const refuse = errorType => async () => { throw { errorType }; };

console.log('YouTubePlayables ' + platform.get('Version.txt').toString('utf8').trim());

describe('Связь jslib и C#', () => {
  const code = name => platform.get(name).toString('utf8');

  test('в jslib только ASCII: кириллица ломает линковку WebGL', () => {
    assert.equal(jslib.match(/[^\x00-\x7f]/)?.[0], undefined);
  });

  test('каждый DllImport есть в jslib с тем же числом аргументов', () => {
    const library = readLibrary();
    const imports = [...code('Scripts/YT_Bridge.cs').matchAll(/static extern \w+ (\w+)\((.*?)\);/g)];
    assert.ok(imports.length > 10);
    for (const [, name, args] of imports) {
      assert.equal(typeof library[name], 'function', name);
      assert.equal(library[name].length, args.trim() ? args.split(',').length : 0, name);
    }
  });

  test('каждый ответ jslib принимает YTGameRunnerYG', () => {
    const runner = code('Scripts/YT_Runner.cs');
    const methods = new Set([...jslib.matchAll(/send\('(YT\w+)'/g)].map(match => match[1]));
    assert.ok(methods.size > 8);
    for (const method of methods) assert.match(runner, new RegExp(`public void ${method}\\(`), method);
  });
});

describe('Запуск', () => {
  test('язык и облако приходят одним ответом, firstFrameReady раньше всего', async () => {
    const page = await readyPage({ load: async () => 'DATA', language: async () => 'pt-BR' });
    const reply = page.initReply();
    assert.equal(page.calls[0], 'firstFrameReady');
    assert.deepEqual([reply.inEnv, reply.loaded, reply.data, reply.language, reply.error], [true, true, 'DATA', 'pt-BR', '']);
  });

  test('повторный YG2YT_Init ничего не делает', async () => {
    const page = await readyPage();
    page.call('YG2YT_Init', 'Other', 1, 1);
    await settle();
    assert.equal(page.sent('YTInitComplete').length, 1);
    assert.equal(page.count('loadData'), 1);
  });

  test('ответы, которые начал шаблон, берутся один раз', async () => {
    const early = { language: Promise.resolve({ ok: true, value: 'de' }), load: Promise.resolve({ ok: true, value: 'EARLY' }) };
    const page = await readyPage({ early, load: async () => 'SECOND' });
    assert.equal(page.initReply().data, 'EARLY');
    assert.equal(page.initReply().language, 'de');
    assert.equal(page.count('loadData'), 0);
    page.call('YG2YT_LoadData');
    await settle();
    assert.equal(JSON.parse(page.sent('YTLoadComplete')[0]).data, 'SECOND');
  });

  test('язык не ответил за 3 с - игра стартует без него', async () => {
    const page = createPage({ language: never });
    await page.clock.advance(2900);
    assert.equal(page.sent('YTInitComplete').length, 0);
    await page.clock.advance(200);
    assert.equal(page.initReply().language, '');
    assert.equal(page.initReply().loaded, true);
  });

  test('loadData дольше 10 с: старт без облака, настоящий ответ приходит позже', async () => {
    let answer;
    const page = createPage({ load: () => new Promise(resolve => { answer = resolve; }) });
    await page.clock.advance(10100);
    assert.deepEqual([page.initReply().loaded, page.initReply().error], [false, 'TIMEOUT']);
    answer('LATE');
    await settle();
    assert.deepEqual(JSON.parse(page.sent('YTLoadComplete')[0]), { ok: true, data: 'LATE', error: '' });
    assert.ok(page.calls.indexOf('YTInitComplete') < page.calls.indexOf('YTLoadComplete'));
  });

  test('вне YouTube SDK не вызывается, сохранения лежат в localStorage', async () => {
    const page = await readyPage({ inEnv: false, search: '?lang=ru' });
    page.call('YG2YT_SaveData', 'LOCAL', 0);
    page.call('YG2YT_LoadData');
    await settle();
    assert.equal(page.initReply().language, 'ru');
    assert.equal(JSON.parse(page.sent('YTLoadComplete')[0]).data, 'LOCAL');
    assert.equal(page.count('loadData') + page.count('saveData'), 0);
  });

  test('SDK не загрузился - старт в локальном режиме', async () => {
    const reply = (await readyPage({ sdkLoaded: false })).initReply();
    assert.deepEqual([reply.sdkLoaded, reply.inEnv, reply.loaded], [false, false, true]);
  });

  for (const storage of ['null', 'denied'])
    test(`localStorage страницы: ${storage} - ключи YG2 живут в памяти`, async () => {
      const page = await readyPage({ storage });
      page.context.localStorage.setItem('langYG', 'ru');
      assert.equal(page.context.localStorage.getItem('langYG'), 'ru');
      assert.equal(page.context.localStorage.getItem('other'), null);
      assert.deepEqual(page.logs.error, []);
    });
});

describe('Сохранения', () => {
  test('до успешного loadData saveData не вызывается', async () => {
    const page = await readyPage({ load: refuse('API_UNAVAILABLE') });
    assert.deepEqual([page.initReply().loaded, page.initReply().error], [false, 'API_UNAVAILABLE']);
    page.call('YG2YT_SaveData', 'A', 0);
    page.call('YG2YT_SaveData', 'B', 1);
    await settle();
    assert.equal(page.count('saveData'), 0);
    assert.ok(page.sent('YTSaveComplete').every(error => error === 'LOAD_NOT_COMPLETED'));
  });

  test('запросы идут по одному, из ожидающих уходит только последний', async () => {
    const page = await readyPage();
    for (const data of ['A', 'B', 'C']) page.call('YG2YT_SaveData', data, 0);
    await settle();
    assert.deepEqual(page.saves.map(save => save.data), ['A']);
    page.saves[0].resolve();
    await settle();
    assert.deepEqual(page.saves.map(save => save.data), ['A', 'C']);
    page.saves[1].resolve();
    await settle();
    assert.deepEqual(page.sent('YTSaveComplete'), ['', '']);
  });

  test('immediate (onPause) не ждёт предыдущий запрос и отменяет более старые данные', async () => {
    const page = await readyPage();
    page.call('YG2YT_SaveData', 'A', 0);
    page.call('YG2YT_SaveData', 'OLD', 0);
    page.call('YG2YT_SaveData', 'PAUSE', 1);
    assert.deepEqual(page.saves.map(save => save.data), ['A', 'PAUSE']);
    page.saves.forEach(save => save.resolve());
    await settle();
    assert.equal(page.saves.length, 2);
  });

  test('отказ доходит до C#, следующий запрос уходит', async () => {
    const page = await readyPage();
    page.call('YG2YT_SaveData', 'A', 0);
    page.call('YG2YT_SaveData', 'B', 0);
    page.saves[0].reject({ errorType: 'SIZE_LIMIT_EXCEEDED' });
    await settle();
    assert.deepEqual(page.sent('YTSaveComplete'), ['SIZE_LIMIT_EXCEEDED']);
    assert.equal(page.saves[1].data, 'B');
    assert.equal(page.logs.error.length, 1);
  });

  test('временный отказ API_UNAVAILABLE - предупреждение, а не ошибка консоли', async () => {
    const page = await readyPage();
    page.call('YG2YT_SaveData', 'A', 0);
    page.saves[0].reject({ errorType: 'API_UNAVAILABLE' });
    await settle();
    assert.deepEqual(page.logs.error, []);
    assert.equal(page.logs.warn.length, 1);
  });

  test('битые символы UTF-16 исправляются, а не ломают запрос', async () => {
    const page = await readyPage();
    page.call('YG2YT_SaveData', 'a\ud800b', 0);
    assert.equal(page.saves[0].data, 'a\ufffdb');
  });
});

describe('Пауза', () => {
  test('C# узнаёт о паузе и сохраняет до остановки цикла', async () => {
    const page = await readyPage();
    const send = page.context.Module.SendMessage;
    page.context.Module.SendMessage = (receiver, method, value) => {
      send(receiver, method, value);
      if (method === 'YTPause') page.call('YG2YT_SaveData', 'PAUSE', 1);
    };
    page.host.pause();
    assert.deepEqual(page.calls.slice(-3), ['YTPause', 'saveData', 'pauseLoop']);
  });

  test('повторные onPause и onResume не удваиваются', async () => {
    const page = await readyPage();
    page.host.resume();
    page.host.pause(); page.host.pause();
    page.host.resume(); page.host.resume();
    assert.deepEqual([page.count('pauseLoop'), page.count('resumeLoop')], [1, 1]);
    assert.deepEqual([page.count('YTPause'), page.count('YTResume')], [1, 1]);
  });

  test('кадры на паузе копятся и выполняются после onResume, отменённый - нет', async () => {
    const page = await readyPage();
    const drawn = [];
    page.host.pause();
    page.window.requestAnimationFrame(() => drawn.push('kept'));
    page.window.cancelAnimationFrame(page.window.requestAnimationFrame(() => drawn.push('cancelled')));
    assert.equal(page.frame(), 0);
    page.host.resume();
    page.frame();
    assert.deepEqual(drawn, ['kept']);
  });

  test('фоновый таймер Unity на паузе не рисует, таймеры страницы работают', async () => {
    const page = await readyPage();
    let unity = 0, sdk = 0;
    page.context._emscripten_set_interval(() => unity++, 1000);
    page.window.setInterval(() => sdk++, 1000);
    await page.clock.advance(1000);
    page.host.pause();
    await page.clock.advance(3000);
    assert.deepEqual([unity, sdk], [1, 4]);
    page.host.resume();
    await page.clock.advance(1000);
    assert.equal(unity, 2);
  });

  test('ytPauseMainLoop выключен: цикл не останавливается, C# паузу получает', async () => {
    const page = await readyPage({ pauseMainLoop: false });
    page.host.pause();
    assert.equal(page.count('pauseLoop'), 0);
    assert.equal(page.count('YTPause'), 1);
  });
});

describe('Звук', () => {
  test('звук Unity идёт через громкость моста, mute ставит 0', async () => {
    const page = await readyPage();
    const audio = page.createAudio();
    assert.equal(audio.destination.target.name, 'speakers');
    assert.equal(audio.destination.gain.value, 1);
    page.host.audio(false);
    assert.equal(audio.destination.gain.value, 0);
    assert.equal(audio.state, 'running');
    page.host.audio(true);
    assert.equal(audio.destination.gain.value, 1);
    assert.deepEqual(page.sent('YTAudioChanged'), ['0', '1']);
  });

  test('звук выключен в YouTube ещё до запуска - игра стартует без звука', async () => {
    const page = await readyPage({ audio: false });
    assert.equal(page.createAudio().destination.gain.value, 0);
    assert.equal(page.initReply().audio, false);
  });

  test('на паузе контекст остановлен, и Unity его не возобновит', async () => {
    const page = await readyPage();
    const audio = page.createAudio();
    page.host.pause();
    await audio.resume();
    assert.equal(audio.state, 'suspended');
    page.host.resume();
    assert.equal(audio.state, 'running');
  });

  test('onResume не включает звук, выключенный в YouTube', async () => {
    const page = await readyPage();
    const audio = page.createAudio();
    page.host.pause();
    page.host.audio(false);
    page.host.resume();
    assert.equal(audio.destination.gain.value, 0);
  });
});

describe('gameReady', () => {
  test('уходит при первом нажатии и только один раз', async () => {
    const page = await readyPage();
    page.call('YG2YT_GameReady', 1, 0);
    await page.clock.advance(60000);
    assert.equal(page.count('gameReady'), 0);
    page.input(); page.input();
    page.call('YG2YT_GameReady', 0, 0);
    assert.equal(page.count('gameReady'), 1);
    assert.equal(page.count('firstFrameReady'), 1);
    assert.equal(page.count('YTGameReadySent'), 1);
    assert.ok(page.calls.indexOf('firstFrameReady') < page.calls.indexOf('gameReady'));
  });

  test('нажатия на экране загрузки и на паузе не считаются', async () => {
    const page = await readyPage();
    page.cover.shown = true;
    page.call('YG2YT_GameReady', 1, 0);
    page.input();
    page.cover.shown = false;
    page.host.pause();
    page.input();
    assert.equal(page.count('gameReady'), 0);
    page.host.resume();
    page.input('keydown');
    assert.equal(page.count('gameReady'), 1);
  });

  test('без нажатия уходит по таймауту, экран загрузки в него не входит', async () => {
    const page = await readyPage();
    page.cover.shown = true;
    page.call('YG2YT_GameReady', 1, 0.5);
    await page.clock.advance(5000);
    assert.equal(page.count('gameReady'), 0);
    page.cover.shown = false;
    await page.clock.advance(500);
    assert.equal(page.count('gameReady'), 1);
  });
});

describe('Реклама', () => {
  test('interstitial: успех и отказ', async () => {
    const page = await readyPage();
    page.call('YG2YT_RequestInterstitial');
    page.interstitials[0].resolve();
    await settle();
    page.call('YG2YT_RequestInterstitial');
    page.interstitials[1].reject({ errorType: 'API_UNAVAILABLE' });
    await settle();
    assert.deepEqual(page.sent('YTInterstitialComplete'), ['', 'API_UNAVAILABLE']);
  });

  test('rewarded: награда только при true', async () => {
    const page = await readyPage();
    page.input();
    for (const [i, earned] of [true, false, undefined].entries()) {
      page.call('YG2YT_RequestRewarded', 'coins');
      page.rewarded[i].resolve(earned);
      await settle();
    }
    page.call('YG2YT_RequestRewarded', 'coins');
    page.rewarded[3].reject(undefined);
    await settle();
    assert.deepEqual(page.sent('YTRewardedComplete'), ['1', '0', '0', 'UNKNOWN']);
    assert.equal(page.rewarded[0].data, 'coins');
    assert.deepEqual(page.logs.warn, []);
  });

  test('rewarded без недавнего нажатия игрока - предупреждение', async () => {
    const page = await readyPage();
    page.input('pointerdown', false);
    page.call('YG2YT_RequestRewarded', 'coins');
    assert.equal(page.logs.warn.length, 1);
  });

  test('вне YouTube реклама сразу отклоняется', async () => {
    const page = await readyPage({ inEnv: false });
    page.call('YG2YT_RequestInterstitial');
    page.call('YG2YT_RequestRewarded', 'coins');
    assert.deepEqual(page.sent('YTInterstitialComplete'), ['NOT_IN_PLAYABLES_ENV']);
    assert.deepEqual(page.sent('YTRewardedComplete'), ['NOT_IN_PLAYABLES_ENV']);
  });

  test('SDK бросил исключение вместо промиса - C# всё равно получает ответ', async () => {
    const page = await readyPage();
    page.context.ytgame.ads = {};
    page.call('YG2YT_RequestInterstitial');
    page.call('YG2YT_RequestRewarded', 'coins');
    assert.equal(page.sent('YTInterstitialComplete').length, 1);
    assert.equal(page.sent('YTRewardedComplete').length, 1);
    assert.notEqual(page.sent('YTRewardedComplete')[0], '1');
  });
});

describe('Требования YouTube', () => {
  test('внешние ссылки внутри YouTube не открываются, вне - открываются', async () => {
    const inside = await readyPage();
    assert.equal(inside.window.open('https://example.com'), null);
    assert.deepEqual(inside.opened, []);
    const outside = await readyPage({ inEnv: false });
    outside.window.open('https://example.com');
    assert.equal(outside.opened.length, 1);
  });

  test('ключи ядра YG2 не попадают в localStorage страницы', async () => {
    const page = createPage({ init: false });
    page.pageStorage.setItem('langYG', 'old');
    page.call('YG2YT_IsolateLocalStorage');
    const storage = page.context.localStorage;
    assert.equal(storage.getItem('langYG'), null);
    storage.setItem('langYG', 'ru');
    storage.setItem('own', '1');
    assert.equal(storage.getItem('langYG'), 'ru');
    assert.equal(storage.getItem('own'), '1');
  });
});
