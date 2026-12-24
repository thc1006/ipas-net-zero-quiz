// 主題庫切片出貨（vite.config.ts 的 mainBankShards）與出貨檔案的大小上限（crawlerFileSize）。
//
// 這裡 import 的 'virtual:main-bank' 走的是和正式 build 同一個 plugin（vitest.config.ts 掛的），拿它跟磁碟上的
// 原始檔比：少一片、順序錯、欄位掉了都會紅。build 那一邊另有 bundleContents 對照算繪出來的程式碼。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import shipped from 'virtual:main-bank';

// 路徑不寫成字面值的原因見 bundle-contents.test.ts
const { splitBank, crawlerFileSize, CRAWLER_FILE_LIMIT, default: config } = (await import(
  /* @vite-ignore */ '../vite.config.ts' as string
)) as {
  splitBank: (
    bank: Record<string, unknown>,
    budget: number
  ) => { head: Record<string, unknown>; shards: Record<string, unknown[]>[] };
  crawlerFileSize: (publicDir?: string) => unknown;
  CRAWLER_FILE_LIMIT: number;
  default: { plugins: unknown[] };
};

const source = JSON.parse(readFileSync(resolve(__dirname, 'data/integrated_dataset.json'), 'utf-8')) as Record<
  string,
  unknown
>;

function reassemble(head: Record<string, unknown>, shards: Record<string, unknown[]>[]) {
  const bank: Record<string, unknown> = { ...head };
  for (const shard of shards) {
    for (const [key, items] of Object.entries(shard)) bank[key] = (bank[key] as unknown[]).concat(items);
  }
  return bank;
}

describe('virtual:main-bank', () => {
  it('與 integrated_dataset.json 逐欄相同，欄位順序也相同', () => {
    expect(JSON.stringify(shipped)).toBe(JSON.stringify(source));
  });
});

describe('splitBank', () => {
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

  it('切得很細也能原樣接回來，每一片不超過預算（單一題超過預算時自成一片）', () => {
    const budget = 20_000;
    const { head, shards } = splitBank(source, budget);
    expect(JSON.stringify(reassemble(head, shards))).toBe(JSON.stringify(source));
    expect(shards.length).toBeGreaterThan(10);
    for (const shard of shards) {
      const items = Object.values(shard).flat();
      if (items.length > 1) expect(items.reduce<number>((sum, item) => sum + bytes(item) + 1, 0)).toBeLessThanOrEqual(budget);
    }
  });

  it('空陣列、非陣列欄位、超過預算的單一題', () => {
    const bank = { meta: { a: 1 }, empty: [], items: [{ q: 'x'.repeat(50) }, { q: 'y' }] };
    const { head, shards } = splitBank(bank, 10);
    expect(head).toEqual({ meta: { a: 1 }, empty: [], items: [] });
    expect(shards).toEqual([{ items: [bank.items[0]] }, { items: [bank.items[1]] }]);
    expect(JSON.stringify(reassemble(head, shards))).toBe(JSON.stringify(bank));
  });
});

describe('crawler-file-size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crawler-size-'));
  afterAll(() => rmSync(dir, { recursive: true }));

  function run(files: Record<string, number>, publicFiles: Record<string, number> = {}, entry = true): void {
    const out = mkdtempSync(join(dir, 'out-'));
    const publicDir = mkdtempSync(join(dir, 'public-'));
    for (const [name, size] of Object.entries(publicFiles)) writeFileSync(join(publicDir, name), 'a'.repeat(size));
    const bundle: Record<string, unknown> = {};
    for (const [name, size] of Object.entries({ 'entry.js': 1, ...files })) {
      writeFileSync(join(out, name), 'a'.repeat(size));
      bundle[name] = { type: 'chunk', fileName: name, isEntry: entry && name === 'entry.js' };
    }
    const plugin = crawlerFileSize(publicDir) as {
      writeBundle: (this: unknown, options: unknown, output: unknown) => void;
    };
    plugin.writeBundle.call(
      {
        error(message: string) {
          throw new Error(message);
        },
      },
      { dir: out },
      bundle
    );
  }

  it('正式 build 掛著切片與兩道出貨檢查', () => {
    const names = config.plugins.flat().map((plugin) => (plugin as { name: string }).name);
    expect(names).toEqual(expect.arrayContaining(['main-bank-shards', 'bundle-contents', 'crawler-file-size']));
  });

  it('上限低於 Googlebot 的 2 MB（取十進位）', () => {
    expect(CRAWLER_FILE_LIMIT).toBeLessThan(2_000_000);
  });

  it('剛好在上限放行，多一個 byte 擋下：JS、CSS、HTML', () => {
    for (const name of ['a.js', 'a.css', 'a.html']) {
      run({ [name]: CRAWLER_FILE_LIMIT });
      expect(() => run({ [name]: CRAWLER_FILE_LIMIT + 1 }), name).toThrow(/Googlebot/);
    }
  });

  it('public/ 不經過打包也要看', () => {
    expect(() => run({}, { 'big.js': CRAWLER_FILE_LIMIT + 1 })).toThrow(/big\.js/);
  });

  it('.map 爬蟲不抓，不看', () => {
    run({ 'a.js.map': CRAWLER_FILE_LIMIT + 1 });
  });

  it('沒有入口 chunk 就擋下（不空轉）', () => {
    expect(() => run({}, {}, false)).toThrow(/入口 chunk/);
  });
});
