// Автотесты YouTubePlayables лежат в самой платформе (Editor/Tests). Здесь они запускаются для пакета из этого
// репозитория: .unitypackage распаковывается во временную папку. YG2YT_SOURCE - другой пакет или папка платформы.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLATFORM = 'Assets/PluginYourGames/Platforms/YouTubePlayables/';
const PACKAGE = fileURLToPath(new URL('../../Platforms/Ytgames/YtgamesPlatformForYG2.unitypackage', import.meta.url));
const TESTS = ['bridge.test.mjs', 'saves.test.mjs'];

// .unitypackage - tar.gz: <guid>/pathname, <guid>/asset
function unpack(file, target) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const field = (at, size) => tar.toString('utf8', at, at + size).replace(/\0.*$/s, '').trim();
  const entries = new Map();
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(field(at + 124, 12) || '0', 8);
    entries.set(field(at, 100).replace(/^\.\//, ''), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  for (const [name, data] of entries) {
    const asset = name.endsWith('/pathname') && entries.get(name.replace(/pathname$/, 'asset'));
    const asked = data.toString('utf8').split('\n')[0].trim();
    if (!asset || !asked.startsWith(PLATFORM) || asked.includes('..')) continue;
    const out = path.join(target, asked.slice(PLATFORM.length));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, asset);
  }
}

const source = path.resolve(process.env.YG2YT_SOURCE || PACKAGE);
let platform = source;
if (!fs.statSync(source).isDirectory()) {
  platform = fs.mkdtempSync(path.join(os.tmpdir(), 'yg2yt-package-'));
  process.on('exit', () => fs.rmSync(platform, { recursive: true, force: true }));
  unpack(source, platform);
}
delete process.env.YG2YT_SOURCE; // тесты проверяют платформу, в которой лежат

for (const name of TESTS) {
  const file = path.join(platform, 'Editor/Tests', name);
  if (!fs.existsSync(file)) throw new Error(`В платформе нет Editor/Tests/${name}: тесты входят в неё с версии 1.9.11`);
  await import(pathToFileURL(file));
}
