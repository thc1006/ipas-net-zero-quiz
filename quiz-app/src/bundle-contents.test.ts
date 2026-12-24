// bundleContents 的負面測試：給它帶著 package.json 的產物，它要讓 build 失敗；乾淨的產物要放行。
//
// 這裡的 bundle 是假的，檔案是測試自己寫的，沒有經過 Vite 與 Rolldown。驗到的是檢查本身（看到這些檔案會不會紅），
// 驗不到 Vite 實際把 package.json 寫到哪裡：asset 有沒有進 bundle、worker 的產物長什麼樣、?inline 寫成什麼。
// 那要真的 build，升級 Vite 時要重新跑一次（?inline 的 CSS、JS 的 new URL、worker、index.html 各一種寫法）。
//
// 路徑不寫成字面值：vite.config.ts 屬於 tsconfig.node.json 的 composite 專案，直接 import 會是 TS6305。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const { bundleContents } = (await import(/* @vite-ignore */ '../vite.config.ts' as string)) as {
  bundleContents: (publicDir?: string) => unknown;
};

const root = resolve(__dirname, '..');
const pkg = readFileSync(join(root, 'package.json'));
const base64 = pkg.toString('base64');
const dir = mkdtempSync(join(tmpdir(), 'bundle-contents-'));
afterAll(() => rmSync(dir, { recursive: true }));

// 題庫那一半的檢查要看到練習池是一個 JSON.parse 字串、主題庫的各片接起來等於整份檔案，否則每一個案例都會紅在那裡
const moduleOf = (value: unknown) => ({ code: `export default JSON.parse(${JSON.stringify(JSON.stringify(value))})` });
const readData = (name: string) => JSON.parse(readFileSync(join(root, 'src/data', name), 'utf-8'));
const poolId = join(root, 'src/data/practice_pool.json');
const rawBankId = join(root, 'src/data/integrated_dataset.json');
const headId = '\0virtual:main-bank';
const shardId = (i: number) => `\0virtual:main-bank/${i}`;

const bank = readData('integrated_dataset.json') as { gist_items: unknown[]; our_unique_items: unknown[] };
const head = { ...bank, gist_items: [], our_unique_items: [] };
// 切成 count 片（超過 10 片時，照字串排序會把第 10 片排到第 2 片前面）
function shardsOf(count: number): Record<string, unknown[]>[] {
  const part = (items: unknown[], i: number) =>
    items.slice(Math.floor((items.length * i) / count), Math.floor((items.length * (i + 1)) / count));
  return Array.from({ length: count }, (_, i) => ({
    gist_items: part(bank.gist_items, i),
    our_unique_items: part(bank.our_unique_items, i),
  }));
}

function modulesWith(shards: unknown[], extra: Record<string, { code: string }> = {}): Record<string, { code: string }> {
  return {
    [poolId]: moduleOf(readData('practice_pool.json')),
    [headId]: moduleOf(head),
    // 倒著放：真的 build 裡 chunk 的順序不保證照編號，檢查要自己排
    ...Object.fromEntries(shards.map((shard, i) => [shardId(i), moduleOf(shard)]).reverse()),
    ...extra,
  };
}

const bankModules = modulesWith(shardsOf(3));
// 組裝好寫到磁碟上的那個 chunk：檢查會另開行程 import 它
const chunkOf = (value: unknown) => `export default JSON.parse(${JSON.stringify(JSON.stringify(value))})`;
const bankChunk = chunkOf(bank);

interface Output {
  body?: string | Buffer;
  type?: 'chunk' | 'asset';
  moduleIds?: string[];
  originalFileNames?: string[];
}

function write(base: string, fileName: string, body: string | Buffer): void {
  mkdirSync(dirname(join(base, fileName)), { recursive: true });
  writeFileSync(join(base, fileName), body);
}

