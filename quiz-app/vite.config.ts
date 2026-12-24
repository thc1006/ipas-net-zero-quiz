import { defineConfig, type Plugin, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { parse } from 'acorn'
import { execFileSync } from 'child_process'
import { resolve } from 'path'
import { pathToFileURL } from 'url'
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'fs'

/**
 * 平台識別（名稱、網址、SEO 文案）只有一份：repo 根目錄的 platform.config.json。
 *
 * 為什麼要這樣：這個專案的目標之一是「別人換上自己的題庫、改個名稱，就變成另一個考古題
 * 平台」。原本平台名稱散在 index.html 的 title／og／twitter／canonical／keywords、
 * vite 的 base、以及 package.json —— 共 28 處硬編，改名等於全域搜尋取代，而且沒有任何東西
 * 守它們一致。現在 index.html 只寫 %PLATFORM_*% 佔位符，build 時由這裡替換，
 * 並有 gate 釘住「index.html 不得再出現硬編的平台名稱」。
 */
const platform = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '..', 'platform.config.json'), 'utf-8')
) as Record<string, string>

const PACKAGE_JSON = resolve(import.meta.dirname, 'package.json')
const pkg = JSON.parse(readFileSync(PACKAGE_JSON, 'utf-8')) as {
  version: string
  repository: { url: string }
}

/**
 * vite 與 vitest 共用的設定（vitest.config.ts import 這一份）：兩邊各寫一次時，正式 build 那一份寫錯，單元測試
 * 照樣全綠（審查實測：對調兩個值，lint、單元測試、build、E2E 全過）。
 * - define：執行期只用到 package.json 的版本與 repo 網址（回報問題與討論區的連結都由它組出來，見
 *   src/utils/feedback-url.ts），build 時注入成常數（src/vite-env.d.ts 宣告）。
 *   src 裡 import package.json 的話，Vite 8（Rolldown）不會只留用到的欄位，scripts、devDependencies、
 *   packageManager 都會進首頁的 chunk（bundleContents 擋下）。
 * - json：namedExports 開著時，Rolldown 把 JSON 寫成物件字面值（連 stringify: true 也一樣）；關掉之後整份 JSON
 *   是一個 JSON.parse 字串，冷載入時解析得比較快（2026-10 實測見 PR #146）。src 只用 default import 讀 JSON；
 *   測試也用同一個設定，動態 import 之後讀具名屬性這種寫法在單元測試就會壞，不會只在正式站壞。
 */
export const shared = {
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __REPO_URL__: JSON.stringify(pkg.repository.url.replace(/\.git$/, '')),
  },
  json: { namedExports: false },
} satisfies UserConfig

const MAIN_BANK = resolve(import.meta.dirname, 'src', 'data', 'integrated_dataset.json')
/** app 匯入主題庫用的模組名；`virtual:main-bank/<n>` 是第 n 片 */
const BANK_MODULE = 'virtual:main-bank'
/** 一片最多幾個 bytes（未壓縮的 JSON）。離 CRAWLER_FILE_LIMIT 遠一點，片數隨題庫成長自動增加 */
const BANK_SHARD_BYTES = 1_000_000

/**
 * Googlebot 抓每個檔案只取前 2 MB（未壓縮），渲染時抓的 JS 也一樣
 * （https://developers.google.com/search/docs/crawling-indexing/googlebot；回應標頭也算在內，見
 * https://developers.google.com/search/blog/2026/03/crawler-blog-post）。超過的部分丟掉之後的 JS 是語法錯誤，
 * React 不會掛載。2026-12 以 Playwright 模擬：主程式 2.9 MB，截到 2,000,000 bytes 時 #root 一個字都沒有。
 * Google 索引時是否真的如此，沒有用 Search Console 確認過。
 * 兩頁都沒寫「2 MB」是多少 bytes，取較小的 2,000,000，再留一點餘裕給標頭。
 */
export const CRAWLER_FILE_LIMIT = 1_900_000

