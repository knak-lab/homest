import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { FURNISH_CATS, FURNISH_SEED, FURNISH_AREAS, guessArea, furnishTotals, itemTotal, migrateAreas } from './furnishItems'
import DiyView from './DiyView'
import { useCosts, DocList, PaymentsView, VeView, ChecksView, importCosts, ImportButton, StatusBar } from './Costs'
import { costSummary, BUCKETS, STATUSES, CHECKS, man as manYen } from '../lib/costs'

// 予算：土地・建物の総額と借入額の試算。お金ちゃんの「家」タブにも埋め込んで同じ画面を表示する
const M2_PER_TSUBO = 3.305785
const FIELDS = ['land_price', 'land_area', 'coverage_ratio', 'tsubo_price', 'down_payment', 'misc_cost', 'gift']
const EMPTY = { land_id: null, builder_id: null, land_price: '', land_area: '', coverage_ratio: '', tsubo_price: '', down_payment: '', misc_cost: '', gift: '' }

// 諸経費の内訳（家づくりの総額チェックの項目）。build: 建物の工事費の一部（住宅ローン控除の対象に入る）
export const MISC_ITEMS = [
  { key: 'option',     label: 'オプション工事', note: '標準仕様からの追加・変更', build: true },
  { key: 'ancillary',  label: '付帯工事', note: '仮設工事・屋外給排水・ガス工事など（本体の約10〜20%）', build: true, rate: [0.1, 0.2] },
  { key: 'other_work', label: 'その他の工事', note: '構造計算・測量・建築確認申請・地盤改良など', build: true },
  { key: 'tax',        label: '消費税', note: '坪単価が税抜のときだけ（工事費の10%）', build: true },
  { key: 'separate',   label: '別途工事', note: '外構・空調設備・カーテン・照明など' },
  { key: 'fees',       label: '諸費用', note: 'ローン諸費用・火災保険・登記など' },
  // 土地関係費用（不動産会社の住宅購入計画書の「購入諸経費」に合わせた内訳）。土地代金は土地の欄
  { key: 'land_broker',   group: 'land', label: '仲介手数料', note: '土地価格×3%＋6万円＋消費税が上限' },
  { key: 'land_office',   group: 'land', label: '事務手数料', note: '不動産会社の手数料' },
  { key: 'land_register', group: 'land', label: '土地登記費用', note: '所有権移転・先行登記・司法書士' },
  { key: 'land_stamp',    group: 'land', label: '売買契約印紙代', note: '' },
  { key: 'land_tax',      group: 'land', label: '固定資産税・都市計画税の日割り', note: '引き渡し日から年末までの分を売主に払う' },
  { key: 'land_develop',  group: 'land', label: '開発申請費用', note: '' },
  { key: 'land_arakawa',  group: 'land', label: '荒川右岸申請費用', note: '雨水の流出を抑える申請など' },
  { key: 'land_sewer',    group: 'land', label: '受益者負担金（本下水）', note: '市役所' },
  { key: 'land_water',    group: 'land', label: '上水道加入金', note: '市役所' },
  { key: 'land_grading',  group: 'land', label: '造成費用', note: '' },
  { key: 'land_loan',     group: 'land', label: '土地の融資諸経費', note: '銀行保証料・事務手数料・金消契約印紙代など（土地の分）' },
  { key: 'land_reserve',  group: 'land', label: '予備費（土地）', note: '' },
  { key: 'land_fees',     group: 'land', label: 'その他（土地）', note: '' },
  { key: 'furniture',  label: '家具・家電', note: '', list: 'furniture' },
  { key: 'diy',        label: 'DIY（外構・植栽など）', note: '柵・ゲート・薪棚・駐輪場・植栽・すのこベンチ', list: 'diy' },
  { key: 'moving',     label: '引越し', note: '' },
]

const num = (v) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0
const fmtMan = (n) => (n ? `${(Math.round(n * 10) / 10).toLocaleString()}万円` : '—')
const fmtInput = (v) => (v === '' || v == null ? '' : Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 2 }))

// 金額・面積などを計算する（お金ちゃん側にも同じ値を渡す）
export function calcPlan(p) {
  const area = num(p.land_area)
  const coverage = num(p.coverage_ratio)
  const buildingTsubo = area > 0 && coverage > 0 ? Math.round((area * coverage) / 100 / M2_PER_TSUBO * 10) / 10 : 0
  const buildingPrice = buildingTsubo * num(p.tsubo_price)
  const landPrice = num(p.land_price)
  // 諸経費も借入金に入れ、頭金で相殺する：借入金＝土地＋建物＋諸経費−頭金。空なら null（お金ちゃんは諸経費率で計算）
  // 内訳が入っていれば、その合計を諸経費にする（なければ諸経費の欄の値）
  const items = p.misc_items || {}
  const hasItems = MISC_ITEMS.some((it) => num(items[it.key]) > 0)
  const itemsTotal = MISC_ITEMS.reduce((t, it) => t + num(items[it.key]), 0)
  const buildExtra = MISC_ITEMS.reduce((t, it) => t + (it.build ? num(items[it.key]) : 0), 0)
  const miscCost = hasItems ? itemsTotal : (p.misc_cost === '' || p.misc_cost == null ? null : num(p.misc_cost))
  const total = landPrice + buildingPrice + (miscCost || 0)
  const downPayment = num(p.down_payment)
  // 贈与（親などからの住宅取得資金）は頭金に充てる。頭金のうち自分の預金から出すのは 頭金−贈与
  const gift = num(p.gift)
  return {
    buildingTsubo, buildingPrice, landPrice, total, downPayment, miscCost, gift, hasItems, buildExtra: hasItems ? buildExtra : 0,
    ownCash: Math.max(0, downPayment - gift),
    loan: total - downPayment,
  }
}

