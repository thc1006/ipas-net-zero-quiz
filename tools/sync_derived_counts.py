# 把「從資料算得出來的數字」重新算一次，同步到 meta / README / CONTENT-CURRENCY。
#
# 為什麼要有這支：這一輪我手動改這些數字改了六次，每次都是「跑測試 → 紅 → 改一個數字 → 再跑」。
# 那是一個遲早會改錯的流程 —— 而且改錯的方式很惡毒：
# **只要我把 README 改成跟錯的資料一致，gate 就會變綠。**
#
# 這支**不是**用來讓 gate 閉嘴的。
#   gate 存在的意義是「文件不能對資料說謊」。這支只是把「算術」自動化，
#   **它不會、也不該驗證資料本身是不是對的** —— 那是其他 gate 的事。
#   如果資料錯了，這支會忠實地把錯的數字寫進 README，然後 gate 依然是綠的。
#   所以：**先確認資料改對了，再跑這支。**
#
# 用法：
#   python tools/sync_derived_counts.py --check   # 只印出不一致，不寫檔（CI 用）
#   python tools/sync_derived_counts.py           # 實際寫回

import json
import re
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

CHECK = '--check' in sys.argv

DS_PATH = 'quiz-app/src/data/integrated_dataset.json'
POOL_PATH = 'quiz-app/src/data/practice_pool.json'
README = 'README.md'
CURRENCY = 'docs/CONTENT-CURRENCY.md'

# PRIMARY 一律從 source-authority.ts 讀 —— 手抄過一次，漏了 re100.org.tw。
src = open('quiz-app/src/utils/source-authority.ts', encoding='utf-8').read()
block = src.split('export const PRIMARY')[1].split('];')[0]
PRIMARY = tuple(re.findall(r"host:\s*'([^']+)'", block))


def host_of(url):
    return re.sub(r'^https?://', '', url or '').split('/')[0].lower()


def is_primary(url):
    h = host_of(url)
    return any(h == p or h.endswith('.' + p) for p in PRIMARY)


ds = json.load(open(DS_PATH, encoding='utf-8'))
pool = json.load(open(POOL_PATH, encoding='utf-8'))
ALL = ds['gist_items'] + ds['our_unique_items']
POOL = pool['items']


def md(q):
    return q.get('metadata') or {}


def main_srcs(q):
    """來源 URL 的清單。

    **必須跟 docs-counts.test.ts 的 urlsOf() 一模一樣。**
    第一版我只讀 metadata.sources，結果算出「無來源 275」而 gate 說 274 ——
    因為 gate 還會讀**頂層的 source.url**。

    一支跟 gate 算出不同數字的同步工具，比沒有工具更糟：
    它會讓 gate 永遠紅，然後誘使我去「修 gate」來遷就它。
    """
    out = [
        u for u in (md(q).get('sources') or [])
        if isinstance(u, str) and re.match(r'^https?://', u)
    ]
    src = q.get('source')
    if isinstance(src, dict) and isinstance(src.get('url'), str):
        out.append(src['url'])
    # 逐字 evidence[].url 也算「有來源」—— 否則會出現「有逐字引文卻無來源」的不可能狀態
    for e in (md(q).get('evidence') or []):
        if isinstance(e, dict) and isinstance(e.get('url'), str) and re.match(r'^https?://', e['url']):
            out.append(e['url'])
    return out


def pool_srcs(q):
    out = [u for u in (q.get('sources') or []) if isinstance(u, str)]
    for e in ((q.get('provenance') or {}).get('evidence') or []):
        if isinstance(e, dict) and isinstance(e.get('url'), str) and re.match(r'^https?://', e['url']):
            out.append(e['url'])
    return out


