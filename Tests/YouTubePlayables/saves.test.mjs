// Сохранения на C#: файлы платформы компилируются с имитацией Unity (saves/Stubs.cs) компилятором из Unity.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { platform } from './harness.mjs';

const SOURCES = ['YT_SaveData.cs', 'YT_BasicAPI.cs', 'YT_GameAPI.cs', 'Modules/Storage/Storage_ytPlatform.cs'];
const HUB = 'C:/Program Files/Unity/Hub/Editor';

/** Папка Editor/Data: UNITY_DATA или любая версия из Unity Hub. */
function findUnity() {
  const installed = fs.existsSync(HUB) ? fs.readdirSync(HUB).sort().reverse().map(v => `${HUB}/${v}/Editor/Data`) : [];
  return [process.env.UNITY_DATA, ...installed].find(data => data &&
    fs.existsSync(`${data}/DotNetSdkRoslyn/csc.dll`) && fs.existsSync(`${data}/NetCoreRuntime/dotnet.exe`));
}

function run(unity) {
  const dotnet = `${unity}/NetCoreRuntime/dotnet.exe`;
  const shared = `${unity}/NetCoreRuntime/shared/Microsoft.NETCore.App`;
  const version = fs.readdirSync(shared)[0];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'yg2yt-saves-'));
  const execute = (...args) => {
    const result = spawnSync(dotnet, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (result.status !== 0) throw new Error(result.error?.message ?? result.stdout + result.stderr);
    return result.stdout;
  };

  try {
    const files = SOURCES.map(name => {
      const file = path.join(temp, path.basename(name));
      fs.writeFileSync(file, platform.get('Scripts/' + name));
      return file;
    });
    for (const name of ['Stubs.cs', 'SaveTests.cs']) files.push(fileURLToPath(new URL('saves/' + name, import.meta.url)));

    // UNITY_EDITOR - ради ResetStatic: так платформа сбрасывает статические поля между запусками
    const dll = path.join(temp, 'saves.dll');
    const references = fs.readdirSync(`${shared}/${version}`)
      .filter(name => /^(System\..*|System|mscorlib|netstandard|Microsoft\..*)\.dll$/.test(name) && !/Native/.test(name))
      .map(name => `-r:"${shared}/${version}/${name}"`);
    fs.writeFileSync(path.join(temp, 'saves.rsp'), ['-nologo', '-nostdlib', '-langversion:9', '-nowarn:0649,0169,0414',
      '-define:YouTubePlayablesPlatform_yg;Storage_yg;UNITY_EDITOR', `-out:"${dll}"`, ...references, ...files.map(f => `"${f}"`)].join('\n'));
    fs.writeFileSync(path.join(temp, 'saves.runtimeconfig.json'),
      JSON.stringify({ runtimeOptions: { tfm: 'net6.0', framework: { name: 'Microsoft.NETCore.App', version } } }));

    execute(`${unity}/DotNetSdkRoslyn/csc.dll`, '-noconfig', '@' + path.join(temp, 'saves.rsp'));
    return JSON.parse(execute(dll));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const unity = findUnity();

if (!unity)
  test('Сохранения (C#)', { skip: 'не найден Unity: укажите папку Editor/Data в UNITY_DATA' }, () => {});
else
  describe('Сохранения (C#)', () => {
    let results = [];
    try { results = run(unity); }
    catch (error) { test('компиляция и запуск', () => { throw error; }); return; }
    test('сценарии выполнились', () => assert.ok(results.length > 0));
    for (const { name, error } of results) test(name, () => assert.equal(error, ''));
  });