/** 主題庫照順序切片：頂層的陣列欄位逐題分配，其他欄位（meta）留在 head；head 保住欄位順序 */
export function splitBank(bank: Record<string, unknown>, budget: number) {
  const head: Record<string, unknown> = {}
  const shards: Record<string, unknown[]>[] = []
  let size = budget // 第一題就開第一片
  for (const [key, value] of Object.entries(bank)) {
    if (!Array.isArray(value)) {
      head[key] = value
      continue
    }
    head[key] = [] // 組回來時換成各片接起來的陣列
    for (const item of value) {
      const bytes = Buffer.byteLength(JSON.stringify(item)) + 1
      if (size + bytes > budget) {
        shards.push({})
        size = 0
      }
      ;(shards[shards.length - 1][key] ??= []).push(item)
      size += bytes
    }
  }
  return { head, shards }
}

const asJsonParse = (value: unknown) => `JSON.parse(${JSON.stringify(JSON.stringify(value))})`

/**
 * 主題庫在出貨時切成好幾個 chunk：整份是一個模組的話沒有辦法分檔，主程式會超過 CRAWLER_FILE_LIMIT。
 * 原始檔不動（tools/ 與資料層 gate 直接讀它）；app 一律 import 'virtual:main-bank'，不要直接 import 那份 JSON。
 * vitest 也掛這個 plugin，單元測試用到的就是組回來的那一份（src/main-bank-shards.test.ts 對照原始檔）。
 */
export function mainBankShards(shardBytes = BANK_SHARD_BYTES): Plugin {
  return {
    name: 'main-bank-shards',
    resolveId(id) {
      if (id === BANK_MODULE || id.startsWith(`${BANK_MODULE}/`)) return `\0${id}`
      return undefined
    },
    load(id) {
      if (id !== `\0${BANK_MODULE}` && !id.startsWith(`\0${BANK_MODULE}/`)) return undefined
      this.addWatchFile(MAIN_BANK)
      const { head, shards } = splitBank(JSON.parse(readFileSync(MAIN_BANK, 'utf-8')), shardBytes)
      if (id !== `\0${BANK_MODULE}`) return `export default ${asJsonParse(shards[Number(id.split('/').pop())])}`
      const arrays = Object.keys(head).filter((key) => Array.isArray(head[key]))
      return [
        ...shards.map((_, i) => `import s${i} from '${BANK_MODULE}/${i}'`),
        `const bank = ${asJsonParse(head)}`,
        ...arrays.map((key) => {
          const parts = shards.map((_, i) => `...(s${i}[${JSON.stringify(key)}] || [])`)
          return `bank[${JSON.stringify(key)}] = [${parts.join(', ')}]`
        }),
        'export default bank',
      ].join('\n')
    },
  }
}

/** 不量的副檔名：sourcemap 爬蟲不抓；圖片、字型、影音截掉不影響頁面文字；PDF 的上限是 64 MB */
const NOT_SIZE_CHECKED = /\.(map|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|pdf)$/i

/**
 * 出貨的每一個檔案都要在 CRAWLER_FILE_LIMIT 以下（原因見那裡；不量的只有 NOT_SIZE_CHECKED）。渲染時抓的
 * JSON、.mjs 一樣受限，所以不是只量 JS、CSS、HTML。看的是寫到磁碟上的大小；public/ 原樣複製、不在 bundle 裡，
 * 也一起看。
 */
export function crawlerFileSize(publicDir = resolve(import.meta.dirname, 'public')): Plugin {
  return {
    name: 'crawler-file-size',
    apply: 'build',
    writeBundle(options, bundle) {
      const dir = options.dir ?? resolve(import.meta.dirname, 'dist')
      const written = Object.values(bundle).map((file) => resolve(dir, file.fileName))
      const copied = readdirSync(publicDir, { recursive: true, withFileTypes: true })
        .map((entry) => resolve(entry.parentPath, entry.name))
        .filter((path) => statSync(path).isFile())
      const measured = new Set<string>()
      for (const path of [...written, ...copied]) {
        if (NOT_SIZE_CHECKED.test(path)) continue
        measured.add(path)
        const { size } = statSync(path)
        if (size > CRAWLER_FILE_LIMIT) {
          this.error(`${path} 有 ${size} bytes，超過 ${CRAWLER_FILE_LIMIT}：Googlebot 只抓前 2 MB，其餘丟掉`)
        }
      }
      // 不能空轉：入口 chunk 沒有量到，代表沒有看到該看的東西
      const entries = Object.values(bundle).filter((file) => file.type === 'chunk' && file.isEntry)
      if (!entries.some((file) => measured.has(resolve(dir, file.fileName)))) {
        this.error('crawler-file-size 沒有量到入口 chunk')
      }
    },
  }
}