def has_evidence(q, kind):
    # ① 級「有一手來源的逐字引文」：evidence 至少一筆，其 url 屬一手來源、且有非空 quote。
    #
    # **不能只看 `evidence != null`。** 那樣的話，只要塞一筆
    #    `{"url": 某個維基頁, "quote": "隨便一句"}` 就會讓「機械驗證」題數 +1 ——
    #    這正是被抓到的 false positive（gist[137] 引文不在它指的頁上、6 題 evidence 是
    #    維基／新聞／標準轉載預覽）。一手逐字必須由**事實發布者**的頁面承載。
    #    這段邏輯必須跟 docs-counts.test.ts 的 primaryQuote() 一模一樣。
    evs = md(q).get('evidence') if kind == 'main' else (q.get('provenance') or {}).get('evidence')
    return any(
        isinstance(e, dict) and is_primary(e.get('url', '')) and (e.get('quote') or '').strip()
        for e in (evs or [])
    )


N = {
    'total': len(ALL),
    'with_answer': sum(1 for q in ALL if q.get('answer') or q.get('accepted_answers')),
    'time_sensitive': sum(1 for q in ALL if 'time_sensitive' in (q.get('quality_flags') or [])),
    'corrections': sum(
        1 for q in ALL if md(q).get('prior_answer') and md(q)['prior_answer'] != q.get('answer')
    ),
    'main_quote': sum(1 for q in ALL if has_evidence(q, 'main')),
    'main_primary': sum(1 for q in ALL if any(is_primary(u) for u in main_srcs(q))),
    'main_nosource': sum(1 for q in ALL if not main_srcs(q)),
    'pool_quote': sum(1 for q in POOL if has_evidence(q, 'pool')),
    'pool_primary': sum(1 for q in POOL if any(is_primary(u) for u in pool_srcs(q))),
    'pool_total': len(POOL),
}
corrected = [q for q in ALL if md(q).get('prior_answer') and md(q)['prior_answer'] != q.get('answer')]
N['corr_with_url'] = sum(1 for q in corrected if main_srcs(q))
N['corr_no_url'] = len(corrected) - N['corr_with_url']


# ── 引用複驗（citation_audit）—— **跨兩個題庫算**，與 docs-counts.test.ts 一致 ──
#
# 這一段原本**完全不在這支工具裡**。於是資料裡的 citation_audit 標記一直在變，
# 而 meta / README 的數字凍在第四輪 —— `--check` 照樣說「全部一致」，CI 卻是紅的。
# **又一次：一個只檢查一半的同步工具，它的綠燈是一句假的保證。**
def verdict(q):
    a = (md(q).get('citation_audit') or {}).get('verdict')
    b = ((q.get('provenance') or {}).get('citation_audit') or {}).get('verdict')
    return a or b


BOTH = ALL + POOL


def _nd(q):
    return q.get('metadata') or q.get('provenance') or {}


# 官方答案卡蓋章數（tools/answer_key_crosscheck.py 寫進去的）
N['akc_confirmed'] = sum(1 for q in BOTH if _nd(q).get('answer_key_check'))

N['ca_supported'] = sum(1 for q in BOTH if verdict(q) == 'supported')
N['ca_replaced'] = sum(1 for q in BOTH if verdict(q) == 'citation_replaced')
N['ca_disputed'] = sum(1 for q in BOTH if verdict(q) == 'citation_disputed')
N['ca_no_quote'] = sum(1 for q in BOTH if verdict(q) == 'no_quote')
N['ca_dead'] = sum(1 for q in BOTH if verdict(q) == 'dead')
# gate 要求的恆等式：引錯地方的 = 已換掉的 + 仍存疑的
N['ca_wrong'] = N['ca_replaced'] + N['ca_disputed']

cr = ds['meta'].get('content_review', {})
last = cr.get('last_review_date')

# **必須是 `>=`，不可以是 `==`。**
#
# 這條原本寫 `valid_as_of == last_review_date`，於是它有一個很醜的失敗模式：
# **一題查得越新，分數越低。**
#
# gist[520] 在 07-13（last_review_date）複查過。07-14 我又查了一次，
# 而且**抓出它的答案是錯的**（B→C），於是 valid_as_of 更新成 07-14。
# 結果 `== last` 不成立 → 它從「本輪已重查」掉出去，還被歸進「積欠未查」那一堆。
#
# 「我今天重查並修好了它」被記成「我沒查它」。日期比較要用 `>=`。
# （ISO 日期字串的字典序 == 時序，可以直接比。）
#
# 官方公告試題例外：它們的 valid_as_of 是考試日期（專案所有者的決定：答案以考試當時的法規為準），
# 不是我們重查的日期 —— 永遠不算「本輪已重查」；標了時效就算積欠。否則匯入一場考試日期在本輪之後的
# 公告試題（115 年第二次是 2026-08-15），「本輪只實查」就會被灌水。docs-counts 與 dataset-integrity
# 的 gate 是同一條規則。
def _reverified(q):
    return 'official_exam' not in q and (md(q).get('valid_as_of') or '') >= (last or '')


