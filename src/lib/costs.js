// 費用の明細管理：定数と計算
export const TAX = 0.1

export const BUCKETS = [
  { key: 'land', label: '土地', color: '#a16207' },
  { key: 'building', label: '建物', color: '#3f6212' },
  { key: 'exterior', label: '外構・引込', color: '#0f766e' },
  { key: 'fees', label: '諸経費', color: '#6d28d9' },
  { key: 'living', label: '暮らしの準備', color: '#be185d' },
]
export const bucketLabel = (k) => BUCKETS.find((b) => b.key === k)?.label || k

// 状態（金額の確からしさ）。確かな順
export const STATUSES = [
  { key: 'contract', label: '契約・確定', short: '確定', cls: 'bg-moss text-white', bar: '#3f6212' },
  { key: 'estimate', label: '見積', short: '見積', cls: 'bg-sky-600 text-white', bar: '#0284c7' },
  { key: 'rough', label: '概算', short: '概算', cls: 'bg-amber-500 text-white', bar: '#f59e0b' },
  { key: 'budget', label: '予算（仮置き）', short: '仮', cls: 'bg-rose-500 text-white', bar: '#f43f5e' },
]
export const statusOf = (k) => STATUSES.find((s) => s.key === k) || STATUSES[1]

export const SOURCES = [
  { key: 'own', label: '自己資金', cls: 'bg-emerald-100 text-emerald-800' },
  { key: 'loan', label: '住宅ローン', cls: 'bg-sky-100 text-sky-800' },
  { key: 'bridge', label: 'つなぎ融資', cls: 'bg-violet-100 text-violet-800' },
  { key: 'tbd', label: '未定', cls: 'bg-stone-200 text-stone-700' },
]
export const sourceOf = (k) => SOURCES.find((s) => s.key === k) || SOURCES[3]

export const VE_STATUSES = [
  { key: 'idea', label: '案', cls: 'bg-stone-200 text-stone-700' },
  { key: 'considering', label: '検討中', cls: 'bg-amber-100 text-amber-800' },
  { key: 'adopted', label: '採用', cls: 'bg-moss text-white' },
  { key: 'reflected', label: '見積に反映済', cls: 'bg-sky-100 text-sky-800' },
  { key: 'rejected', label: '見送り', cls: 'bg-stone-100 text-stone-400 line-through' },
]
export const veStatusOf = (k) => VE_STATUSES.find((s) => s.key === k) || VE_STATUSES[0]

// 見積にまだ入っていないことが多い費用
export const CHECKS = [
  { key: 'aircon', label: 'エアコン本体・取付', bucket: 'living', hint: 'BESSの見積に含まれていない（メモ）' },
  { key: 'antenna', label: 'TVアンテナ・光回線の引込', bucket: 'living', hint: 'BESSの見積に含まれていない（メモ）' },
  { key: 'intercom', label: 'インターホン本体', bucket: 'exterior', hint: '外構の見積は「支給品」の施工費のみ' },
  { key: 'survey', label: '地盤調査', bucket: 'building', hint: '地盤改良（予算）の前に必要。見積に入っているか確認' },
  { key: 'bridge', label: 'つなぎ融資の利息・手数料', bucket: 'fees', hint: '完成前の支払い（契約・着工・上棟）を借入で払う場合' },
  { key: 'loan_stamp', label: '金銭消費貸借契約の印紙代', bucket: 'fees', hint: 'ローン契約書の印紙（電子契約なら不要のことも）' },
  { key: 'mortgage', label: '抵当権設定登記・司法書士報酬', bucket: 'fees', hint: '「建物保存登記」に含まれるか確認' },
  { key: 'earthquake', label: '地震保険', bucket: 'fees', hint: '火災保険（予算10万）に含まれるか確認' },
  { key: 'danshin', label: '団信の上乗せ（がん団信など）', bucket: 'fees', hint: '金利の上乗せとして毎月の返済に効く' },
  { key: 'acq_tax', label: '不動産取得税', bucket: 'fees', hint: '軽減で0円のことも。申告が必要' },
  { key: 'prop_tax', label: '固定資産税・都市計画税の日割り精算', bucket: 'land', hint: '土地の引き渡し時に売主へ' },
  { key: 'boundary', label: '確定測量・境界', bucket: 'land', hint: '売主負担か確認' },
  { key: 'ceremony', label: '地鎮祭・上棟式', bucket: 'living', hint: '' },
  { key: 'neighbors', label: '近隣あいさつ・差し入れ', bucket: 'living', hint: '' },
  { key: 'furniture', label: '家具・家電', bucket: 'living', hint: '下の「家具・家電とDIYの品目」で管理', list: true },
  { key: 'woodstove', label: '薪ストーブまわり（煙突掃除・薪・薪棚）', bucket: 'living', hint: '本体工事（予算180万）以外の分' },
  { key: 'shed', label: '物置', bucket: 'exterior', hint: '' },
  { key: 'moving', label: '引越し', bucket: 'living', hint: '' },
  { key: 'temp_house', label: '仮住まい・家賃の重なり', bucket: 'living', hint: '今の住まいの退去時期と引き渡しの差' },
  { key: 'disposal', label: '粗大ごみ・不用品の処分', bucket: 'living', hint: '' },
]