function run(
  files: Record<string, Output>,
  publicFiles: Record<string, string> = {},
  modules: Record<string, { code: string }> = bankModules,
  publicLinks: Record<string, string> = {},
  shipped: string | null = bankChunk
): void {
  const publicDir = mkdtempSync(join(dir, 'public-'));
  for (const [name, body] of Object.entries(publicFiles)) write(publicDir, name, body);
  for (const [name, target] of Object.entries(publicLinks)) symlinkSync(target, join(publicDir, name));
  const bundle: Record<string, unknown> = {
    'entry.js': { type: 'chunk', fileName: 'entry.js', moduleIds: [], modules },
  };
  write(dir, 'entry.js', '');
  if (shipped !== null) {
    write(dir, 'main-bank.js', shipped);
    bundle['main-bank.js'] = { type: 'chunk', fileName: 'main-bank.js', moduleIds: [headId], modules: {} };
  }
  for (const [fileName, { body = '', type = 'asset', moduleIds = [], originalFileNames }] of Object.entries(files)) {
    write(dir, fileName, body);
    bundle[fileName] =
      type === 'chunk' ? { type, fileName, moduleIds, modules: {} } : { type, fileName, originalFileNames };
  }
  const plugin = bundleContents(publicDir) as {
    writeBundle: (this: unknown, options: unknown, output: unknown) => void;
  };
  const context = {
    error(message: string) {
      throw new Error(message);
    },
  };
  plugin.writeBundle.call(context, { dir }, bundle);
}

const leaks = (fileName: string, body: string, type?: 'chunk' | 'asset') =>
  expect(() => run({ [fileName]: { body, type } }), fileName).toThrow(/devDependencies/);
const dataUrl = `data:application/json;base64,${base64}`;