/** 把 %PLATFORM_X% 換成 platform.config.json 的值；打錯字硬失敗，不留在產出裡 */
function injectPlatform(text: string, where: string): string {
  return text.replace(/%PLATFORM_([A-Z_]+)%/g, (whole, key: string) => {
    const camel = key.toLowerCase().replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase())
    const value = platform[camel]
    if (value === undefined) {
      throw new Error(`${where} 用了 ${whole}，但 platform.config.json 沒有 "${camel}" 這個欄位`)
    }
    return value
  })
}

/**
 * index.html 與 public/ 的文字資產都要注入。
 *
 * 為什麼 public/ 也要：`public/` 是 Vite **原樣複製**的，而 robots.txt、sitemap.xml、
 * llms.txt 都寫著部署網址。只處理 index.html 的話，「改名稱只要改一個檔」就是假的 ——
 * 換平台的人會漏掉這三個，而且爬蟲吃到的是舊網址，沒有任何東西會報錯。
 * 這是自我複審時抓到的：我在 PR 描述裡先寫下了那句假宣稱。
 */
const PUBLIC_TEXT_ASSETS = ['llms.txt', 'robots.txt', 'sitemap.xml']

function platformHtml(): Plugin {
  return {
    name: 'platform-config-inject',
    transformIndexHtml(html) {
      return injectPlatform(html, 'index.html')
    },
    // public/ 的複製發生在 bundle 寫出之後，所以在這裡就地改寫
    closeBundle() {
      const outDir = resolve(import.meta.dirname, 'dist')
      for (const name of PUBLIC_TEXT_ASSETS) {
        const p = resolve(outDir, name)
        if (!existsSync(p)) continue
        const before = readFileSync(p, 'utf-8')
        const after = injectPlatform(before, `public/${name}`)
        if (after !== before) writeFileSync(p, after, 'utf-8')
      }
    },
  }
}

/**
 * 產物的語法不得超過支援底線 ES2020（Safari 14）。
 *
 * build.target 只是請轉譯器降級：刪掉它、或日後 Vite 再改預設，產物就會悄悄帶上新語法，
 * 不會有任何東西報錯。Vite 6 升 8 時預設從 Safari 14 改成 16.4，就是這樣。
 * 這裡在檔案寫出之後，用 acorn 以 ES2020 重新解析每一個 JS chunk（解析的是會部署出去的那份，
 * 壓縮器帶進來的語法也算在內）；解析不了就讓 build 失敗。
 */
function syntaxFloor(): Plugin {
  return {
    name: 'syntax-floor-es2020',
    apply: 'build',
    writeBundle(options, bundle) {
      const dir = options.dir ?? resolve(import.meta.dirname, 'dist')
      let parsed = 0
      let entryParsed = false
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue
        const code = readFileSync(resolve(dir, file.fileName), 'utf-8')
        try {
          parse(code, { ecmaVersion: 2020, sourceType: 'module' })
        } catch (e) {
          this.error(`${file.fileName} 超出支援底線 ES2020（見 build.target）：${(e as Error).message}`)
        }
        parsed++
        if (file.isEntry) entryParsed = true
      }
      // 不能空轉：一個 chunk 都沒解析、或漏掉入口 chunk，等於什麼都沒檢查
      if (parsed === 0 || !entryParsed) {
        this.error(`syntax-floor 沒有解析到入口 chunk（解析了 ${parsed} 個 chunk）`)
      }
    },
  }
}