// 採用している行か（チェックを外した行は集計から除く）
export const isAdopted = (it) => it.adopted !== false

// 合計に使う見積書か（建物のパターンで「合計に使う」を外したものは除く）
export const inTotal = (d) => d.in_total !== false
// パターンの呼び名
export const patternLabel = (d) => d.pattern_name || d.vendor || '（名前なし）'

const n = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? 0 : Number(v))

// 明細1行の金額（見積書の表記のまま。税抜の見積書なら税抜）
export const lineAmount = (it) => (it.amount !== '' && it.amount != null ? n(it.amount) : Math.round(n(it.qty) * n(it.unit_price)))

// 明細1行の税込額
export const lineTaxed = (it, doc) => {
  const a = lineAmount(it)
  return doc.tax_mode === 'excl' && it.taxable !== false ? a * (1 + TAX) : a
}

// 見積書の合計（税抜の見積書は、課税分の合計に消費税（1円未満切り捨て）を足す）
export function docTotals(doc, items) {
  const rows = items.filter((i) => i.doc_id === doc.id && isAdopted(i))
  const taxable = rows.filter((i) => i.taxable !== false).reduce((t, i) => t + lineAmount(i), 0)
  const free = rows.filter((i) => i.taxable === false).reduce((t, i) => t + lineAmount(i), 0)
  const tax = doc.tax_mode === 'excl' ? Math.floor(taxable * TAX) : 0
  return { base: taxable + free, taxable, free, tax, total: taxable + free + tax, count: rows.length }
}

// 全体の集計
export function costSummary({ docs, items, ve, checks, furnishYen }) {
  const byBucket = Object.fromEntries(BUCKETS.map((b) => [b.key, 0]))
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s.key, 0]))
  let total = 0
  for (const d of docs.filter(inTotal)) {
    const t = docTotals(d, items)
    total += t.total
    // 区分・状態ごとは1行ずつ税込にして配る（端数は見積書の区分・状態へ）
    let spread = 0
    for (const it of items.filter((i) => i.doc_id === d.id && isAdopted(i))) {
      const v = lineTaxed(it, d)
      spread += v
      byBucket[it.bucket || d.bucket] += v
      byStatus[it.status || d.status] += v
    }
    byBucket[d.bucket] += t.total - spread
    byStatus[d.status] += t.total - spread
  }
  // 抜け漏れチェックで見込み額を入れたもの（仮置き）
  let checksTotal = 0
  for (const c of CHECKS) {
    const s = checks?.[c.key]
    if (c.list) continue
    if (s?.state === 'added' && n(s.amount)) { checksTotal += n(s.amount); byBucket[c.bucket] += n(s.amount); byStatus.budget += n(s.amount) }
  }
  // 家具・家電・DIYの品目リスト
  if (furnishYen) { byBucket.living += furnishYen; byStatus.budget += furnishYen }
  total += checksTotal + (furnishYen || 0)
  const veSum = (st) => ve.filter((v) => v.status === st).reduce((t, v) => t + n(v.delta), 0)
  const adopted = veSum('adopted')
  const considering = veSum('considering') + veSum('idea')
  return {
    total, // 見積・見込みの合計
    withVe: total + adopted, // 採用したVE・CDを反映
    adopted, considering,
    byBucket, byStatus, checksTotal,
  }
}

export const yen = (v) => `${Math.round(n(v)).toLocaleString()}円`
export const man = (v) => {
  const x = n(v) / 10000
  return `${(Math.round(x * 10) / 10).toLocaleString()}万円`
}
export const manSigned = (v) => (n(v) > 0 ? '+' : n(v) < 0 ? '−' : '') + man(Math.abs(n(v)))