N['reverified'] = sum(1 for q in ALL if _reverified(q))
N['carried_over'] = sum(
    1 for q in ALL if 'time_sensitive' in (q.get('quality_flags') or []) and not _reverified(q)
)
# 本輪未重查題數 = 總題數 - 已重查。原本這個欄位沒人算 —— 於是它凍在舊快照 680，
# 而正確值是 781 - reverified（多批次查證後 reverified 會變，這欄若不由公式算就必漂）。
N['not_reviewed'] = N['total'] - N['reverified']
# 考科題數：README 寫著它、docs-counts 有 gate 守它，但先前沒有任何同步規則。
N['subject1'] = sum(1 for q in ALL if q.get('exam_subject') == '考科1')
N['subject2'] = sum(1 for q in ALL if q.get('exam_subject') == '考科2')

# restoration-manifest 衍生的數字。manifest 由 tools/restore_from_source_pdf.py 產生，這裡只把它的統計抄進文件。
# 2026-09-27 匯入 115 年第一次官方公告試題時補的：來源總題數與處置分類都變了，docs-counts 在守這些數字，
# 這支卻沒有同步規則（下方「不涵蓋」清單原本就列著它）—— 加題就撞紅燈，而工具說沒事。
MAN = json.load(open('quiz-app/src/data/restoration-manifest.json', encoding='utf-8'))
DISP = MAN['_meta']['disposition_summary']
N['src_total'] = MAN['_meta']['source_question_total']
N['restored'] = MAN['_meta']['restored_count']
N['disp_imported'] = DISP.get('imported', 0)
N['disp_dup_src'] = DISP.get('duplicate_within_source', 0)
N['disp_dup_ds'] = DISP.get('duplicate_in_dataset', 0)
N['disp_figure'] = DISP.get('not_imported_figure', 0)
# 「沒有解析的題目」：與 docs-counts 那道 gate 同一個算法（解析去空白後是空的）
N['no_explanation'] = sum(1 for q in ALL if not (q.get('explanation') or '').strip())
# 其中不是官方題目的（公告試題與參考樣題都只公布答案、沒有解析；DATA-PROVENANCE 分開寫）。
# 只排除 official_exam 時，新匯入、還沒有解析的參考樣題會被算進「補寫解析之後剩下的」
N['no_explanation_not_official'] = sum(1 for q in ALL if not (q.get('explanation') or '').strip()
                                       and 'official_exam' not in q and 'official_sample' not in q)

changed = []


def set_meta(path, val):
    node = ds['meta']
    *parents, leaf = path.split('.')
    for p in parents:
        node = node[p]
    if node.get(leaf) != val:
        changed.append(f'  meta.{path}: {node.get(leaf)} -> {val}')
        node[leaf] = val


set_meta('total_questions', N['total'])
set_meta('content_review.total_questions', N['total'])
set_meta('gist_questions', len(ds['gist_items']))
set_meta('our_unique_questions', len(ds['our_unique_items']))
# 考科分佈也由資料算 —— 原本手寫，加一題就漂。key 順序固定（考科1、考科2）以維持 byte-exact。
set_meta('by_subject', {s: sum(1 for q in ALL if q.get('exam_subject') == s) for s in ('考科1', '考科2')})
set_meta('with_answer', N['with_answer'])
set_meta('corrections_applied', N['corrections'])
set_meta('content_review.time_sensitive_count', N['time_sensitive'])
set_meta('content_review.reverified_count', N['reverified'])
set_meta('content_review.carried_over_count', N['carried_over'])
set_meta('content_review.not_reviewed_this_round_count', N['not_reviewed'])
set_meta('citation_audit.supported', N['ca_supported'])
set_meta('citation_audit.replaced', N['ca_replaced'])
set_meta('citation_audit.disputed', N['ca_disputed'])
set_meta('citation_audit.no_quote', N['ca_no_quote'])
set_meta('citation_audit.dead', N['ca_dead'])
set_meta('citation_audit.wrong_source', N['ca_wrong'])
set_meta('answer_key_check.confirmed', N['akc_confirmed'])