describe('bundle-contents', () => {
  it('乾淨的產物放行', () => {
    run(
      {
        'a.js': { body: 'console.log(1)', type: 'chunk' },
        'a.css': { body: '.a{}' },
        'index.html': { body: '<p>' },
      },
      { 'robots.txt': 'User-agent: *' }
    );
  });

  it('照路徑認：chunk 的模組、asset 的來源是 package.json', () => {
    expect(() => run({ 'p.js': { type: 'chunk', moduleIds: [join(root, 'package.json?raw')] } })).toThrow(/來自 package.json/);
    expect(() => run({ 'p.json': { originalFileNames: ['package.json'] } })).toThrow(/來自 package.json/);
  });

  it('明文：chunk 與 worker 的產物（對主 build 只是 asset）', () => {
    leaks('c.js', pkg.toString(), 'chunk');
    leaks('assets/worker.js', pkg.toString());
  });

  it('base64：chunk、worker 的產物、CSS、HTML', () => {
    leaks('c2.js', `x="${dataUrl}"`, 'chunk');
    leaks('assets/worker2.js', `x="${dataUrl}"`);
    leaks('assets/a.css', `.a{background:url(${dataUrl})}`);
    leaks('index2.html', `<img src="${dataUrl}">`);
  });

  it('base64 剛好 20 個字元（devDependencies 這個字本身）', () => {
    const encoded = Buffer.from('devDependencies').toString('base64');
    expect(encoded).toHaveLength(20);
    leaks('e.css', `.a{background:url(data:text/plain;base64,${encoded})}`);
  });

  it('public/ 不經過打包，bundle 裡沒有它，也要看（子目錄也算）', () => {
    expect(() => run({}, { 'package.json': pkg.toString() })).toThrow(/devDependencies/);
    expect(() => run({}, { 'nested/deep/p.txt': base64 })).toThrow(/devDependencies/);
  });

  // Vite 複製 public/ 時解開連結，dist 裡是真的檔案：ln -s ../package.json public/pk.json
  it('public/ 的 symlink：連到檔案、連到目錄都要跟進去', () => {
    const linked = mkdtempSync(join(dir, 'linked-'));
    write(linked, 'sub/p.json', pkg.toString());
    expect(() => run({}, {}, bankModules, { 'pk.json': join(root, 'package.json') })).toThrow(/devDependencies/);
    expect(() => run({}, {}, bankModules, { cfg: linked })).toThrow(/devDependencies/);
  });

  it('題庫不是整份以一個 JSON.parse 字串載入就擋下', () => {
    const id = poolId;
    const message = /practice_pool\.json 的模組不是/;
    expect(() => run({}, {}, { ...bankModules, [id]: { code: 'export default { items: [] }' } })).toThrow(message);
    expect(() => run({}, {}, { ...bankModules, [id]: { code: `export default JSON.parse('{"items":[]}')` } })).toThrow(message);
  });

  it('主題庫超過十片時照編號接，不是照字串排序', () => {
    run({}, {}, modulesWith(shardsOf(12)));
  });

  // 一案一個測試：每次檢查都讀整份題庫、另開行程，好幾次塞在同一個測試裡，全套平行跑時會超過 5 秒
  const three = shardsOf(3);
  const altered = structuredClone(three);
  ((altered[2].our_unique_items[0] ?? altered[2].gist_items[0]) as { question: string }).question += '。';
  const reversed = (value: object) => Object.fromEntries(Object.entries(value).reverse());
  const withHead = (value: unknown) => ({ ...bankModules, [headId]: moduleOf(value) });

  it.each([
    ['少一片', modulesWith(three.slice(0, 2))],
    ['片的順序不同', modulesWith([three[1], three[0], three[2]])],
    ['一題的內容不同', modulesWith(altered)],
    ['meta 不同', withHead({ ...head, meta: {} })],
    ['欄位順序不同', withHead(reversed(head))],
    ['沒有 head', Object.fromEntries(Object.entries(bankModules).filter(([id]) => id !== headId))],
    ['片不是 JSON.parse', { ...bankModules, [shardId(0)]: { code: `export default ${JSON.stringify(three[0])}` } }],
  ])('主題庫沒有整份以 JSON.parse 出貨就擋下：%s', (_, modules) => {
    expect(() => run({}, {}, modules)).toThrow(/integrated_dataset\.json 沒有整份以 JSON\.parse 出貨/);
  });

  const shorter = { ...bank, our_unique_items: bank.our_unique_items.slice(1), gist_items: bank.gist_items.slice(1) };
  it.each([
    ['少題', chunkOf(shorter)],
    ['欄位順序不同', chunkOf(reversed(bank))],
    ['meta 不同', chunkOf({ ...bank, meta: {} })],
    ['匯出不只一個', `${bankChunk};export const extra = 1`],
    ['找不到 chunk', null],
  ])('寫出來的主題庫 chunk 匯出的值與檔案不同就擋下：%s', (_, shipped) => {
    expect(() => run({}, {}, bankModules, {}, shipped)).toThrow(/出貨的主題庫與 src\/data\/integrated_dataset\.json 不同/);
  });

  it('寫出來的主題庫 chunk 不能單獨 import 就擋下', () => {
    expect(() => run({}, {}, bankModules, {}, 'document.title; export default 1')).toThrow(/無法單獨 import/);
  });

  it('主題庫的原始 JSON 模組被打包進去就擋下', () => {
    const extra = { [rawBankId]: moduleOf(bank) };
    expect(() => run({}, {}, modulesWith(shardsOf(3), extra))).toThrow(/整份被打包進去了/);
  });

  it('.map 不看：sourcesContent 是原始碼，data/app-meta.ts 的註解就寫著這個字', () => {
    run({ 'a.js.map': { body: 'devDependencies' } });
  });

  it('二進位的 asset 不會誤判', () => {
    run({ 'f.woff2': { body: Buffer.from(Array.from({ length: 65536 }, (_, i) => (i * 131) & 255)) } });
  });

  // 7 MiB：{20,} 這種靠回溯的比對在單一字串超過約 5 MiB 時 RangeError
  it('很長的單一字串不會讓檢查本身出錯', () => {
    const long = 7 * 1024 * 1024;
    run({ 'big.js': { body: `x="${'A'.repeat(long)}"` } });
    run({ 'wide.js': { body: `x="${'測'.repeat(long / 3)}"` } });
    leaks('big-leak.js', `x="${'A'.repeat(long)}${base64}"`);
  }, 30_000);
});
