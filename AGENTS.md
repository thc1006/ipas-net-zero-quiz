# AGENTS.md

給在這個 repo 工作的 AI 代理。人類貢獻者請看 [`README.md`](README.md)。

## 完成的定義

所有工作在下列命令回傳 0 之前，都**不算完成**：

```bash
cd quiz-app && pnpm preflight
```

它依序執行：同步衍生資料 → lint → 單元測試 → `tsc` + build。
**不要只跑 `pnpm test:run`** —— vitest 只轉譯不檢查型別，測試檔的型別錯誤只有 build 抓得到。

改到 `tools/`、`quiz-app/src/data/integrated_dataset.json` 或 `quiz-app/src/data/__fixtures__/normalized_text_sha256_vectors.json`
的工作，另外要在 repo 根目錄跑這一條並回傳 0（preflight 不含它；還原憑證會隨題庫重組，改題庫也可能讓它紅；
Python 端也讀那份向量）：

```bash
uv run --locked --directory tools pytest
```

## 命令

```bash
cd quiz-app
corepack enable && pnpm install
pnpm preflight        # 收尾必跑（見上）
pnpm test:run         # 只跑單元測試
pnpm test:run -u      # 重新產生語料輪廓 snapshot（換題庫時）
pnpm test:e2e         # Playwright
pnpm dev              # 開發（含 schema fail-fast）

cd .. && python tools/gen_gap_reports.py    # 產生 docs/VERIFICATION-GAPS.md
```

`tools/*.py` **必須從 repo 根目錄執行**（它們用根目錄相對路徑）。
一律先 `export PYTHONIOENCODING=utf-8`。
tools/ 頂層新增、移除或改名工具時，同時改 `tools/tests/test_official_exam_import.py` 的 `TOOL_MODULES`；其他檔案不要放在 tools/ 頂層（那裡的測試逐項比對）。

## 絕不可以

- **絕不** `git push` 到 `main`，**絕不**合併 PR —— 未經專案所有者明確同意。合併會自動部署。
- **絕不**在 commit 訊息放 AI 署名（Co-Authored-By AI、「Generated with」、機器人圖示）。
- **絕不**在任何檔案使用 emoji，包含文件、註解、資料。
- **絕不**主動在 GitHub 留言。「處理 PR 上的問題」是指修掉問題，不是去回覆。
- **絕不**為了讓 gate 轉綠而放寬判準、加例外、或把問題搬到 gate 看不到的地方。
- **絕不**修改 `our_unique_items` 裡由 PDF 還原的題幹（`restoration-manifest.json` 以 sha256 釘死）。
  要記錄術語問題用 `source_terminology_note`。
- **絕不**手改 `docs/VERIFICATION-GAPS.md`、`docs/NEEDS-SOURCING.md`、`docs/evidence-manifest.json`
  （都是生成物）。
- **絕不**手改 `restoration-manifest.json` 與 `tools/tests/fixtures/restore_source_extract.json`：
  兩者由 `tools/restore_from_source_pdf.py` 產生，Tools CI 會重組整份 manifest 逐字比對。
  改了題庫的其他題目而牽動 manifest 的衍生欄位（例如丟棄題的題幹相似度），一樣是動到 manifest → 先問；
  核准後用 `--reassemble`（離線，不讀 PDF）同步，並確認 diff 只有那些欄位。答案相關的欄位不是衍生欄位：它們一變，`--reassemble` 就拒寫（還原題的答案與 PDF 不同
  卻沒有列在 `ANSWER_OVERRIDES`；主庫重複題的答案或來源題與 `DATASET_DUPLICATES` 登記的不同）。
  拒寫、要改工具裡的修正表或配對表（`DATASET_DUPLICATES`）、或來源 PDF 變了（`--emit`）→ 先問（見下方升級規則）。
- **絕不**在 app 程式 import `integrated_dataset.json`（一律 `virtual:main-bank`），**絕不**調高 `vite.config.ts` 的
  `CRAWLER_FILE_LIMIT`。出貨的檔案（sourcemap、圖片、字型、影音、PDF 除外）超過這個上限時 build 會擋，要拆檔：
  Googlebot 只抓前 2 MB。
- **絕不**拿掉 `tools/pyproject.toml` 的 `environments`：拿掉後 `cryptography` 升不上去（手動指令與 Dependabot 讀的是同一份設定）。

## 升級規則

- 同一道 gate 修三次還是紅 → **停下來報告**，不要改判準。
- 要動 `restoration-manifest.json`（包括題庫變動牽動的衍生欄位、工具裡的修正表與配對表、說明文字，或來源 PDF
  換了）或 `law-articles.pinned.json` → **先問**。
- 資料與文件的數字對不上 → 跑 `pnpm preflight`，不要手改數字。

## 重新釘選法規時

`tools/pin_law_articles.py` 重新釘選後 gate 全綠，不代表題目沒過時：