/**
 * 出貨的內容：題庫的兩份 JSON 要整份以 JSON.parse 載入（主題庫是各片接起來，見 mainBankShards），
 * package.json 不能出貨。
 *
 * json.namedExports 開著時，Rolldown 把 JSON 寫成物件字面值，冷載入時解析得比 JSON.parse 一個字串慢
 * （見 shared 的 json 設定）。這個設定被拿掉、或日後 Vite 改了輸出方式，不會有任何東西報錯，所以在檔案寫出
 * 之後檢查：Rolldown 算繪出來的程式碼裡，練習池模組要有一個 JSON.parse、字串解開之後與檔案逐欄相同；主題庫的
 * 各個 virtual 模組各有一個，照編號接起來與檔案相同。看的是題庫模組自己：別的模組另外 JSON.parse 一份同樣的
 * 字串（例如 ?raw），不算數。主題庫的組裝程式是手寫的，只看字串驗不到它，所以另外 import 寫出來的那個 chunk，
 * 拿它匯出的值跟原檔比（見 shippedExport）。
 * src 裡引用 package.json 也一樣安靜（?raw、?url、new URL、CSS 的 url()、動態 import 都算），所以照模組的
 * 路徑認：任何 chunk 或 asset 來自 package.json 就讓 build 失敗。比 inline 上限小的檔案會變成 base64 寫進
 * JS 或 CSS，路徑與字串都看不到，所以 build 的 assetsInlineLimit 讓 package.json 不 inline。
 * 路徑認不出來的還有兩種：?inline 不看 assetsInlineLimit，CSS 的 url() 與 new URL 又是直接讀檔、不經過模組，
 * 內容就以 base64 寫進去了；worker 是另一次打包，產物對這次 build 只是一個 asset，看不到它的模組。所以也看
 * 內容：bundle 裡的每一個檔案與 public/（Vite 原樣複製，不在 bundle 裡），明文或 base64 解開之後出現 devDependencies
 * 都讓 build 失敗（見 carriesDevDependencies）。負面測試在 src/bundle-contents.test.ts。
 */