# （這裡本來還有一個沒人呼叫的 `patch()` —— 而它裡面正是我剛修掉的那個
#   「錨點對不上就 print 一行然後 return」的行為。死碼帶著已知的 bug，
#   等著下一個人把它接回去用。刪掉。）

INDEX_HTML = 'quiz-app/index.html'
LLMS = 'quiz-app/public/llms.txt'
# 2026-09-27：README 從 543 行縮到 140 行，「逐輪稽核的量化結果」整節搬到 docs/DATA-PROVENANCE.md。
# 錨點跟著搬，不是刪掉 —— 數字換了地方仍然要被對帳。
PROV = 'docs/DATA-PROVENANCE.md'
docs = {
    README: open(README, encoding='utf-8').read(),
    CURRENCY: open(CURRENCY, encoding='utf-8').read(),
    INDEX_HTML: open(INDEX_HTML, encoding='utf-8').read(),
    LLMS: open(LLMS, encoding='utf-8').read(),
    PROV: open(PROV, encoding='utf-8').read(),
}

# **這份清單漏一條，就等於在說謊。**
#
# 第一版漏掉了 README 與 CONTENT-CURRENCY 的「本輪只實查 N / 775 題」——
# 於是 `--check` 說「所有衍生數字都已一致」，但 CI 是紅的。
# **一個只檢查一半的同步工具，比沒有工具更糟：它的綠燈是一句假的保證。**
#
# 這裡涵蓋的是**會隨資料改動而變**的數字。
# 不涵蓋（因為它們不隨我的修改而變，且各自有 gate 守著）：
#   - 練習池 54+100 的組成
#   - llms.txt 的 external_mock / ai_generated 題數
#
# 2026-09-27 補：上面這份「不涵蓋」清單曾經漏報。實測「在主題庫加一題」——
# 這支工具 exit 0、印出「所有衍生數字都已一致」，而 docs-counts 紅了 **5 條**：
#   README 的主題庫題數（表格）、README 與 CONTENT-CURRENCY 的「本輪只實查 X / Y」的分母 Y、
#   index.html 與 llms.txt 的「N 題主題庫」、README 的「考科一 N + 考科二 M」。
# 也就是說：**在這個 repo 加一題，CI 會紅，而工具會告訴你沒事。**
# 那正是這支檔案開頭在罵的那件事，只是換成它自己犯。五條都已補進 RULES。
#
# **錨點要綁在結構上，不要綁在散文上。**
#   「主題庫一手來源」那條原本錨在 `連結（季排程每季檢查是否還通） | (\d+) / 775`，
#   後來有人在那一格加了一句「連結還通不代表指對地方」—— 正則就對不上了。
#   **那條規則從此死掉**，而 README 的 740 凍在原地、資料早就走到 746。
#   現在改成錨在列首的「② 有一手來源 URL」，散文怎麼改都不影響。
# 引用複驗百分比的分母＝meta.citation_audit.population（docs-counts 那道 gate 也是用它）。
# 回傳字串而非數字：百分比要保留一位小數，str(83.3) 正好是 '83.3'，但 str(83.0) 是 '83.0' 也對。
_CA_POP = (ds.get('meta', {}).get('citation_audit') or {}).get('population')


def _pct(count: int) -> str:
    if not _CA_POP:
        raise RuntimeError('meta.citation_audit.population 缺失，無法計算引用複驗百分比')
    return f'{round(count / _CA_POP * 100, 1)}'