1. 逐條讀變動的條文。
2. 全庫找引用那些條文的題目，連同沒寫條號、只講內容的題目，兩個題庫都要找。
3. 答案、解析、引文過時就改，理由寫進該題。官方公告試題、參考樣題與 PDF 還原題的題幹、選項、答案，以及匯入工具負責的引文都不手改，要記錄術語問題用 `source_terminology_note`，其他情況先問專案所有者。

## 改資料時

1. 先讀資料確認問題真的存在，不要相信描述（外部複審常針對舊 commit）。
2. 引文放對位置：**主題庫在 `metadata.evidence`，練習池在 `provenance.evidence`。**
   寫任何掃描引文的程式都要同時讀兩處 —— 這個不對稱已讓兩道 gate 只守了一半。
3. 引文要帶 `supports_option`，且必須等於該題 `answer`，否則 UI 不顯示（fail-closed）。
   引文只摘支持答案的那幾句，**絕不**貼整段整頁：逐字比對擋不住抓太多；長度上限在兩份 schema 的 `maxLength` 與 `practice-pool-schema.ts` 的 `MAX_QUOTE_LENGTH`，紅了就裁引文，**絕不**調高上限放行。
4. 解析裡每個條號／標準編號／百分比／年份／數量，都必須能在題幹、選項或引文裡找到。
   驗法：`python -c "import sys;sys.path.insert(0,'tools');from explanation_guard import check;..."`
5. 解析裡用「」括起來又提到法規的句子會被逐字比對釘選條文。是意譯就**不要加引號**。
   答案依據的引文也要逐字：空白不計、全半形視為相同，其他標點要一樣；省略處寫刪節號，每段至少 6 字，不能跨條。
6. 把「為什麼這樣改」寫進該題的 `provenance`／`metadata`，不是只寫在 commit 訊息裡。
7. `pnpm preflight`。

匯入 iPAS 官方公告試題（會改 `restoration-manifest.json` 與題庫：新的一份 → **先問**）：

1. `tools/restore_from_source_pdf.py`，照已有的官方來源寫：
   - `SOURCES`：來源代號一律 `S_IPAS_<民國年>_<梯次>_<科目代號>`（例：`S_IPAS_115_02_L12`，官方題的 gate
     依這個格式對帳），欄位 `url`（官網列表頁上的網址，中文要百分比編碼）、`sha256`、`title`、
     `exam_subject`（`考科1`／`考科2`）、`layout: ipas_exam_table`、`kind: official_exam`、`session`（`115-02`）、
     `exam_date`、`published_on`、`subject`（`L11`／`L12`），題目要讀圖的另有 `figure_questions`（整數題號 → 理由：
     題庫還不支援圖片，這幾題不收錄，manifest 記為 `not_imported_figure`；登記要照 PDF，改了就跑 `--emit`，擷取快照
     記下擷取器確認有圖的題號，CI 拿它核對登記）。`session`、`exam_date`、`subject`、`title` 必須與
     PDF 每一頁的頁首一致，`exam_subject` 由 `subject` 決定（L11 考科1、L12 考科2）：匯入工具與 `--emit`／`--verify`
     拿 PDF 的頁首比，`--emit` 把頁首記進擷取快照、`--reassemble` 與 CI 拿快照比，不符就中止。照頁首抄，
     不要從上一場複製後改；
   - `EXPECTED_QUESTION_COUNT`：總題數；
   - `SOURCE_REVIEWS`：人工查核紀錄（沒有就中止）。
2. 依序跑（repo 根目錄）：

   ```bash
   uv run --locked --project tools python tools/import_official_exam.py <來源代號> ...
   uv run --locked --project tools python tools/restore_from_source_pdf.py --emit
   ```

3. 寫死的預期值跟著改：`restoration-manifest.test.ts` 的 `EXPECTED_SOURCE_COUNT`、`questions.test.ts` 的總題數。
4. `cd quiz-app && pnpm test:run -u src/data/content-profile.test.ts`（語料輪廓換了），再 `pnpm preflight`；
   回 repo 根目錄跑 `uv run --locked --directory tools pytest` 與 `python tools/gen_gap_reports.py`。
5. PR 說明寫明：合併後由專案所有者把 GitHub About 的題數改成新的主題庫題數（`quiz-app-ci.yml` 會比對）。
6. 擷取器報「不在白名單」時，**不要**直接加鍵。訊息列出全部的鍵與常數名稱：用瀏覽器（Chrome、Firefox）與 `pdftotext` 逐頁比對 PDF
   與擷取結果，每一頁看到的都相同，才把鍵加進訊息指名的常數，理由寫在常數旁的註解，同時改 `tools/tests/test_ipas_sample_pdf.py`
   裡釘住白名單的測試，跑 `--verify`。看到的不同 → 停下來報告，不加鍵。
7. 擷取器過了也**不等於**閱讀器上看到的就是這些字：它只比 pdfminer 與 MuPDF，其他閱讀器的修復與搜尋行為不一定涵蓋。新登記的 PDF
   一律在 Chrome 與 Firefox 都開過，逐題比對題幹、選項與答案和擷取結果，比對過才寫進 `SOURCE_REVIEWS`。

