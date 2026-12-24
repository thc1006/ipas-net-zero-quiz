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
  default: { plugins: unknown[]; build: { modulePreload?: unknown } };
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
    const budget = Math.ceil(bytes(source) / 20); // 跟著題庫大小走：換一份小題庫也切得出很多片
    const { head, shards } = splitBank(source, budget);
    expect(JSON.stringify(reassemble(head, shards))).toBe(JSON.stringify(source));
    expect(shards.length).toBeGreaterThan(1);
    const itemsOf = shards.map((shard) => Object.values(shard).flat());
    const sizeOf = (items: unknown[]) => items.reduce<number>((sum, item) => sum + bytes(item) + 1, 0);
    for (const [i, items] of itemsOf.entries()) {
      if (items.length > 1) expect(sizeOf(items)).toBeLessThanOrEqual(budget);
      // 也要裝滿：放得下下一片的第一題就不該換片（每題一片的話，這裡會紅）
      if (i < itemsOf.length - 1) expect(sizeOf([...items, itemsOf[i + 1][0]])).toBeGreaterThan(budget);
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

  it('正式 build 掛著切片與兩道出貨檢查，檢查在 build 時執行', () => {
    const plugins = config.plugins.flat() as { name: string; apply?: unknown }[];
    expect(plugins.map((plugin) => plugin.name)).toContain('main-bank-shards');
    for (const name of ['bundle-contents', 'crawler-file-size']) {
      expect(plugins.find((plugin) => plugin.name === name)?.apply, name).toBe('build');
    }
  });

  it('不注入 modulepreload polyfill：舊瀏覽器上它讓每一片下載兩次', () => {
    expect(config.build.modulePreload).toEqual({ polyfill: false });
  });

  it('上限是 1,900,000：Googlebot 的 2 MB 取十進位，再留給回應標頭。調高就是放寬這道檢查', () => {
    expect(CRAWLER_FILE_LIMIT).toBe(1_900_000);
  });

  it('剛好在上限放行，多一個 byte 擋下：JS、CSS、HTML、JSON、mjs', () => {
    for (const name of ['a.js', 'a.css', 'a.html', 'a.json', 'a.mjs']) {
      run({ [name]: CRAWLER_FILE_LIMIT });
      expect(() => run({ [name]: CRAWLER_FILE_LIMIT + 1 }), name).toThrow(/Googlebot/);
    }
  });

  it('public/ 不經過打包也要看', () => {
    expect(() => run({}, { 'big.js': CRAWLER_FILE_LIMIT + 1 })).toThrow(/big\.js/);
  });

  it('sourcemap、圖片、字型、PDF 不量', () => {
    for (const name of ['a.js.map', 'a.png', 'a.woff2', 'a.pdf']) run({ [name]: CRAWLER_FILE_LIMIT + 1 });
  });

  it('沒有入口 chunk 就擋下（不空轉）', () => {
    expect(() => run({}, {}, false)).toThrow(/沒有量到入口 chunk/);
  });
});