RULES = [
    (README, r'本輪只實查\s*\*\*(\d+)\s*/', N['reverified'], 'README 本輪實查題數'),
    (CURRENCY, r'本輪只實查了\s*\*\*(\d+)\s*/', N['reverified'], 'CURRENCY 本輪實查題數'),
    # 主題庫三級來源那三列：分子＝各級題數、分母＝總題數。**兩者都 capture、都由公式更新**
    # （分母綁 N['total']），錨點綁在列首標籤①②③ 上，散文與題數怎麼變都不會讓規則死掉，
    # 也不必在下次加題時手改這支工具的 781。
    (PROV, r'① 逐字引文[^|]*\|[^|]*\| \*\*(\d+) / (\d+)\*\*', (N['main_quote'], N['total']), '主題庫逐字引文'),
    (PROV, r'② 有一手來源 URL[^|]*\|[^|]*\| (\d+) / (\d+)', (N['main_primary'], N['total']), '主題庫一手來源'),
    (PROV, r'③ 完全沒有來源[^|]*\|[^|]*\| (\d+) / (\d+)', (N['main_nosource'], N['total']), '主題庫無來源'),
    (PROV, r'\*\*(\d+) / 154\*\*', N['pool_quote'], '練習池逐字引文'),
    (PROV, rf'\| (\d+) / {N["pool_total"]} \|\n', N['pool_primary'], '練習池一手來源'),
    (PROV, r'(\d+) 題答案曾被更正', N['corrections'], 'README 更正題數'),
    (PROV, r'其中 (\d+) 題附一手來源 URL', N['corr_with_url'], 'README 更正題有 URL'),
    (PROV, r'另外 (\d+) 題的依據是標準條文', N['corr_no_url'], 'README 更正題無 URL'),
    (README, r'題庫中有 \*\*(\d+) 題\*\*的答案會隨法規變動', N['time_sensitive'], 'README time_sensitive'),
    (CURRENCY, r'\*\*(\d+) 題\*\*標記 `time_sensitive`', N['time_sensitive'], 'CURRENCY time_sensitive'),
    # 引用複驗那張表 —— 這四個數字過去**完全沒人同步**
    (PROV, r'\| 引用正確[^|]*\| \*\*(\d+)\*\*', N['ca_supported'], 'README 引用正確'),
    (PROV, r'\| \*\*引錯地方[^|]*\| \*\*(\d+)\*\*', N['ca_wrong'], 'README 引錯地方'),
    (PROV, r'\| 主題相關[^|]*\| (\d+)', N['ca_no_quote'], 'README 主題相關無引文'),
    (PROV, r'\| 連結已死[^|]*\| (\d+)', N['ca_dead'], 'README 連結已死'),
    # 這兩條**第一版漏掉了**（第四次犯同一個錯）。docs-counts.test.ts 有守它們，
    #    但這支沒有 —— 於是 README 的「已換成…」凍在 27，而資料走到 29，CI 紅。
    #    **gate 守幾個數字，這裡就要涵蓋幾個。**
    (PROV, r'\*\*(\d+) 題\*\*已換成經機械驗證的一手來源', N['ca_replaced'], 'README 已換來源'),
    (PROV, r'\*\*(\d+) 題\*\*[^\n]*`citation_audit\.verdict = citation_disputed`',
     N['ca_disputed'], 'README 仍存疑'),
    (PROV, r'\*\*(\d+) 題的答案已與官方答案卡逐題對過', N['akc_confirmed'], 'README 答案卡確認'),
    # 以下五條是 2026-09-27 補的（詳見上方註解）：gate 在守、工具卻沒同步。
    (README, r'\| \*\*主題庫\*\* \| \*\*(\d+) 題\*\*', N['total'], 'README 主題庫題數（表格）'),
    (README, r'本輪只實查\s*\*\*\d+\s*/\s*(\d+)', N['total'], 'README 本輪實查分母'),
    (CURRENCY, r'本輪只實查了\s*\*\*\d+\s*/\s*(\d+)', N['total'], 'CURRENCY 本輪實查分母'),
    (INDEX_HTML, r'(\d+) 題主題庫', N['total'], 'index.html 主題庫題數', 'all'),
    (LLMS, r'(\d+) 題主題庫', N['total'], 'llms.txt 主題庫題數', 'all'),
    (INDEX_HTML, r'(\d+) 題加強練習', N['pool_total'], 'index.html 加強練習題數', 'all'),
    (LLMS, r'(\d+) 題加強練習', N['pool_total'], 'llms.txt 加強練習題數', 'all'),
    # 錨點與 docs-counts 那道 gate 用同一個形狀（考科一 N + 考科二 M），一次抓兩個 capture
    (README, r'考科一\s*(\d+)\s*\+\s*考科二\s*(\d+)', (N['subject1'], N['subject2']), 'README 考科一/二題數'),
    # 引用複驗表下方那句手算註記（「319＋29＋17＋4＝369」）。
    # 複審抓到它與表格不一致 —— 表格是工具維護的、註記是手寫的，結果就漂了。
    # 這是同一個教訓的第 N 次：**gate 守幾個數字、文件寫幾個數字，這裡就要涵蓋幾個。**
    (PROV, r'(\d+)＋(\d+)＋(\d+)＋(\d+)＝\d+',
     (N['ca_supported'], N['ca_wrong'], N['ca_no_quote'], N['ca_dead']), 'DATA-PROVENANCE 引用複驗手算註記'),
    # 引用複驗那張表的**百分比**。
    #
    # 這是第五次犯同一個錯：docs-counts.test.ts 有一條 gate 要求
    # 「百分比必須等於 round(count / population * 100, 1)，不得手填」，
    # 而這支工具只同步 count、不同步百分比 —— 於是 count 一動，百分比就漂，CI 紅。
    # 這支工具自己的註解就寫著「gate 守幾個數字，這裡就要涵蓋幾個」。
    (PROV, r'\| 引用正確[^|]*\| \*\*\d+\*\* \| ([\d.]+)%', _pct(N['ca_supported']), 'DATA-PROVENANCE 引用正確 %'),
    (PROV, r'\| \*\*引錯地方[^|]*\| \*\*\d+\*\* \| ([\d.]+)%', _pct(N['ca_wrong']), 'DATA-PROVENANCE 引錯地方 %'),
    (PROV, r'\| 主題相關[^|]*\| \d+ \| ([\d.]+)%', _pct(N['ca_no_quote']), 'DATA-PROVENANCE 主題相關 %'),
    # restoration-manifest 衍生的數字（錨點與 docs-counts 那幾道 gate 同一個形狀）
    (PROV, r'全部\s*\*\*(\d+)\s*題\*\*', N['src_total'], 'DATA-PROVENANCE 來源 PDF 總題數'),
    (PROV, r'\|\s*`restored`\s*\|\s*\**(\d+)', N['restored'], 'DATA-PROVENANCE 處置表 restored'),
    (PROV, r'\|\s*`imported`\s*\|\s*\**(\d+)', N['disp_imported'], 'DATA-PROVENANCE 處置表 imported'),
    (PROV, r'\|\s*`duplicate_within_source`\s*\|\s*\**(\d+)', N['disp_dup_src'],
     'DATA-PROVENANCE 處置表 duplicate_within_source'),
    (PROV, r'\|\s*`duplicate_in_dataset`\s*\|\s*\**(\d+)', N['disp_dup_ds'], 'DATA-PROVENANCE 處置表 duplicate_in_dataset'),
    (PROV, r'\|\s*`not_imported_figure`\s*\|\s*\**(\d+)', N['disp_figure'],
     'DATA-PROVENANCE 處置表 not_imported_figure'),
    (PROV, r'(\d+)\s*題(?:是從|由)來源 PDF 重建', N['restored'], 'DATA-PROVENANCE 還原題數', 'all'),
    (PROV, r'實測\s*\*\*(\d+)\s*/', N['restored'], 'DATA-PROVENANCE 實測相符（分子）', 'all'),
    (PROV, r'實測\s*\*\*\d+\s*/\s*(\d+)\*\*', N['restored'], 'DATA-PROVENANCE 實測相符（分母）', 'all'),
    (PROV, r'沒有解析的題目從 420 降到 (\d+)', N['no_explanation'], 'DATA-PROVENANCE 沒有解析的題數'),
    (PROV, r'其中 (\d+) 題是補寫解析之後剩下的', N['no_explanation_not_official'],
     'DATA-PROVENANCE 沒有解析、不是官方題目的題數'),
    (README, r'(\d+)\s*題由來源 PDF', N['restored'], 'README 還原題數'),
]