export function bundleContents(publicDir = resolve(import.meta.dirname, 'public')): Plugin {
  return {
    name: 'bundle-contents',
    apply: 'build',
    writeBundle(options, bundle) {
      const dir = options.dir ?? resolve(import.meta.dirname, 'dist')
      const files = Object.values(bundle)
      const chunks = files.filter((file) => file.type === 'chunk')
      // asset 的 originalFileNames 是相對於 Vite root（這個目錄）的路徑：從別的目錄執行 vite build 也要認得出來
      const fromPackageJson = (id: string) => resolve(import.meta.dirname, id.split('?')[0]) === PACKAGE_JSON
      for (const file of files) {
        const sources = file.type === 'chunk' ? file.moduleIds : (file.originalFileNames ?? [])
        if (sources.some(fromPackageJson)) {
          this.error(`${file.fileName} 來自 package.json：src 不要 import package.json，改用注入的常數（見 shared）`)
        }
      }
      // .map 不看：sourcesContent 是原始碼，data/app-meta.ts 的註解就寫著這個字；打包進去的內容在 chunk 或 asset 裡看得到
      const written = files.filter((file) => !file.fileName.endsWith('.map')).map((file) => resolve(dir, file.fileName))
      // statSync 解開 symlink：Vite 複製時也解開，entry.isFile() 對連結回 false，dist 裡卻是真的檔案
      const copied = readdirSync(publicDir, { recursive: true, withFileTypes: true })
        .map((entry) => resolve(entry.parentPath, entry.name))
        .filter((path) => statSync(path).isFile())
      for (const path of [...written, ...copied]) {
        if (carriesDevDependencies(readFileSync(path, 'latin1'))) {
          this.error(`${path} 帶著 package.json 的 devDependencies：package.json 不能出貨，執行期要用的值改用注入的常數`)
        }
      }
      // 只看題庫模組自己算繪出來的程式碼（Rolldown 的 chunk.modules），照模組 id 挑
      const rendered = (match: (moduleId: string) => boolean) =>
        chunks.flatMap((c) =>
          Object.entries(c.modules)
            .filter(([moduleId]) => match(moduleId))
            .map(([moduleId, m]) => ({ moduleId, texts: jsonParseArguments(m.code ?? '') }))
        )
      // 模組 id 與 fromPackageJson 一樣比對正規化之後的路徑：Windows 上 resolve 給的是反斜線，模組 id 不一定是
      const isFile = (path: string) => (moduleId: string) =>
        resolve(import.meta.dirname, moduleId.split('?')[0]) === path
      const wantOf = (path: string) => JSON.stringify(JSON.parse(readFileSync(path, 'utf-8')))
      const same = (build: () => unknown, want: string) => {
        try {
          return JSON.stringify(build()) === want
        } catch {
          return false
        }
      }

      const pool = resolve(import.meta.dirname, 'src', 'data', 'practice_pool.json')
      const poolWant = wantOf(pool)
      if (!rendered(isFile(pool)).some(({ texts }) => texts.some((t) => same(() => JSON.parse(t), poolWant)))) {
        this.error('src/data/practice_pool.json 的模組不是以一個 JSON.parse 字串載入整份檔案：見 shared 的 json.namedExports')
      }

      // 主題庫：head（mainBankShards 的入口模組）加上各片照編號接起來，要正好是整份檔案
      if (rendered(isFile(MAIN_BANK)).length > 0) {
        this.error(`src/data/integrated_dataset.json 整份被打包進去了：app 一律 import '${BANK_MODULE}'`)
      }
      const [head] = rendered((id) => id === `\0${BANK_MODULE}`)
      const parts = rendered((id) => id.startsWith(`\0${BANK_MODULE}/`)).sort(
        (a, b) => Number(a.moduleId.split('/').pop()) - Number(b.moduleId.split('/').pop())
      )
      const assembled = () => {
        const bank = JSON.parse(head.texts[0]) as Record<string, unknown>
        for (const { texts } of parts) {
          for (const [key, items] of Object.entries(JSON.parse(texts[0]) as Record<string, unknown[]>)) {
            bank[key] = (bank[key] as unknown[]).concat(items)
          }
        }
        return bank
      }
      const want = wantOf(MAIN_BANK)
      if (!head || !same(assembled, want)) {
        this.error(`src/data/integrated_dataset.json 沒有整份以 JSON.parse 出貨：'${BANK_MODULE}' 的各片接起來與檔案不同`)
      }

      // 放在最後：要另開一個行程。上面比的是各片的字串，看不到組裝、壓縮與分檔之後 app 實際拿到什麼
      const [own, ...others] = chunks.filter((c) => c.moduleIds.includes(`\0${BANK_MODULE}`))
      let shipped = ''
      try {
        if (own && others.length === 0) shipped = shippedExport(resolve(dir, own.fileName))
      } catch (e) {
        this.error(`出貨的主題庫 chunk ${own.fileName} 無法單獨 import（它要自成一個檔，見 codeSplitting）：${(e as Error).message}`)
      }
      if (shipped !== want) {
        this.error(`出貨的主題庫與 src/data/integrated_dataset.json 不同：${own?.fileName ?? '找不到 chunk'}`)
      }
    },
  }
}