題幹、選項、答案一律取自官方 PDF，**絕不**手改。要附額外依據，寫進匯入工具的 `EXTRA_EVIDENCE`
（法條要寫 `clause`），再重新匯入：工具負責的引文會換成新的版本，Tools CI 會逐欄比對題庫與工具的輸出。
官方公告試題的解析一樣**絕不**手改題庫：寫進 `EXTRA_EXPLANATIONS`（`text` 與 `why`）再重新匯入；解析裡的斷言要在該題的
題幹、選項或引文裡，匯入時與 Tools CI 都用 `explanation_guard` 核對，找不到就先在 `EXTRA_EVIDENCE` 補依據。Tools CI 也擋
直接寫進題庫的公告試題解析；參考樣題與 gist-287 不在這道檢查裡。
法條引文由匯入工具對照 `law-articles.pinned.json` 的釘選條文核對（匯入時與 Tools CI 都跑）：網址是全國法規資料庫、
法規已釘選（沒有就**先問**要不要釘選）、`clause` 與網址的 `flno` 是同一條、引文逐字在那一條裡。其他來源（例如
UNFCCC 的條約出版本）CI 不核對原文：要在 `EXTRA_SOURCES` 登記那一份 PDF 的 sha256，把 PDF 存進快取（檔名是
sha256），再跑 `uv run --locked --project tools python tools/import_official_exam.py --verify-extra --cache <快取目錄>`
（空白不計，引文不能跨頁）。

官方公告任一個選項都給分的題目（PDF 答案欄印「B或D」）：題庫用 `accepted_answers`，**不寫** `answer`。
程式讀答案一律經 `quiz-app/src/utils/answer-key.ts`（工具端 `ipas_exam_pdf.answer_keys`），**絕不**直接比 `.answer`；
新的資料檢查要能看到這種題目，不要寫 `it.answer && ...` 把它跳過。

## 寫 gate 時

- **每一道 gate 都要 mutation 驗證**：故意把資料或程式改壞，它必須轉紅。做不到就是空轉。
  本 repo 出過一條「先過濾再檢查」的 gate，`bad` 永遠是空陣列，從未守住任何東西。
- 反空轉斷言（`toBeGreaterThan(N)`）必須有，但它會把語料規模寫死 ——
  新增時同步登記到 `quiz-app/src/data/content-profile.test.ts` 的清單。
- E2E 要判斷版面是否進了某個 media query，用頁面裡的 `matchMedia(...)`，不要拿視窗寬度推：WebKit 用扣掉捲軸（8px）的寬度比，
  視窗 641px 時 `(max-width: 640px)` 已經成立。
- **regex 一律用 `String.raw`**。普通字串與模板字串都會把 `\s` 當 identity escape 變成字面 `s`，
  規則會安靜失效（踩過兩次）。
- 在 workflow 的 job 層寫 `defaults.run` 時，**要把 `working-directory` 一起寫**：它整組取代 workflow 層的
  `defaults.run`，不是逐鍵合併。
- 新增「文件裡的數字」時，**同時**加 gate 與 `tools/sync_derived_counts.py` 的同步規則。
  只有 gate 沒有規則 → 下一個人加題就撞紅燈，而工具會說沒事（實測過）。
  數字在同一個檔出現多次時，規則要用 `'all'` 模式（預設只改第一個 match）。

## 查證時

- **檢查回傳 0 的時候，先懷疑檢查本身。** 用一個「應該要命中」的樣本確認它有效，再相信 0。
  踩過三次：對空文件 grep、找錯巢狀層級（`_law_anchor` 實際有 6 筆卻回報 0）、在錯的分支查。
- **在一個目錄新增檔案前先 `ls` 它。** `schemas/` 有兩份八個月沒人碰的死 schema，
  代理沒看就在同目錄新增，一度讓那裡有四份 schema、兩份描述不存在的格式。
- 網頁抓不到時（403／需登入）不要放棄就宣稱「查不到」。已知可用的替代：
  ISO 目次用官方 FDIS 預覽本、IFRS 中文全文用會計研究發展基金會（`ardf.org.tw`）。

## 平台識別

`platform.config.json` 是唯一來源。`index.html` 與 `public/{llms.txt,robots.txt,sitemap.xml}`
只寫 `%PLATFORM_*%` 佔位符，build 時注入。**絕不**硬編部署網址。

## 檔案在哪

| 路徑 | 內容 |
| --- | --- |
| `quiz-app/src/data/*.json` | 題庫（主題庫、練習池、釘選法條） |
| `schemas/` | 題庫的 JSON Schema（權威契約） |
| `docs/` | 證據鏈、時效、缺口報告 |
| `tools/` | 維運工具（Python） |
| `quiz-app/src/data/*.test.ts` | 資料層 gate（改資料最常撞這裡） |

## 維護這份檔案

每次踩到新坑就加一條，**寫成命令或禁止事項，不要寫成敘述**。
研究結論很明確：敘述式段落代理讀了不會執行；可驗證的命令與明確的禁止才會改變行為。