dead_rules = []
for rule in RULES:
    # 規則可以是 4 元素（只改第一個 match）或 5 元素（第五個為 'all'：改全部 match）。
    # 為什麼需要 'all'：index.html 的題數出現 4 次（meta description／og／twitter／JSON-LD），
    # llms.txt 出現 2 次，而 docs-counts 那道 gate 要求**每一次**都等於資料。
    # 只改第一個，等於同步了一處、留下三處舊值 —— 工具說「已一致」，CI 照樣紅。
    path, pat, val, label = rule[0], rule[1], rule[2], rule[3]
    mode = rule[4] if len(rule) > 4 else 'first'
    text = docs[path]
    if mode == 'all':
        def _rep(m, v=val):
            s0, e0 = m.span(1)
            return m.group(0)[: s0 - m.start()] + str(v) + m.group(0)[e0 - m.start() :]
        new_text, n = re.subn(pat, _rep, text)
        if n == 0:
            dead_rules.append(f'  {path} 找不到錨點：{label}' + chr(10) + f'       pattern: {pat}')
            continue
        if new_text != text:
            olds = sorted({m.group(1) for m in re.finditer(pat, text)})
            changed.append(f'  {path} [{label}]: {"/".join(olds)} -> {val}（{n} 處）')
            docs[path] = new_text
        continue
    m = re.search(pat, text)
    if not m:
        # **這裡以前是 `continue`。** 對不上錨點的規則就這樣靜靜跳過，
        # 然後這支工具照樣印出「所有衍生數字都已一致」、exit 0 —— 而 CI 是紅的。
        #
        # **一條找不到錨點的同步規則 = 一條死掉的規則。**
        # 而一個「規則死了還發綠燈」的工具，比沒有工具更糟：
        # 它讓我以為數字有人在顧。**對不上就硬失敗。**
        dead_rules.append(f'  {path} 找不到錨點：{label}\n       pattern: {pat}')
        continue
    # val 可以是單一數字（更新第 1 個 capture group），或一個 tuple（依序更新多個 group，
    # 例如三級來源那列同時更新分子與分母）。
    vals = val if isinstance(val, tuple) else (val,)
    if all(m.group(i + 1) == str(v) for i, v in enumerate(vals)):
        continue
    changed.append(
        f'  {path} [{label}]: '
        + ' / '.join(m.group(i + 1) for i in range(len(vals)))
        + ' -> ' + ' / '.join(str(v) for v in vals)
    )
    # 由右往左替換，較前面的 span 才不會位移
    for i in range(len(vals) - 1, -1, -1):
        s, e = m.span(i + 1)
        text = text[:s] + str(vals[i]) + text[e:]
    docs[path] = text

if dead_rules:
    print('=' * 70)
    print('有同步規則對不上錨點 —— 它守的那個數字**現在沒人顧**：')
    print('\n'.join(dead_rules))
    print('\n**不要改規則去遷就文件的措辭，也不要刪掉規則。**')
    print('把錨點綁回結構（列首的標籤），或確認那個數字是不是被誰刪掉了。')
    sys.exit(1)

print('=' * 70)
for k, v in N.items():
    print(f'  {k:16} = {v}')
print('=' * 70)

if not changed:
    print('  所有衍生數字都已一致')
    sys.exit(0)

print('  需要同步：')
for c in changed:
    print(c)

if CHECK:
    print('\n  --check 模式：有不一致，未寫檔')
    sys.exit(1)

json.dump(ds, open(DS_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
for path, text in docs.items():
    open(path, 'w', encoding='utf-8').write(text)
print('\n  已寫回')