/** 在另一個 Node 行程 import 一個寫出來的 chunk，回傳它唯一的匯出值的 JSON（匯出不只一個時回傳空字串） */
function shippedExport(file: string): string {
  const script =
    'const values = Object.values(await import(process.argv[1]));' +
    'if (values.length === 1) process.stdout.write(JSON.stringify(values[0]))'
  return execFileSync(process.execPath, ['--input-type=module', '-e', script, pathToFileURL(file).href], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** 不是 base64 的一個字元。逐字元切開再看長度：[A-Za-z0-9+/]{20,} 靠回溯，單一字串超過約 5 MiB 時 RangeError */
const NOT_BASE64 = new RegExp(String.raw`[^A-Za-z0-9+/]`)

/** 明文，或 Vite 寫成 data URL 的 base64 解開之後，看得到 devDependencies（它的 base64 是 20 個字元，更短的不用看） */
function carriesDevDependencies(text: string): boolean {
  if (text.includes('devDependencies')) return true
  return text
    .split(NOT_BASE64)
    .some((run) => run.length >= 20 && Buffer.from(run, 'base64').includes('devDependencies'))
}

/** code 裡每一個 JSON.parse(字串) 的字串內容（acorn 解析，跳脫照 JS 的規則還原） */
function jsonParseArguments(code: string): string[] {
  const found: string[] = []
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const n = node as Record<string, unknown> & { type?: string }
    if (n.type === 'CallExpression') {
      const callee = n.callee as Record<string, unknown>
      const args = n.arguments as Record<string, unknown>[]
      const object = callee.object as Record<string, unknown> | undefined
      const property = callee.property as Record<string, unknown> | undefined
      if (callee.type === 'MemberExpression' && object?.name === 'JSON' && property?.name === 'parse' && args.length === 1) {
        const arg = args[0]
        if (arg.type === 'Literal' && typeof arg.value === 'string') found.push(arg.value)
        const quasis = arg.quasis as { value: { cooked: string } }[] | undefined
        if (arg.type === 'TemplateLiteral' && quasis?.length === 1) found.push(quasis[0].value.cooked)
      }
    }
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object' && 'type' in value) visit(value)
    }
  }
  visit(parse(code, { ecmaVersion: 'latest', sourceType: 'module' }))
  return found
}

// GitHub Pages 部署配置
// https://vitejs.dev/config/
export default defineConfig({
  ...shared,
  plugins: [react(), mainBankShards(), platformHtml(), syntaxFloor(), bundleContents(), crawlerFileSize()],
  base: platform.basePath,
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
      '@components': resolve(import.meta.dirname, 'src/components'),
      '@data': resolve(import.meta.dirname, 'src/data'),
      '@hooks': resolve(import.meta.dirname, 'src/hooks'),
      '@types': resolve(import.meta.dirname, 'src/types'),
      '@utils': resolve(import.meta.dirname, 'src/utils'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    // package.json 不 inline：沒寫 ?inline 就一定變成 asset，bundleContents 才認得出路徑（見那裡的說明）
    assetsInlineLimit: (file) => (resolve(import.meta.dirname, file) === PACKAGE_JSON ? false : undefined),
    // 支援底線是 Safari 14（iOS 16.4 以前的 iPhone 也要開得起來；見 src/browser-compat.test.ts）。
    // 這一組是 Vite 6 的預設（'modules'）。Vite 8 的預設改成 Safari 16.4／Chrome 111，
    // 不寫出來就會在升級時悄悄放棄這些瀏覽器：產物會帶 ES2022 語法（||=、class fields）。
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    // 不注入 modulepreload 的 polyfill：不支援的瀏覽器（Firefox 115 以前、iOS 17 以前）上，它等靜態 import 都載完才
    // fetch 一次每個 preload 連結，題庫的每一片就下載兩次（實測 gzip 後 497 KB 變 951 KB），什麼也沒有加快
    modulePreload: { polyfill: false },
    // 提高 warning threshold。練習池是 dynamic import；主題庫由 mainBankShards 切成好幾片。
    // 出貨檔案的硬上限在 crawlerFileSize。
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // React 生態獨立 chunk：變動少，瀏覽器可長期 cache
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            // 主題庫：組裝用的入口模組自成一個檔（bundleContents 要單獨 import 它），每一片也各自成一個檔。
            // 片的 priority 要比較高，否則入口那一組會把它 import 的各片一起收進去
            { name: 'main-bank', test: /virtual:main-bank$/ },
            {
              priority: 1,
              name: (id: string) => `main-bank-${id.split('/').pop()}`,
              debugName: 'main-bank',
              test: /virtual:main-bank\//,
            },
          ],
        },
      },
    },
  },
})