export default function Budget({ ctx, embedded }) {
  const hid = ctx.household.id
  const [plan, setPlan] = useState(null) // null = 読み込み中
  const [lands, setLands] = useState([])
  const [builders, setBuilders] = useState([])
  const [status, setStatus] = useState('') // '' | saving | saved | error
  const dirty = useRef(false)
  const exists = useRef(false)
  const rootRef = useRef(null)

  const load = useCallback(async () => {
    if (dirty.current) return // 入力中は読み込み直さない
    const [p, l, b] = await Promise.all([
      supabase.from('house_plans').select('*').eq('household_id', hid).maybeSingle(),
      supabase.from('lands').select('id,name,price,tsubo,status').eq('household_id', hid).order('created_at'),
      supabase.from('builders').select('id,name,branch,tsubo_price,estimate,status').eq('household_id', hid).order('created_at'),
    ])
    if (p.error) return setStatus('error')
    exists.current = Boolean(p.data)
    setPlan(p.data
      ? { ...EMPTY, ...Object.fromEntries(Object.entries(p.data).map(([k, v]) => [k, v ?? (FIELDS.includes(k) ? '' : v)])), misc_items: p.data.misc_items || {}, furnish_items: migrateAreas(p.data.furnish_items) || null, cost_checks: p.data.cost_checks || {} }
      : { ...EMPTY, misc_items: {}, furnish_items: null, cost_checks: {} })
    setLands(l.data || [])
    setBuilders(b.data || [])
  }, [hid])

  useEffect(() => {
    load()
    const onVis = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [load])

  // 入力が止まったら保存
  useEffect(() => {
    if (!plan || !dirty.current) return
    setStatus('saving')
    const t = setTimeout(async () => {
      const row = { household_id: hid, land_id: plan.land_id, builder_id: plan.builder_id, updated_at: new Date().toISOString() }
      FIELDS.forEach((k) => { row[k] = plan[k] === '' ? null : num(plan[k]) })
      // 内訳が入っていれば、その合計を諸経費として保存する（お金ちゃん側の古い版でも同じ額になるように）
      const items = Object.fromEntries(Object.entries(plan.misc_items || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, num(v)]))
      row.misc_items = Object.keys(items).length ? items : null
      const rr = calcPlan(plan)
      if (rr.hasItems) row.misc_cost = rr.miscCost
      row.furnish_items = plan.furnish_items?.length ? plan.furnish_items : null
      row.cost_checks = plan.cost_checks && Object.keys(plan.cost_checks).length ? plan.cost_checks : null
      let { error } = await supabase.from('house_plans').upsert(row)
      // 諸経費（migration 0008）・贈与（0009）の列がまだ無いデータベースでは、その列だけ外して保存する
      const dropped = []
      for (const col of ['misc_cost', 'gift', 'misc_items', 'furnish_items', 'cost_checks']) {
        if (!error || !String(error.message || '').includes(col)) continue
        delete row[col]
        dropped.push(col)
        ;({ error } = await supabase.from('house_plans').upsert(row))
      }
      if (!error && dropped.some((c) => (c === 'misc_items' ? rr.hasItems : c === 'furnish_items' ? Boolean(plan.furnish_items?.length) : c === 'cost_checks' ? Boolean(row.cost_checks) : plan[c] !== '' && plan[c] != null))) {
        dirty.current = false; exists.current = true; return setStatus('nomisc')
      }
      dirty.current = false
      if (error) return setStatus('error')
      exists.current = true
      setStatus('saved')
    }, 800)
    return () => clearTimeout(t)
  }, [plan, hid])

  const update = (patch) => { dirty.current = true; setPlan((p) => ({ ...p, ...patch })) }
  // 品目リストを変えたら、カテゴリごとの合計（万円）を諸経費の内訳に入れる → お金ちゃんにもそのまま渡る
  const setFurnish = (list) => {
    const t = furnishTotals(list)
    dirty.current = true
    setPlan((p) => {
      const mi = { ...(p.misc_items || {}) }
      FURNISH_CATS.forEach((c) => { mi[c.key] = list.some((x) => x.cat === c.key) ? Math.round(t[c.key] / 1000) / 10 : '' })
      return { ...p, furnish_items: list, misc_items: mi }
    })
  }

  // 埋め込み時：親（お金ちゃん）へ高さと計算結果を伝える。まだ予算がなければ親から初期値を受け取る
  const costs = useCosts(hid)
  // 予算の中のタブは、最後に開いていたものから
  const [sub, setSubRaw] = useState(() => { try { return localStorage.getItem('homest.budgetSub') || 'items' } catch { return 'items' } })
  const setSub = (v) => { setSubRaw(v); try { localStorage.setItem('homest.budgetSub', v) } catch { /* 保存できなくても動く */ } }
  const furnishYen = plan ? furnishTotals(plan.furnish_items).all : 0
  const detail = costs.state === 'ready' && costs.docs.length > 0
  const summary = useMemo(() => (plan && detail
    ? costSummary({ docs: costs.docs, items: costs.items, ve: costs.ve, checks: plan.cost_checks, furnishYen })
    : null), [plan, detail, costs.docs, costs.items, costs.ve, furnishYen])
  // 明細があるときは明細の合計（採用したVE・CDを反映）を使う。お金ちゃんにも同じ形で渡す
  const result = useMemo(() => {
    if (!plan) return null
    const base = calcPlan(plan)
    if (!summary) return base
    const total = summary.withVe / 10000
    const landPrice = summary.byBucket.land / 10000
    const buildingPrice = summary.byBucket.building / 10000
    return {
      ...base, buildingTsubo: 0, buildingPrice, landPrice, total,
      miscCost: total - landPrice - buildingPrice, hasItems: true, buildExtra: 0, fromCosts: true,
      // 暮らしの準備（家具・家電・引越しなど）。諸経費に含めたまま、別にも渡す（お金ちゃんは購入の年の一時的な出費として扱う）
      livingCost: summary.byBucket.living / 10000,
      loan: total - base.downPayment,
    }
  }, [plan, summary])
  const loaded = plan !== null
  useEffect(() => {
    if (!embedded || !result) return
    window.parent.postMessage({ type: 'homest:plan', plan: result }, window.location.origin)
  }, [embedded, result])
  useEffect(() => {
    const el = rootRef.current
    if (!embedded || !el) return
    const post = () => window.parent.postMessage({ type: 'homest:height', height: el.offsetHeight }, window.location.origin)
    const ro = new ResizeObserver(post)
    ro.observe(el)
    post()
    return () => ro.disconnect()
  }, [embedded, loaded])
  useEffect(() => {
    if (!embedded || !loaded || exists.current) return
    const onMsg = (e) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'homest:seed' || exists.current) return
      const s = e.data.data || {}
      const patch = {}
      FIELDS.forEach((k) => { if (s[k] !== '' && s[k] != null && num(s[k])) patch[k] = num(s[k]) })
      if (Object.keys(patch).length) update(patch)
    }
    window.addEventListener('message', onMsg)
    window.parent.postMessage({ type: 'homest:need-seed' }, window.location.origin)
    return () => window.removeEventListener('message', onMsg)
  }, [embedded, loaded])

  if (!plan) return <p className="p-6 text-center text-sm text-stone-500">読み込み中…</p>

  const r = result
  const landFeesTotal = MISC_ITEMS.reduce((t, it) => t + (it.group === 'land' ? num(plan.misc_items?.[it.key]) : 0), 0)
  const land = lands.find((x) => x.id === plan.land_id)
  const builder = builders.find((x) => x.id === plan.builder_id)

  const pickLand = (id) => {
    const l = lands.find((x) => x.id === id)
    update({ land_id: id || null, ...(l ? { land_price: l.price ?? '', land_area: l.tsubo != null ? Math.round(l.tsubo * M2_PER_TSUBO * 100) / 100 : '' } : {}) })
  }
  const pickBuilder = (id) => {
    const b = builders.find((x) => x.id === id)
    update({ builder_id: id || null, ...(b && b.tsubo_price != null ? { tsubo_price: b.tsubo_price } : {}) })
  }

  const setChecks = (v) => update({ cost_checks: v })
  // 取り込み：見積（homest-costs）と DIYの詳細見積（homest-diy）の両方を受け付ける
  const doImport = (text) => {
    let d = null
    try { d = JSON.parse(text) } catch { /* importCosts が知らせる */ }
    if (d?.format === 'homest-diy') return importDiy(d)
    return importCosts(hid, text, costs, { checks: plan.cost_checks, setChecks, plan, update })
  }
  // 家具・DIYの品目を取り込む（同じ名前の品目があれば置き換え、なければ追加）
  // cat が 'furniture' なら家具（単価×数量・エリア）、省略時は DIY の詳細見積（parts）
  const importDiy = (d) => {
    const list = plan.furnish_items || []
    const rid = () => Math.random().toString(36).slice(2, 10)
    let next = [...list]
    const msgs = []
    const cats = new Set()
    for (const it of d.items || []) {
      const cat = it.cat === 'furniture' ? 'furniture' : 'diy'
      cats.add(cat)
      const key = it.match || it.name
      const idx = next.findIndex((x) => x.cat === cat && (x.name === it.name || (key && x.name.includes(key))))
      const parts = (it.parts || []).map((pt) => ({ id: rid(), kind: pt.kind || '材料', name: pt.name || '', spec: pt.spec || '', qty: pt.qty ?? 1, unit: pt.unit || '', price: pt.price ?? '', on: pt.on !== false }))
      const fields = {
        name: it.name, on: true,
        ...(it.note != null ? { note: it.note } : {}),
        ...(it.url != null ? { url: it.url } : {}),
        ...(it.qty != null ? { qty: it.qty } : {}),
        ...(it.price != null ? { price: it.price } : {}),
        ...(cat === 'furniture' && it.area ? { area: it.area } : {}),
        ...(parts.length || cat === 'diy' ? { parts } : {}),
      }
      const what = parts.length ? `${parts.length}行の明細` : `${((Number(it.qty) || 1) * (Number(it.price) || 0)).toLocaleString()}円`
      const where = cat === 'furniture' ? `家具${it.area ? `（${it.area}）` : ''}` : 'DIY'
      if (idx >= 0) {
        msgs.push(`${where}「${next[idx].name}」を${what}で置き換え`)
        next[idx] = { ...next[idx], ...fields, name: it.name || next[idx].name }
      } else {
        msgs.push(`${where}に「${it.name}」を${what}で追加`)
        next = [...next, { id: rid(), cat, qty: 1, price: '', url: '', note: '', ...(cat === 'furniture' ? { area: '' } : {}), ...fields, name: it.name || '' }]
      }
    }
    if (!msgs.length) return alert('取り込む品目がありません')
    if (!confirm(`品目を取り込みます\n・${msgs.join('\n・')}`)) return
    setFurnish(next)
    setSub(cats.has('diy') ? 'diy' : 'furniture')
  }
  // 予算の中身をファイルに書き出す（Claudeに見せて突き合わせる用。見積・明細・支払い・VE・抜け漏れ・品目・集計）
  const exportAll = () => {
    const data = {
      format: 'homest-costs-export', exported_at: new Date().toISOString(),
      summary: summary && { ...summary, total_man: summary.total / 10000, withVe_man: summary.withVe / 10000 },
      funds: { down_payment_man: plan.down_payment, gift_man: plan.gift, loan_man: result?.loan },
      docs: costs.docs, items: costs.items, payments: costs.payments, ve: costs.ve,
      checks: plan.cost_checks, furnish_items: plan.furnish_items,
    }
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `homest-予算-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const importBtn = (
    <span className="flex gap-2">
      <ImportButton onFile={doImport} className="rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-600">📥 取り込み</ImportButton>
      {costs.docs.length > 0 && <button type="button" onClick={exportAll} className="rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-600">📤 書き出し</button>}
    </span>
  )
  const statusText = (
    <span className={`text-xs ${status === 'error' || status === 'nomisc' ? 'text-rose-600' : 'text-stone-400'}`}>
      {status === 'saving' ? '保存中…' : status === 'saved' ? '✓ 保存済み' : status === 'error' ? '保存できませんでした' : status === 'nomisc' ? '一部の欄が保存できません（データベースの更新が必要）' : ''}
    </span>
  )

  if (detail) {
    const sm = summary
    const openChecks = CHECKS.filter((k) => !k.list && !plan.cost_checks?.[k.key]?.state).length
    const SUBS = [
      { id: 'funds', label: '資金' },
      { id: 'items', label: '明細' },
      { id: 'furniture', label: '家具' },
      { id: 'diy', label: 'DIY' },
      { id: 'pay', label: '支払い' },
      { id: 've', label: 'VE・CD' },
      { id: 'checks', label: '抜け漏れ', badge: openChecks },
    ]
    return (
      <div ref={rootRef} className={embedded ? 'p-3' : 'absolute inset-0 overflow-y-auto p-3 pb-24'}>
        <div className="mx-auto max-w-xl space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-moss">🏡 予算</h2>
            {statusText}
          </div>

          <section className="rounded-xl bg-moss p-4 text-white shadow-sm">
            <p className="text-xs opacity-80">総額{sm.adopted ? '（採用したVE・CDを反映）' : ''}</p>
            <p className="text-2xl font-black">{manYen(sm.withVe)}</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div><p className="opacity-80">頭金（自己資金）</p><p className="text-base font-bold">{fmtMan(r.downPayment)}</p></div>
              <div><p className="opacity-80">借入金</p><p className={`text-base font-bold ${r.loan < 0 ? 'text-rose-200' : ''}`}>{fmtMan(r.loan)}</p></div>
            </div>
            <div className="mt-3 space-y-0.5 text-xs">
              {BUCKETS.map((b) => sm.byBucket[b.key] ? (
                <div key={b.key} className="flex justify-between"><span className="opacity-80">{b.label}</span><span>{manYen(sm.byBucket[b.key])}</span></div>
              ) : null)}
              {sm.adopted !== 0 && <div className="flex justify-between"><span className="opacity-80">VE・CD（採用）</span><span>{sm.adopted < 0 ? '−' : '+'}{manYen(Math.abs(sm.adopted))}</span></div>}
            </div>
            <div className="mt-3"><StatusBar byStatus={sm.byStatus} total={sm.total} /></div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
              {STATUSES.map((s) => sm.byStatus[s.key] ? (
                <span key={s.key}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: s.bar }} />{s.short} {manYen(sm.byStatus[s.key])}</span>
              ) : null)}
            </div>
            {sm.byStatus.budget > 0 && <p className="mt-1 text-[11px] opacity-80">「仮」は予算として仮置きの金額。見積が出たら置き換えましょう</p>}
          </section>

          <div className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto bg-paper/95 px-1 py-1 backdrop-blur">
            {SUBS.map((t) => (
              <button key={t.id} onClick={() => setSub(t.id)}
                className={`relative shrink-0 rounded-full px-3.5 py-1.5 text-sm ${sub === t.id ? 'bg-ink font-bold text-white' : 'bg-white text-stone-600 shadow-sm'}`}>
                {t.label}
                {t.badge ? <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{t.badge}</span> : null}
              </button>
            ))}
          </div>

          {sub === 'items' && (
            <DocList hid={hid} c={costs} checks={plan.cost_checks} furnishYen={furnishYen} importButton={importBtn}
              furnishBy={FURNISH_CATS.map((fc) => ({ key: fc.key, label: fc.label.replace(/（.*）/, ''), yen: furnishTotals(plan.furnish_items)[fc.key] || 0 }))}
              onGo={(to, anchor) => {
                setSub(to)
                setTimeout(() => {
                  const el = anchor ? document.getElementById(anchor) : rootRef.current
                  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }, 50)
              }} />
          )}
          {sub === 'pay' && <PaymentsView hid={hid} c={costs} />}
          {sub === 've' && <VeView hid={hid} c={costs} summary={sm} />}
          {sub === 'checks' && <ChecksView checks={plan.cost_checks} setChecks={setChecks} furnishYen={furnishYen} />}
          {sub === 'diy' && <DiyView list={plan.furnish_items} setList={setFurnish} importButton={
            <ImportButton onFile={doImport} className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs text-stone-600">📥 取り込み</ImportButton>
          } />}
          {sub === 'furniture' && (
            <div className="space-y-2">
              <div className="flex justify-end">
                <ImportButton onFile={doImport} className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs text-stone-600">📥 取り込み</ImportButton>
              </div>
              <FurnishSection list={plan.furnish_items} setList={setFurnish} only="furniture" />
            </div>
          )}
          {sub === 'funds' && (
            <>
              <section className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
                <h3 className="text-sm font-bold">💰 資金</h3>
                <Row label="総額"><span className="font-bold">{fmtMan(r.total)}</span></Row>
                <FundSources plan={plan} update={update} />
                <Row label="借入金（総額−頭金）"><span className={`font-bold ${r.loan < 0 ? 'text-rose-600' : ''}`}>{fmtMan(r.loan)}</span></Row>
              </section>
            </>
          )}
          <p className="text-center text-[11px] text-stone-400">homest とお金ちゃんの「家」タブで同じ内容を表示しています</p>
        </div>
      </div>
    )
  }

  return (
    <div ref={rootRef} className={embedded ? 'p-3' : 'absolute inset-0 overflow-y-auto p-3 pb-24'}>
      <div className="mx-auto max-w-xl space-y-3">
        {costs.state === 'missing' ? (
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
            見積の明細で管理するには、データベースの更新（supabase/migrations/0012_costs.sql）を Supabase の SQL Editor で一度実行してください
          </section>
        ) : costs.state === 'ready' && (
          <section className="space-y-2 rounded-xl border border-moss/40 bg-white p-3 shadow-sm">
            <p className="text-sm font-bold">🧾 見積の明細で管理する</p>
            <p className="text-[11px] text-stone-500">見積書を入れると、下の坪単価の試算の代わりに明細の合計が総額になります（お金ちゃんにも反映）</p>
            <DocList hid={hid} c={costs} checks={plan.cost_checks} furnishYen={0} importButton={importBtn} />
          </section>
        )}
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black text-moss">🏡 予算</h2>
          <span className={`text-xs ${status === 'error' || status === 'nomisc' ? 'text-rose-600' : 'text-stone-400'}`}>
            {status === 'saving' ? '保存中…' : status === 'saved' ? '✓ 保存済み' : status === 'error' ? '保存できませんでした' : status === 'nomisc' ? '諸経費・内訳・贈与が保存できません（データベースの更新が必要）' : ''}
          </span>
        </div>

        <section className="rounded-xl bg-moss p-4 text-white shadow-sm">
          <p className="text-xs opacity-80">購入総額</p>
          <p className="text-2xl font-black">{fmtMan(r.total)}</p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div><p className="opacity-80">頭金</p><p className="text-base font-bold">{fmtMan(r.downPayment)}</p></div>
            <div><p className="opacity-80">借入金</p><p className={`text-base font-bold ${r.loan < 0 ? 'text-rose-200' : ''}`}>{r.total ? fmtMan(r.loan) : '—'}</p></div>
          </div>
          {r.miscCost ? <p className="mt-2 text-xs opacity-80">うち諸経費（支出）{fmtMan(r.miscCost)}</p> : null}
        </section>

        <section className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
          <h3 className="text-sm font-bold">🗺️ 土地</h3>
          <Select label="候補地から選ぶ" value={plan.land_id} onChange={pickLand}
            options={lands.map((l) => ({ id: l.id, label: `${l.name}${l.price != null ? `（${Number(l.price).toLocaleString()}万円${l.tsubo != null ? `・${l.tsubo}坪` : ''}）` : ''}${l.status === '見送り' ? '［見送り］' : ''}` }))} />
          <NumRow label="土地代" unit="万円" value={plan.land_price} onChange={(v) => update({ land_price: v })} />
          <NumRow label="面積" unit="m²" value={plan.land_area} onChange={(v) => update({ land_area: v })}
            hint={num(plan.land_area) ? `${Math.round(num(plan.land_area) / M2_PER_TSUBO * 10) / 10}坪` : ''} />
          {land && <p className="text-[11px] text-stone-400">候補地「{land.name}」の価格・坪数を入れました。手で書き換えもできます。</p>}
        </section>

        <section className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
          <h3 className="text-sm font-bold">🏠 建物</h3>
          <Select label="建築会社から選ぶ" value={plan.builder_id} onChange={pickBuilder}
            options={builders.map((b) => ({ id: b.id, label: `${b.name}${b.branch ? ` ${b.branch}` : ''}${b.tsubo_price != null ? `（坪${b.tsubo_price}万円）` : ''}${b.status === '見送り' ? '［見送り］' : ''}` }))} />
          <NumRow label="建ぺい率" unit="%" value={plan.coverage_ratio} onChange={(v) => update({ coverage_ratio: v })} />
          <Row label="建坪">{r.buildingTsubo ? `${r.buildingTsubo}坪` : '—'}<span className="ml-1 text-[11px] text-stone-400">{r.buildingTsubo ? '面積 × 建ぺい率 ÷ 3.306' : ''}</span></Row>
          <NumRow label="坪単価" unit="万円/坪" value={plan.tsubo_price} onChange={(v) => update({ tsubo_price: v })} />
          <Row label="建物代"><span className="font-bold">{fmtMan(r.buildingPrice)}</span></Row>
          {builder?.estimate != null && (
            <p className="text-[11px] text-stone-500">参考：{builder.name}の見積・概算 {Number(builder.estimate).toLocaleString()}万円</p>
          )}
        </section>

        <section className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
          <h3 className="text-sm font-bold">💰 資金</h3>
          {r.hasItems ? (
            <Row label="諸経費"><span className="font-bold">{fmtMan(r.miscCost)}</span><span className="ml-1 text-[11px] text-stone-400">内訳の合計</span></Row>
          ) : (
            <NumRow label="諸経費" unit="万円" value={plan.misc_cost} onChange={(v) => update({ misc_cost: v })}
              hint={r.landPrice + r.buildingPrice ? `目安 ${fmtMan((r.landPrice + r.buildingPrice) * 0.07)}〜${fmtMan((r.landPrice + r.buildingPrice) * 0.1)}` : ''} />
          )}
          <details className="rounded-lg bg-stone-50 px-2 py-1" open={r.hasItems}>
            <summary className="cursor-pointer py-1 text-xs font-bold text-stone-600">諸経費の内訳を入れる</summary>
            {MISC_ITEMS.filter((it) => !it.group).map((it) => (
              <MiscRow key={it.key} it={it} plan={plan} update={update} r={r}
                locked={it.list && plan.furnish_items?.some((x) => x.cat === it.list)} />
            ))}
            <details className="my-1 rounded-lg border border-stone-200 bg-white px-2 py-1" open={landFeesTotal > 0}>
              <summary className="flex cursor-pointer items-center justify-between py-1 text-sm text-stone-600">
                <span>土地関係費用<span className="ml-1 text-[11px] text-stone-400">タップで内訳</span></span>
                <span className="font-bold">{landFeesTotal ? fmtMan(landFeesTotal) : '—'}</span>
              </summary>
              {MISC_ITEMS.filter((it) => it.group === 'land').map((it) => (
                <MiscRow key={it.key} it={it} plan={plan} update={update} r={r} />
              ))}
              <p className="pb-1 text-[11px] text-stone-400">不動産会社の「住宅購入計画書」の購入諸経費に合わせた項目です。土地代金は土地の欄に入れます</p>
            </details>
            <p className="pb-1 text-[11px] text-stone-400">1つでも入れると、合計が諸経費になります。本体工事は建物の欄、土地代金は土地の欄です</p>
          </details>
          <p className="text-[11px] text-stone-400">借入金に入れ、頭金で相殺します</p>
          <NumRow label="頭金" unit="万円" value={plan.down_payment} onChange={(v) => update({ down_payment: v })} />
          <NumRow label="うち贈与" unit="万円" value={plan.gift} onChange={(v) => update({ gift: v })} />
          <p className="text-[11px] text-stone-400">
            親などから受け取る住宅取得資金。頭金に充てます。非課税の特例（省エネ等住宅は1,000万円まで）は期限・入居時期の条件があり、
            翌年に贈与税の申告が必要です。税理士に確認を
          </p>
          {r.gift > 0 && (
            <Row label="頭金のうち自分の預金から"><span className="font-bold">{fmtMan(r.ownCash)}</span></Row>
          )}
          <Row label="借入金"><span className={`font-bold ${r.loan < 0 ? 'text-rose-600' : ''}`}>{r.total ? fmtMan(r.loan) : '—'}</span></Row>
        </section>

        <FurnishSection list={plan.furnish_items} setList={setFurnish} />

        <p className="text-center text-[11px] text-stone-400">homest とお金ちゃんの「家」タブで同じ内容を表示しています</p>
      </div>
    </div>
  )
}

// 諸経費の内訳の1行
function MiscRow({ it, plan, update, r, locked }) {
  if (locked) {
    return (
      <div>
        <Row label={it.label}><span className="font-bold">{fmtMan(num(plan.misc_items?.[it.key]))}</span></Row>
        <p className="-mt-1 mb-1 text-[11px] text-stone-400">下の「家具・家電とDIYの品目」の合計です</p>
      </div>
    )
  }
  return (
    <div>
      <NumRow label={it.label} unit="万円" value={plan.misc_items?.[it.key] ?? ''}
        onChange={(v) => update({ misc_items: { ...(plan.misc_items || {}), [it.key]: v } })}
        hint={it.rate && r.buildingPrice ? `目安 ${fmtMan(r.buildingPrice * it.rate[0])}〜${fmtMan(r.buildingPrice * it.rate[1])}` : ''} />
      {it.note && <p className="-mt-1 mb-1 text-[11px] text-stone-400">{it.note}</p>}
    </div>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 text-sm">
      <span className="text-stone-600">{label}</span>
      <span>{children}</span>
    </div>
  )
}

// 3桁区切りで表示する数値入力
// 頭金（自己資金）の内訳。合計を頭金に、「住宅贈与」の分を贈与として使う。内訳は cost_checks.__funds に保存
const FUNDS_KEY = '__funds'
const fid = () => Math.random().toString(36).slice(2, 10)
function FundSources({ plan, update }) {
  const saved = plan.cost_checks?.[FUNDS_KEY]
  const n = (v) => (v === '' || v == null ? 0 : Number(v) || 0)
  // まだ内訳がなければ、今の頭金・贈与から作る
  const rows = saved?.length ? saved : [
    { id: fid(), label: '自分の預金から', amount: n(plan.down_payment) - n(plan.gift) || '', kind: 'own' },
    { id: fid(), label: '住宅贈与', amount: plan.gift ?? '', kind: 'gift' },
    { id: fid(), label: 'お祝い（上尾）', amount: '', kind: 'other' },
    { id: fid(), label: 'お祝い（奈良）', amount: '', kind: 'other' },
  ]
  const save = (next) => {
    const total = next.reduce((t, x) => t + n(x.amount), 0)
    const gift = next.filter((x) => x.kind === 'gift').reduce((t, x) => t + n(x.amount), 0)
    update({ cost_checks: { ...(plan.cost_checks || {}), [FUNDS_KEY]: next }, down_payment: total, gift })
  }
  const edit = (id, patch) => save(rows.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  const total = rows.reduce((t, x) => t + n(x.amount), 0)
  return (
    <div className="rounded-lg bg-stone-50 p-2">
      <div className="flex min-h-9 items-center justify-between text-sm">
        <span className="font-bold text-stone-700">頭金（自己資金）</span>
        <span className="font-bold">{fmtMan(total)}</span>
      </div>
      <p className="mb-1 text-[11px] text-stone-400">下の合計です</p>
      {rows.map((x) => (
        <div key={x.id} className="flex items-center gap-1.5 py-1 text-sm">
          <input type="text" value={x.label} onChange={(e) => edit(x.id, { label: e.target.value })}
            className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-sm" />
          <MiniNum value={x.amount} onChange={(v) => edit(x.id, { amount: v })} />
          <span className="text-xs text-stone-500">万円</span>
          <button type="button" aria-label="削除" className="px-1 text-stone-400"
            onClick={() => { if (confirm(`「${x.label}」を消しますか？`)) save(rows.filter((y) => y.id !== x.id)) }}>✕</button>
        </div>
      ))}
      <button type="button" className="mt-1 text-xs font-bold text-moss"
        onClick={() => save([...rows, { id: fid(), label: '', amount: '', kind: 'other' }])}>＋ 内訳を追加</button>
      {rows.some((x) => x.kind === 'gift' && n(x.amount) > 0) && (
        <p className="mt-1 text-[11px] text-stone-400">
          「住宅贈与」は親などから受け取る住宅取得資金。非課税の特例（省エネ等住宅は1,000万円まで）は期限・入居時期の条件があり、翌年に贈与税の申告が必要です。お祝いも金額によっては贈与税の対象になります。税理士に確認を
        </p>
      )}
    </div>
  )
}
function MiniNum({ value, onChange }) {
  const [draft, setDraft] = useState(null)
  return (
    <input type="text" inputMode="decimal" placeholder="0"
      className="w-24 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-right text-base"
      value={draft ?? fmtInput(value)}
      onFocus={() => setDraft(fmtInput(value))}
      onChange={(e) => {
        const raw = e.target.value
        setDraft(raw)
        const v = Number(raw.replace(/[,\s]/g, ''))
        if (raw.trim() === '') onChange('')
        else if (!Number.isNaN(v)) onChange(v)
      }}
      onBlur={() => setDraft(null)} />
  )
}

function NumRow({ label, unit, value, onChange, hint }) {
  const [draft, setDraft] = useState(null)
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 text-sm">
      <span className="text-stone-600">{label}</span>
      <span className="flex items-center gap-1.5">
        {hint && <span className="text-[11px] text-stone-400">{hint}</span>}
        <input type="text" inputMode="decimal" placeholder="0"
          className="w-28 rounded-lg border border-stone-300 px-2 py-1.5 text-right text-base"
          value={draft ?? fmtInput(value)}
          onFocus={() => setDraft(fmtInput(value))}
          onChange={(e) => {
            const raw = e.target.value
            setDraft(raw)
            const n = Number(raw.replace(/[,\s]/g, ''))
            if (raw.trim() === '') onChange('')
            else if (!Number.isNaN(n)) onChange(n)
          }}
          onBlur={() => setDraft(null)} />
        <span className="w-14 text-xs text-stone-500">{unit}</span>
      </span>
    </div>
  )
}

function Select({ label, value, options, onChange }) {
  return (
    <label className="block text-xs text-stone-500">
      {label}
      <select className="mt-1 min-h-10 w-full rounded-lg border border-stone-300 bg-white px-2 text-sm text-ink"
        value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">（選ばない・手入力）</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}

// 家具・家電とDIYの品目リスト（夫婦で相談しながら編集する）
const yen = (n) => `${Math.round(n).toLocaleString()}円`
const newId = () => Math.random().toString(36).slice(2, 10)

function FurnishSection({ list, setList, only }) {
  const items = list || []
  const t = furnishTotals(items)
  const edit = (id, patch) => setList(items.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  const remove = (id) => setList(items.filter((x) => x.id !== id))
  const add = (cat, area = '') => setList([...items, { id: newId(), cat, name: '', qty: 1, price: '', on: true, url: '', note: '', ...(cat === 'furniture' ? { area } : {}) }])
  const unset = items.filter((x) => x.cat === 'furniture' && !x.area)
  const guessable = unset.filter((x) => guessArea(x.name))
  const autoAssign = () => {
    if (!confirm(`名前から分かる${guessable.length}品目にエリアを入れます（${guessable.map((x) => `${x.name}→${guessArea(x.name)}`).join('、')}）`)) return
    setList(items.map((x) => (x.cat === 'furniture' && !x.area && guessArea(x.name) ? { ...x, area: guessArea(x.name) } : x)))
  }
  const seed = () => setList([...items, ...FURNISH_SEED.filter((s) => !items.some((x) => x.name === s.name)).map((s) => ({ ...s, id: newId(), on: true }))])
  return (
    <section id="furnish" className="scroll-mt-14 space-y-2 rounded-xl bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">{only === 'furniture' ? '🛋️ 家具・家電' : '🛋️ 家具・家電とDIYの品目'}</h3>
        <span className="text-sm font-bold">{(only ? t[only] : t.all) ? fmtMan((only ? t[only] : t.all) / 10000) : '—'}</span>
      </div>
      <p className="text-[11px] text-stone-400">
        {only ? 'チェックを入れた品目の合計が、予算の「暮らしの準備」に入ります（お金ちゃんにも反映）。DIYは「DIY」タブで管理します。値段は1つあたりの税込の円です' : 'チェックを入れた品目の合計が、諸経費の「家具・家電」「DIY」に入ります（お金ちゃんの「家」タブにも反映）。値段は1つあたりの税込の円です'}
      </p>
      {!items.length && (
        <button type="button" onClick={seed}
          className="w-full rounded-lg border border-moss px-3 py-2 text-sm font-bold text-moss">
          3Dプランの品目と目安の値段を入れる
        </button>
      )}
      {FURNISH_CATS.filter((c) => !only || c.key === only).map((c) => {
        const rows = items.filter((x) => x.cat === c.key)
        return (
          <details key={c.key} className="rounded-lg border border-stone-200 px-2 py-1" open>
            <summary className="flex cursor-pointer items-center justify-between py-1 text-sm">
              <span className="font-bold text-stone-700">{c.label}<span className="ml-1 text-[11px] font-normal text-stone-400">{rows.length}品目</span></span>
              <span className="font-bold">{t[c.key] ? fmtMan(t[c.key] / 10000) : '—'}</span>
            </summary>
            {c.key === 'furniture' ? (
              <AreaGroups rows={rows} edit={edit} remove={remove} add={(area) => add('furniture', area)}
                guessable={guessable.length} onAuto={autoAssign} />
            ) : (
              <>
                <div className="divide-y divide-stone-100">
                  {rows.map((x) => <FurnishRow key={x.id} x={x} edit={edit} remove={remove} />)}
                </div>
                <button type="button" onClick={() => add(c.key)} className="my-1 text-xs font-bold text-moss">＋ 品目を追加</button>
              </>
            )}
          </details>
        )
      })}
      {items.length > 0 && (
        <button type="button" onClick={seed} className="text-[11px] text-stone-400 underline">
          目安リストから足りない品目を追加
        </button>
      )}
    </section>
  )
}

// 家具・家電をエリアごとにまとめて表示する
function AreaGroups({ rows, edit, remove, add, guessable, onAuto }) {
  const sumOf = (rs) => rs.reduce((t, x) => t + (x.on === false ? 0 : (Number(x.qty) || 0) * (Number(x.price) || 0)), 0)
  const custom = [...new Set(rows.map((x) => x.area).filter((a) => a && !FURNISH_AREAS.includes(a)))]
  const areas = [...FURNISH_AREAS, ...custom]
  const unset = rows.filter((x) => !x.area)
  return (
    <div className="space-y-1.5 pb-1">
      {unset.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50/60 px-2 py-1">
          <div className="flex items-center justify-between py-1 text-sm">
            <span className="font-bold text-amber-800">エリア未設定<span className="ml-1 text-[11px] font-normal">{unset.length}品目</span></span>
            <span className="font-bold">{fmtMan(sumOf(unset) / 10000)}</span>
          </div>
          <p className="text-[11px] text-amber-800/80">▼を押して、品目ごとにエリアを選んでください</p>
          {guessable > 0 && <button type="button" onClick={onAuto} className="my-1 text-xs font-bold text-moss">名前から分かる{guessable}品目を振り分ける</button>}
          <div className="divide-y divide-stone-100">{unset.map((x) => <FurnishRow key={x.id} x={x} edit={edit} remove={remove} areas={areas} />)}</div>
        </div>
      )}
      {areas.map((a) => {
        const rs = rows.filter((x) => x.area === a)
        return (
          <details key={a} className="rounded-lg bg-stone-50 px-2 py-0.5" open={rs.length > 0}>
            <summary className="flex cursor-pointer items-center justify-between py-1.5 text-sm">
              <span className="text-stone-700">{a}<span className="ml-1 text-[11px] text-stone-400">{rs.length ? `${rs.length}品目` : 'なし'}</span></span>
              <span className="font-bold">{rs.length ? fmtMan(sumOf(rs) / 10000) : '—'}</span>
            </summary>
            <div className="divide-y divide-stone-100">{rs.map((x) => <FurnishRow key={x.id} x={x} edit={edit} remove={remove} areas={areas} />)}</div>
            <button type="button" onClick={() => add(a)} className="my-1 text-xs font-bold text-moss">＋ {a}に追加</button>
          </details>
        )
      })}
    </div>
  )
}

function FurnishRow({ x, edit, remove, areas }) {
  const sub = itemTotal(x)
  const detailed = x.parts?.length > 0
  const [open, setOpen] = useState(false)
  return (
    <div className={`py-1.5 ${x.on ? '' : 'opacity-50'}`}>
      <div className="flex items-center gap-1.5">
        <input type="checkbox" checked={x.on !== false} onChange={(e) => edit(x.id, { on: e.target.checked })} className="h-4 w-4 shrink-0" />
        <input type="text" value={x.name} placeholder="品目" onChange={(e) => edit(x.id, { name: e.target.value })}
          className="min-w-0 flex-1 rounded border border-stone-200 px-1.5 py-1 text-sm" />
        <button type="button" onClick={() => setOpen(!open)} className="shrink-0 px-1 text-xs text-stone-400">{open ? '▲' : '▼'}</button>
      </div>
      <div className="mt-1 flex items-center justify-end gap-1 pl-6 text-xs text-stone-500">
        {detailed ? (
          <span className="mr-auto text-[11px] text-moss">🔨 DIYタブの詳細見積 {x.parts.length}行から</span>
        ) : (
          <>
            <YenInput value={x.price} onChange={(v) => edit(x.id, { price: v })} className="w-24" />
            <span>円 ×</span>
            <YenInput value={x.qty} onChange={(v) => edit(x.id, { qty: v })} className="w-12" />
          </>
        )}
        <span className="w-24 text-right font-bold text-ink">{sub ? yen(sub) : '—'}</span>
      </div>
      {open ? (
        <div className="mt-1 space-y-1 pl-6">
          {areas && (
            <select value={x.area || ''} onChange={(e) => edit(x.id, { area: e.target.value })}
              className="w-full rounded border border-stone-200 bg-white px-1.5 py-1 text-xs">
              <option value="">エリア未設定</option>
              {areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          )}
          <input type="url" value={x.url || ''} placeholder="商品ページのURL" onChange={(e) => edit(x.id, { url: e.target.value })}
            className="w-full rounded border border-stone-200 px-1.5 py-1 text-xs" />
          <textarea value={x.note || ''} placeholder="メモ（サイズ・色・相談したことなど）" rows={2} onChange={(e) => edit(x.id, { note: e.target.value })}
            className="w-full rounded border border-stone-200 px-1.5 py-1 text-xs" />
          <button type="button" onClick={() => remove(x.id)} className="text-xs text-rose-600">この品目を削除</button>
        </div>
      ) : (
        (x.note || x.url) && (
          <p className="pl-6 text-[11px] text-stone-400">
            {x.note}{x.url && <> <a href={x.url} target="_blank" rel="noreferrer" className="text-moss underline">商品ページ</a></>}
          </p>
        )
      )}
    </div>
  )
}

function YenInput({ value, onChange, className }) {
  const [draft, setDraft] = useState(null)
  return (
    <input type="text" inputMode="decimal" placeholder="0"
      className={`rounded border border-stone-300 px-1.5 py-1 text-right text-sm ${className}`}
      value={draft ?? fmtInput(value)}
      onFocus={() => setDraft(fmtInput(value))}
      onChange={(e) => {
        const raw = e.target.value
        setDraft(raw)
        const n = Number(raw.replace(/[,\s]/g, ''))
        if (raw.trim() === '') onChange('')
        else if (!Number.isNaN(n)) onChange(n)
      }}
      onBlur={() => setDraft(null)} />
  )
}
