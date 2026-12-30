import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import BottomSheet from '../components/BottomSheet'
import Attachments from '../components/Attachments'
import {
  BUCKETS, STATUSES, SOURCES, VE_STATUSES, CHECKS, TAX,
  bucketLabel, statusOf, sourceOf, veStatusOf, lineAmount, docTotals, yen, man, manSigned, inTotal, patternLabel, isAdopted as adopted,
} from '../lib/costs'

// ───────── データの読み書き ─────────
export function useCosts(hid) {
  const [data, setData] = useState({ docs: [], items: [], payments: [], ve: [], attach: {} })
  const [state, setState] = useState('loading') // loading | ready | missing
  const reload = useCallback(async () => {
    const [d, i, p, v, a] = await Promise.all([
      supabase.from('cost_docs').select('*').eq('household_id', hid).order('sort').order('created_at'),
      supabase.from('cost_items').select('*').eq('household_id', hid).order('sort').order('created_at'),
      supabase.from('cost_payments').select('*').eq('household_id', hid).order('sort').order('created_at'),
      supabase.from('cost_ve').select('*').eq('household_id', hid).order('sort').order('created_at'),
      supabase.from('attachments').select('target_id').eq('household_id', hid).eq('target_type', 'cost_doc'),
    ])
    if (d.error) { setState(/cost_docs|schema cache|does not exist/.test(d.error.message) ? 'missing' : 'error'); return }
    const attach = {}
    ;(a.data || []).forEach((x) => { attach[x.target_id] = (attach[x.target_id] || 0) + 1 })
    setData({ docs: d.data || [], items: i.data || [], payments: p.data || [], ve: v.data || [], attach })
    setState('ready')
  }, [hid])
  useEffect(() => { reload() }, [reload])
  return { ...data, state, reload }
}

const run = async (q) => {
  const { error } = await q
  if (error) {
    alert(/in_total|pattern_name/.test(error.message)
      ? 'データベースの更新（supabase/migrations/0013_cost_patterns.sql）を SQL Editor で一度実行してください'
      : /adopted/.test(error.message)
        ? 'データベースの更新（supabase/migrations/0014_cost_item_adopted.sql）を SQL Editor で一度実行してください'
        : error.message)
    return false
  }
  return true
}

// ───────── 入力部品 ─────────
const fmt = (v) => (v === '' || v == null ? '' : Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 2 }))
export function Num({ value, onChange, className = '', placeholder = '0' }) {
  const [draft, setDraft] = useState(null)
  return (
    <input type="text" inputMode="decimal" placeholder={placeholder}
      className={`rounded-lg border border-stone-300 px-2 py-1.5 text-right text-base ${className}`}
      value={draft ?? fmt(value)}
      onFocus={() => setDraft(fmt(value))}
      onChange={(e) => {
        const raw = e.target.value.replace(/[−ー－]/g, '-')
        setDraft(raw)
        const v = Number(raw.replace(/[,\s円]/g, ''))
        if (raw.trim() === '') onChange('')
        else if (!Number.isNaN(v)) onChange(v)
      }}
      onBlur={() => setDraft(null)} />
  )
}
const Field = ({ label, children, hint }) => (
  <label className="block text-xs text-stone-500">
    {label}
    <div className="mt-1">{children}</div>
    {hint && <p className="mt-0.5 text-[11px] text-stone-400">{hint}</p>}
  </label>
)
const Text = (props) => <input type="text" {...props} className={`w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base text-ink ${props.className || ''}`} />
const Chips = ({ options, value, onChange, allowEmpty, emptyLabel = '見積書と同じ' }) => (
  <div className="flex flex-wrap gap-1.5">
    {allowEmpty && (
      <button type="button" onClick={() => onChange(null)}
        className={`rounded-full px-2.5 py-1 text-xs ${value == null ? 'bg-ink text-white' : 'bg-stone-100 text-stone-600'}`}>{emptyLabel}</button>
    )}
    {options.map((o) => (
      <button key={o.key} type="button" onClick={() => onChange(o.key)}
        className={`rounded-full px-2.5 py-1 text-xs ${value === o.key ? 'bg-ink text-white' : 'bg-stone-100 text-stone-600'}`}>{o.label}</button>
    ))}
  </div>
)
export const StatusChip = ({ k, small }) => {
  const s = statusOf(k)
  return <span className={`shrink-0 rounded px-1 ${small ? 'text-[9px]' : 'text-[10px]'} font-bold ${s.cls}`}>{s.short}</span>
}

// 状態ごとの割合のバー
export function StatusBar({ byStatus, total }) {
  if (!total) return null
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-white/30">
      {STATUSES.map((s) => byStatus[s.key] > 0 && (
        <div key={s.key} style={{ width: `${(byStatus[s.key] / total) * 100}%`, background: s.bar }} />
      ))}
    </div>
  )
}

// ───────── 明細（見積書の一覧） ─────────
export function DocList({ hid, c, checks, furnishYen, furnishBy, importButton, onGo }) {
  const [openDoc, setOpenDoc] = useState(null)
  const [newDoc, setNewDoc] = useState(false)
  const doc = c.docs.find((d) => d.id === openDoc)
  const checkAdded = CHECKS.filter((k) => !k.list && checks?.[k.key]?.state === 'added' && Number(checks[k.key].amount))
  return (
    <div className="space-y-2">
      {BUCKETS.map((b) => {
        const docs = c.docs.filter((d) => d.bucket === b.key)
        if (!docs.length) return null
        if (b.key === 'building') {
          return <BuildingPatterns key={b.key} hid={hid} c={c} docs={docs} color={b.color} onOpen={setOpenDoc} />
        }
        return (
          <div key={b.key} className="space-y-2">
            <p className="px-1 pt-1 text-xs font-bold" style={{ color: b.color }}>{b.label}</p>
            {docs.map((d) => <DocCard key={d.id} d={d} c={c} onOpen={() => setOpenDoc(d.id)} />)}
          </div>
        )
      })}
      {(checkAdded.length > 0 || furnishYen > 0) && (
        <div className="rounded-xl border border-dashed border-rose-300 bg-white p-3 text-sm">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-xs font-bold text-rose-600">見積なしの見込み（仮置き）</p>
            <p className="text-base font-black">{man(furnishYen + checkAdded.reduce((t, k) => t + Number(checks[k.key].amount), 0))}</p>
          </div>
          {furnishYen > 0 && (
            <button onClick={() => onGo?.('funds', 'furnish')} className="flex w-full items-center justify-between rounded-lg py-1.5 text-left active:bg-stone-50">
              <span className="min-w-0">
                <span className="block text-stone-700">家具・家電とDIY（品目リスト）</span>
                <span className="block text-[11px] text-stone-400">
                  {(furnishBy || []).filter((x) => x.yen).map((x) => `${x.label} ${man(x.yen)}`).join(' ・ ')}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1 font-bold">{man(furnishYen)}<span className="text-stone-300">›</span></span>
            </button>
          )}
          {checkAdded.map((k) => (
            <button key={k.key} onClick={() => onGo?.('checks')} className="flex w-full items-center justify-between rounded-lg py-1.5 text-left active:bg-stone-50">
              <span className="text-stone-700">{k.label}<span className="ml-1 text-[11px] text-stone-400">抜け漏れで入力</span></span>
              <span className="flex shrink-0 items-center gap-1 font-bold">{man(checks[k.key].amount)}<span className="text-stone-300">›</span></span>
            </button>
          ))}
          <p className="mt-1 text-[11px] text-stone-400">タップすると、品目リスト（資金）や抜け漏れチェックで中身を見て編集できます</p>
        </div>
      )}
      <div className="flex gap-2 pt-1">
        <button className="flex-1 rounded-xl border border-moss bg-white py-2.5 text-sm font-bold text-moss" onClick={() => setNewDoc(true)}>＋ 見積書を追加</button>
        {importButton}
      </div>
      <DocSheet hid={hid} c={c} doc={doc} onClose={() => setOpenDoc(null)} />
      <DocForm hid={hid} c={c} open={newDoc} onClose={(id) => { setNewDoc(false); if (id) setOpenDoc(id) }} />
    </div>
  )
}

// 建物：見積のパターンをタブで切り替え。＋で新しく作る（空から／ほかのタブをコピー）。合計に使うものにチェック
function BuildingPatterns({ hid, c, docs, color, onOpen }) {
  const [sel, setSel] = useState(null)
  const [adding, setAdding] = useState(false)
  const cur = docs.find((d) => d.id === sel) || docs.find(inTotal) || docs[0]
  const setUse = async (d, on) => {
    let others = []
    if (on) {
      const checked = docs.filter((x) => x.id !== d.id && inTotal(x))
      if (checked.length && confirm(`${checked.map((x) => `「${patternLabel(x)}」`).join('')}を合計から外して、「${patternLabel(d)}」に切り替えますか？\n（キャンセルすると、両方とも合計に入れます）`)) others = checked
    }
    if (!(await run(supabase.from('cost_docs').update({ in_total: on }).eq('id', d.id)))) return
    for (const x of others) await run(supabase.from('cost_docs').update({ in_total: false }).eq('id', x.id))
    c.reload()
  }
  const used = docs.filter(inTotal)
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 pt-1">
        <p className="text-xs font-bold" style={{ color }}>建物</p>
        <p className="text-[11px] text-stone-500">{used.length ? `合計に使用：${used.map(patternLabel).join('・')}` : '合計に使うパターンがありません'}</p>
      </div>
      <div className="-mx-1 flex items-end gap-1 overflow-x-auto px-1">
        {docs.map((d) => {
          const on = cur?.id === d.id
          return (
            <button key={d.id} onClick={() => setSel(d.id)}
              className={`flex max-w-[11rem] shrink-0 items-center gap-1 rounded-t-lg border border-b-0 px-3 py-1.5 text-xs ${on ? 'border-stone-200 bg-white font-bold text-ink' : 'border-transparent bg-stone-100 text-stone-500'}`}>
              {inTotal(d) && <span className="text-moss">✓</span>}
              <span className="truncate">{patternLabel(d)}</span>
            </button>
          )
        })}
        <button onClick={() => setAdding(true)} aria-label="パターンを追加"
          className="shrink-0 rounded-t-lg bg-moss px-3 py-1.5 text-sm font-bold text-white">＋</button>
      </div>
      {cur && (
        <div className="-mt-2 space-y-2 rounded-b-xl rounded-tr-xl border border-stone-200 bg-white p-2">
          <label className="flex items-center gap-2 px-1 py-1 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[#3f6212]" checked={inTotal(cur)} onChange={(e) => setUse(cur, e.target.checked)} />
            このパターンを合計金額に使う
          </label>
          <DocCard d={cur} c={c} onOpen={() => onOpen(cur.id)} />
        </div>
      )}
      <PatternAdd hid={hid} c={c} docs={docs} open={adding} onClose={(id) => { setAdding(false); if (id) setSel(id) }} />
    </div>
  )
}

// 新しいパターン：空から、またはほかのパターンをコピーして
function PatternAdd({ hid, c, docs, open, onClose }) {
  const [from, setFrom] = useState('')
  const [name, setName] = useState('')
  const [withPay, setWithPay] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setFrom(docs[0]?.id || ''); setName(''); setWithPay(true) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null
  const src = docs.find((d) => d.id === from)
  const create = async () => {
    setBusy(true)
    try {
      const sort = Math.max(0, ...c.docs.map((d) => d.sort || 0)) + 1
      const head = src
        ? { vendor: src.vendor, title: src.title, issued_on: src.issued_on, tax_mode: src.tax_mode, status: src.status, note: src.note }
        : { vendor: '', title: '', issued_on: null, tax_mode: 'excl', status: 'rough', note: '' }
      const { data, error } = await supabase.from('cost_docs').insert({
        ...head, household_id: hid, bucket: 'building', sort, in_total: false,
        pattern_name: name.trim() || (src ? `${patternLabel(src)}のコピー` : `パターン${docs.length + 1}`),
      }).select('id').single()
      if (error) {
        alert(/in_total|pattern_name/.test(error.message) ? 'データベースの更新（supabase/migrations/0013_cost_patterns.sql）を SQL Editor で一度実行してください' : error.message)
        return
      }
      if (src) {
        const rows = c.items.filter((i) => i.doc_id === src.id).map(({ id, created_at, ...i }) => ({ ...i, doc_id: data.id })) // eslint-disable-line no-unused-vars
        if (rows.length && !(await run(supabase.from('cost_items').insert(rows)))) return
        if (withPay) {
          const ps = c.payments.filter((p) => p.doc_id === src.id).map(({ id, created_at, ...p }) => ({ ...p, doc_id: data.id, paid: false, paid_on: null })) // eslint-disable-line no-unused-vars
          if (ps.length && !(await run(supabase.from('cost_payments').insert(ps)))) return
        }
      }
      await c.reload()
      onClose(data.id)
    } finally { setBusy(false) }
  }
  return (
    <BottomSheet open title="建物のパターンを追加" onClose={() => onClose()}>
      <div className="space-y-3">
        <Field label="作り方">
          <select className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2 text-sm" value={from} onChange={(e) => setFrom(e.target.value)}>
            {docs.map((d) => <option key={d.id} value={d.id}>「{patternLabel(d)}」をコピーして作る</option>)}
            <option value="">空の見積書から作る</option>
          </select>
        </Field>
        <Field label="パターン名" hint="タブに表示されます（例：薪ストーブなし、別メーカー）">
          <Text value={name} onChange={(e) => setName(e.target.value)} placeholder={src ? `${patternLabel(src)}のコピー` : `パターン${docs.length + 1}`} />
        </Field>
        {src && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={withPay} onChange={(e) => setWithPay(e.target.checked)} />
            支払い予定もコピーする
          </label>
        )}
        <p className="text-[11px] text-stone-500">新しいパターンは「合計に使わない」状態で作ります。明細を直してから、タブの上のチェックで切り替えてください。</p>
        <button disabled={busy} className="w-full rounded-xl bg-moss py-3 font-bold text-white disabled:opacity-50" onClick={create}>{busy ? '作成中…' : '作成'}</button>
      </div>
    </BottomSheet>
  )
}

function DocCard({ d, c, onOpen }) {
  const t = docTotals(d, c.items)
  const rows = c.items.filter((i) => i.doc_id === d.id)
  const tentative = rows.filter((i) => adopted(i) && (i.status || d.status) === 'budget')
  const off = rows.filter((i) => !adopted(i)).length
  const tentYen = tentative.reduce((s, i) => s + (d.tax_mode === 'excl' && i.taxable !== false ? lineAmount(i) * (1 + TAX) : lineAmount(i)), 0)
  const pays = c.payments.filter((p) => p.doc_id === d.id)
  const paid = pays.filter((p) => p.paid).reduce((s, p) => s + Number(p.amount || 0), 0)
  return (
    <button onClick={onOpen} className="block w-full rounded-xl bg-white p-3 text-left shadow-sm active:bg-stone-50">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{d.vendor || '（業者未入力）'}</p>
          <p className="truncate text-xs text-stone-500">{d.title}{d.issued_on ? ` ・ ${d.issued_on.replaceAll('-', '/')}` : ''}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base font-black">{man(t.total)}</p>
          <p className="text-[10px] text-stone-400">{d.tax_mode === 'excl' ? '税込（明細は税抜）' : '税込'}</p>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
        <StatusChip k={d.status} />
        {!inTotal(d) && <span className="rounded bg-stone-200 px-1 text-[10px] font-bold text-stone-600">合計外</span>}
        <span>{t.count}行</span>
        {tentative.length > 0 && d.status !== 'budget' && <span className="text-rose-600">仮置き {tentative.length}行・{man(tentYen)}</span>}
        {off > 0 && <span className="text-stone-400">不採用 {off}行</span>}
        {pays.length > 0 && <span>支払い {pays.length}回{paid ? `（済 ${man(paid)}）` : ''}</span>}
        {c.attach[d.id] > 0 && <span>📎{c.attach[d.id]}</span>}
      </div>
    </button>
  )
}

// 見積書の中身
function DocSheet({ hid, c, doc, onClose }) {
  const [item, setItem] = useState(null) // 編集中の行（新規は { _new: true, section }）
  const [edit, setEdit] = useState(false)
  const [pay, setPay] = useState(null)
  if (!doc) return null
  const rows = c.items.filter((i) => i.doc_id === doc.id)
  const sections = [...new Set(rows.map((i) => i.section))]
  const t = docTotals(doc, c.items)
  const pays = c.payments.filter((p) => p.doc_id === doc.id).sort(byDue)
  const paySum = pays.reduce((s, p) => s + Number(p.amount || 0), 0)
  return (
    <BottomSheet open title={doc.vendor || '見積書'} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 text-sm">
            <p className="font-bold">{doc.title}</p>
            <p className="text-xs text-stone-500">
              {doc.issued_on?.replaceAll('-', '/')} ・ {bucketLabel(doc.bucket)} ・ {statusOf(doc.status).label} ・ 明細は{doc.tax_mode === 'excl' ? '税抜' : '税込'}
            </p>
            {doc.note && <p className="mt-1 whitespace-pre-wrap text-xs text-stone-600">{doc.note}</p>}
          </div>
          <button className="shrink-0 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs" onClick={() => setEdit(true)}>✎ 編集</button>
        </div>

        <div className="rounded-xl bg-stone-50 p-3 text-sm">
          {doc.tax_mode === 'excl' && (
            <>
              <Line label="明細の合計（税抜）" v={yen(t.taxable)} />
              {t.free !== 0 && <Line label="税込の調整（値引きなど）" v={yen(t.free)} />}
              <Line label="消費税 10%" v={yen(t.tax)} />
            </>
          )}
          <Line label="合計（税込）" v={yen(t.total)} bold />
        </div>

        {sections.map((s) => {
          const rs = rows.filter((i) => i.section === s)
          const sub = rs.filter(adopted).reduce((a, i) => a + lineAmount(i), 0)
          return (
            <div key={s} className="rounded-xl border border-stone-200">
              <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50 px-3 py-1.5 text-xs font-bold text-stone-600">
                <span>{s || '（見出しなし）'}</span><span>{yen(sub)}</span>
              </div>
              <ul className="divide-y divide-stone-100">
                {rs.map((i) => <ItemRow key={i.id} i={i} doc={doc} c={c} onOpen={() => setItem(i)} />)}
              </ul>
              <button className="px-3 py-1.5 text-xs font-bold text-moss" onClick={() => setItem({ _new: true, section: s })}>＋ 行を追加</button>
            </div>
          )
        })}
        <button className="w-full rounded-lg border border-dashed border-stone-300 py-2 text-sm text-stone-600" onClick={() => setItem({ _new: true, section: '' })}>＋ 新しい見出しで行を追加</button>

        <div className="rounded-xl border border-stone-200 p-3">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-sm font-bold">💴 支払い</p>
            <button className="text-xs font-bold text-moss" onClick={() => setPay({ _new: true })}>＋ 追加</button>
          </div>
          {pays.length === 0 && <p className="text-xs text-stone-400">支払い予定はまだありません</p>}
          {pays.map((p) => <PayRow key={p.id} p={p} onOpen={() => setPay(p)} />)}
          {pays.length > 0 && paySum !== t.total && (
            <p className="mt-1 text-[11px] text-rose-600">支払いの合計 {yen(paySum)} と見積の合計の差 {yen(t.total - paySum)}</p>
          )}
        </div>

        <div>
          <p className="mb-1 text-sm font-bold">📎 見積書PDF・写真・リンク</p>
          <Attachments householdId={hid} targetType="cost_doc" targetId={doc.id} onChange={c.reload} allowFiles />
        </div>
      </div>
      <ItemForm hid={hid} c={c} doc={doc} item={item} sections={sections} onClose={() => setItem(null)} />
      <DocForm hid={hid} c={c} doc={doc} open={edit} onClose={(r) => { setEdit(false); if (r === 'deleted') onClose() }} />
      <PayForm hid={hid} c={c} pay={pay} docId={doc.id} onClose={() => setPay(null)} />
    </BottomSheet>
  )
}

const Line = ({ label, v, bold }) => (
  <div className={`flex justify-between py-0.5 ${bold ? 'font-bold' : 'text-stone-600'}`}><span>{label}</span><span>{v}</span></div>
)

function ItemRow({ i, doc, c, onOpen }) {
  const a = lineAmount(i)
  const st = i.status || doc.status
  const on = adopted(i)
  const [busy, setBusy] = useState(false)
  // 採用チェック：外すと集計から除く（行は残る）
  const toggle = async (e) => {
    const v = e.target.checked
    setBusy(true)
    if (await run(supabase.from('cost_items').update({ adopted: v }).eq('id', i.id))) await c.reload()
    setBusy(false)
  }
  return (
    <li className={`flex items-start ${on ? '' : 'bg-stone-50'}`}>
      <label className="flex shrink-0 cursor-pointer items-center py-2 pr-1 pl-3" aria-label="採用">
        <input type="checkbox" className="h-5 w-5 accent-[#3f6212]" checked={on} disabled={busy} onChange={toggle} />
      </label>
      <button onClick={onOpen} className={`flex min-w-0 flex-1 items-start gap-2 py-2 pr-3 pl-1 text-left active:bg-stone-50 ${on ? '' : 'opacity-45'}`}>
        <div className="min-w-0 flex-1">
          <p className={`text-sm ${a < 0 ? 'text-rose-600' : ''}`}>{i.name || '（名称なし）'}</p>
          <p className="text-[11px] text-stone-400">
            {[i.spec, i.qty != null && i.unit_price != null ? `${fmt(i.qty)}${i.unit} × ${fmt(i.unit_price)}円` : i.qty != null ? `${fmt(i.qty)}${i.unit}` : ''].filter(Boolean).join(' ・ ')}
            {i.taxable === false && doc.tax_mode === 'excl' ? ' ・ 税込の調整' : ''}
            {i.bucket && i.bucket !== doc.bucket ? ` ・ ${bucketLabel(i.bucket)}` : ''}
          </p>
          {i.note && <p className="text-[11px] text-stone-500">{i.note}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <span className={`text-sm font-bold ${a < 0 ? 'text-rose-600' : ''} ${on ? '' : 'line-through'}`}>{yen(a)}</span>
          {!on ? <span className="text-[10px] text-stone-500">不採用</span> : st !== doc.status && <StatusChip k={st} small />}
        </div>
      </button>
    </li>
  )
}

function ItemForm({ hid, c, doc, item, sections, onClose }) {
  const [f, setF] = useState(null)
  useEffect(() => {
    if (!item) return setF(null)
    setF({ section: '', name: '', spec: '', qty: '', unit: '', unit_price: '', amount: '', taxable: true, status: null, bucket: null, note: '', ...item })
  }, [item])
  if (!item || !f) return null
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const auto = f.qty !== '' && f.qty != null && f.unit_price !== '' && f.unit_price != null
  const shown = f.amount !== '' && f.amount != null ? f.amount : auto ? Math.round(Number(f.qty) * Number(f.unit_price)) : ''
  const save = async () => {
    const row = {
      section: f.section.trim(), name: f.name.trim(), spec: f.spec.trim(), unit: f.unit.trim(), note: f.note.trim(),
      qty: f.qty === '' ? null : f.qty, unit_price: f.unit_price === '' ? null : f.unit_price,
      amount: f.amount === '' ? null : f.amount, taxable: f.taxable, status: f.status, bucket: f.bucket,
    }
    if (!row.name) return alert('名称を入れてください')
    const ok = item._new
      ? await run(supabase.from('cost_items').insert({ ...row, household_id: hid, doc_id: doc.id, sort: Math.max(0, ...c.items.filter((i) => i.doc_id === doc.id).map((i) => i.sort || 0)) + 1 }))
      : await run(supabase.from('cost_items').update(row).eq('id', item.id))
    if (ok) { await c.reload(); onClose() }
  }
  const del = async () => {
    if (!confirm(`「${item.name}」を削除しますか？`)) return
    if (await run(supabase.from('cost_items').delete().eq('id', item.id))) { await c.reload(); onClose() }
  }
  return (
    <BottomSheet open title={item._new ? '行を追加' : '明細の行'} onClose={onClose}>
      <div className="space-y-3">
        <Field label="見出し">
          <Text value={f.section} list="cost-sections" onChange={(e) => set({ section: e.target.value })} placeholder="例：仮設工事" />
          <datalist id="cost-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
        </Field>
        <Field label="名称"><Text value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="規格・仕様"><Text value={f.spec} onChange={(e) => set({ spec: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="数量"><Num value={f.qty} onChange={(v) => set({ qty: v })} className="w-full" /></Field>
          <Field label="単位"><Text value={f.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="㎡・式" /></Field>
          <Field label="単価（円）"><Num value={f.unit_price} onChange={(v) => set({ unit_price: v })} className="w-full" /></Field>
        </div>
        <Field label={`金額（円${doc.tax_mode === 'excl' ? '・税抜' : '・税込'}）`} hint={auto ? `空なら 数量×単価 ＝ ${yen(Number(f.qty) * Number(f.unit_price))}` : '値引きはマイナスで入れます'}>
          <Num value={f.amount} onChange={(v) => set({ amount: v })} className="w-full" placeholder={shown === '' ? '0' : fmt(shown)} />
        </Field>
        {doc.tax_mode === 'excl' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={f.taxable === false} onChange={(e) => set({ taxable: !e.target.checked })} />
            消費税をかけない（税込後の値引きなど）
          </label>
        )}
        <Field label="状態"><Chips options={STATUSES} value={f.status} onChange={(v) => set({ status: v })} allowEmpty emptyLabel={`見積書と同じ（${statusOf(doc.status).short}）`} /></Field>
        <Field label="区分"><Chips options={BUCKETS} value={f.bucket} onChange={(v) => set({ bucket: v })} allowEmpty emptyLabel={`見積書と同じ（${bucketLabel(doc.bucket)}）`} /></Field>
        <Field label="メモ"><textarea rows={2} className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="flex gap-2">
          {!item._new && <button className="rounded-xl border border-rose-300 px-4 py-3 text-sm text-rose-600" onClick={del}>削除</button>}
          <button className="flex-1 rounded-xl bg-moss py-3 font-bold text-white" onClick={save}>保存</button>
        </div>
      </div>
    </BottomSheet>
  )
}

// 見積書の追加・編集
function DocForm({ hid, c, doc, open, onClose }) {
  const [f, setF] = useState(null)
  useEffect(() => {
    if (!open) return setF(null)
    setF({ vendor: '', title: '', issued_on: '', tax_mode: 'incl', bucket: 'fees', status: 'estimate', note: '', ...(doc || {}) })
  }, [open, doc])
  if (!open || !f) return null
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const save = async () => {
    const row = { vendor: f.vendor.trim(), title: f.title.trim(), issued_on: f.issued_on || null, tax_mode: f.tax_mode, bucket: f.bucket, status: f.status, note: f.note, updated_at: new Date().toISOString() }
    if ((f.pattern_name || '') !== (doc?.pattern_name || '')) row.pattern_name = (f.pattern_name || '').trim()
    if (doc) {
      if (await run(supabase.from('cost_docs').update(row).eq('id', doc.id))) { await c.reload(); onClose() }
      return
    }
    const { data, error } = await supabase.from('cost_docs').insert({ ...row, household_id: hid, sort: Math.max(0, ...c.docs.map((d) => d.sort || 0)) + 1 }).select('id').single()
    if (error) return alert(error.message)
    await c.reload(); onClose(data.id)
  }
  const del = async () => {
    const n = c.items.filter((i) => i.doc_id === doc.id).length
    if (!confirm(`「${doc.vendor} ${doc.title}」を削除しますか？\n明細${n}行と支払い予定もまとめて消えます`)) return
    const { data: files } = await supabase.from('attachments').select('storage_path').eq('target_type', 'cost_doc').eq('target_id', doc.id)
    const paths = (files || []).map((x) => x.storage_path).filter(Boolean)
    if (await run(supabase.from('cost_docs').delete().eq('id', doc.id))) {
      if (paths.length) await supabase.storage.from('attachments').remove(paths)
      await c.reload(); onClose('deleted')
    }
  }
  return (
    <BottomSheet open title={doc ? '見積書を編集' : '見積書を追加'} onClose={() => onClose()}>
      <div className="space-y-3">
        {f.bucket === 'building' && (
          <Field label="パターン名" hint="建物のタブに表示されます。空なら業者名"><Text value={f.pattern_name || ''} onChange={(e) => set({ pattern_name: e.target.value })} /></Field>
        )}
        <Field label="業者名"><Text value={f.vendor} onChange={(e) => set({ vendor: e.target.value })} placeholder="例：住環テクノ" /></Field>
        <Field label="書類名・工事名"><Text value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="例：外構工事 御見積書" /></Field>
        <Field label="発行日"><input type="date" className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" value={f.issued_on || ''} onChange={(e) => set({ issued_on: e.target.value })} /></Field>
        <Field label="明細の金額" hint="税抜なら、合計に消費税10%を足して計算します">
          <Chips options={[{ key: 'excl', label: '税抜（消費税は別）' }, { key: 'incl', label: '税込・非課税' }]} value={f.tax_mode} onChange={(v) => set({ tax_mode: v })} />
        </Field>
        <Field label="区分"><Chips options={BUCKETS} value={f.bucket} onChange={(v) => set({ bucket: v })} /></Field>
        <Field label="状態" hint="行ごとに変えることもできます（「予算」と書かれた行は仮置き など）"><Chips options={STATUSES} value={f.status} onChange={(v) => set({ status: v })} /></Field>
        <Field label="メモ"><textarea rows={3} className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="flex gap-2">
          {doc && <button className="rounded-xl border border-rose-300 px-4 py-3 text-sm text-rose-600" onClick={del}>削除</button>}
          <button className="flex-1 rounded-xl bg-moss py-3 font-bold text-white" onClick={save}>保存</button>
        </div>
      </div>
    </BottomSheet>
  )
}

// ───────── 支払い ─────────
const byDue = (a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999') || (a.sort || 0) - (b.sort || 0)
const monthLabel = (d) => (d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月` : '時期未定')

function PayRow({ p, vendor, onOpen }) {
  const s = sourceOf(p.source)
  return (
    <button onClick={onOpen} className={`flex w-full items-center gap-2 py-1.5 text-left text-sm ${p.paid ? 'opacity-60' : ''}`}>
      <span className="w-5 text-center">{p.paid ? '✅' : '⬜'}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{p.label || '支払い'}</span>
        <span className="block truncate text-[11px] text-stone-400">{[vendor, p.due_on?.replaceAll('-', '/'), p.note].filter(Boolean).join(' ・ ')}</span>
      </span>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${s.cls}`}>{s.label}</span>
      <span className="w-24 shrink-0 text-right font-bold">{yen(p.amount)}</span>
    </button>
  )
}

function PayForm({ hid, c, pay, docId, onClose }) {
  const [f, setF] = useState(null)
  useEffect(() => {
    if (!pay) return setF(null)
    setF({ label: '', due_on: '', amount: '', source: 'tbd', paid: false, paid_on: '', note: '', doc_id: docId ?? null, ...pay })
  }, [pay, docId])
  if (!pay || !f) return null
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const save = async () => {
    const row = { label: f.label.trim(), due_on: f.due_on || null, amount: f.amount === '' ? null : f.amount, source: f.source, paid: f.paid, paid_on: f.paid ? (f.paid_on || new Date().toISOString().slice(0, 10)) : null, note: f.note, doc_id: f.doc_id || null }
    const ok = pay._new
      ? await run(supabase.from('cost_payments').insert({ ...row, household_id: hid, sort: Math.max(0, ...c.payments.map((x) => x.sort || 0)) + 1 }))
      : await run(supabase.from('cost_payments').update(row).eq('id', pay.id))
    if (ok) { await c.reload(); onClose() }
  }
  const del = async () => {
    if (!confirm('この支払い予定を削除しますか？')) return
    if (await run(supabase.from('cost_payments').delete().eq('id', pay.id))) { await c.reload(); onClose() }
  }
  return (
    <BottomSheet open title={pay._new ? '支払い予定を追加' : '支払い予定'} onClose={onClose}>
      <div className="space-y-3">
        <Field label="見積書">
          <select className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2 text-sm" value={f.doc_id || ''} onChange={(e) => set({ doc_id: e.target.value || null })}>
            <option value="">（見積書なし）</option>
            {c.docs.map((d) => <option key={d.id} value={d.id}>{d.vendor} {d.title}</option>)}
          </select>
        </Field>
        <Field label="名前"><Text value={f.label} onChange={(e) => set({ label: e.target.value })} placeholder="例：着工金" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="支払い日（予定）"><input type="date" className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" value={f.due_on || ''} onChange={(e) => set({ due_on: e.target.value })} /></Field>
          <Field label="金額（円・税込）"><Num value={f.amount} onChange={(v) => set({ amount: v })} className="w-full" /></Field>
        </div>
        <Field label="お金の出どころ"><Chips options={SOURCES} value={f.source} onChange={(v) => set({ source: v })} /></Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={f.paid} onChange={(e) => set({ paid: e.target.checked })} /> 支払い済み
          {f.paid && <input type="date" className="ml-auto rounded-lg border border-stone-300 px-2 py-1 text-sm" value={f.paid_on || ''} onChange={(e) => set({ paid_on: e.target.value })} />}
        </label>
        <Field label="メモ"><Text value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="flex gap-2">
          {!pay._new && <button className="rounded-xl border border-rose-300 px-4 py-3 text-sm text-rose-600" onClick={del}>削除</button>}
          <button className="flex-1 rounded-xl bg-moss py-3 font-bold text-white" onClick={save}>保存</button>
        </div>
      </div>
    </BottomSheet>
  )
}

export function PaymentsView({ hid, c }) {
  const [pay, setPay] = useState(null)
  const vendorOf = (id) => c.docs.find((d) => d.id === id)?.vendor || ''
  const outIds = new Set(c.docs.filter((d) => !inTotal(d)).map((d) => d.id))
  const outCount = c.payments.filter((p) => outIds.has(p.doc_id)).length
  const pays = c.payments.filter((p) => !outIds.has(p.doc_id)).sort(byDue)
  const sum = (f) => pays.filter(f).reduce((s, p) => s + Number(p.amount || 0), 0)
  const all = sum(() => true)
  const paid = sum((p) => p.paid)
  // 支払い予定が無い・足りない見積書
  const gaps = c.docs.filter(inTotal).map((d) => {
    const t = docTotals(d, c.items).total
    const ps = c.payments.filter((p) => p.doc_id === d.id).reduce((s, p) => s + Number(p.amount || 0), 0)
    return { d, t, left: t - ps }
  }).filter((g) => Math.abs(g.left) >= 1)
  const months = []
  let cum = 0
  for (const p of pays) {
    const m = monthLabel(p.due_on)
    if (!months.length || months[months.length - 1].m !== m) months.push({ m, rows: [], sum: 0 })
    months[months.length - 1].rows.push(p)
    months[months.length - 1].sum += Number(p.amount || 0)
  }
  const addRest = async (g) => {
    if (!confirm(`${g.d.vendor} の残り ${yen(g.left)} を、時期未定の1回払いとして追加しますか？`)) return
    if (await run(supabase.from('cost_payments').insert({ household_id: hid, doc_id: g.d.id, label: '支払い', amount: g.left, source: 'tbd', sort: Math.max(0, ...c.payments.map((x) => x.sort || 0)) + 1 }))) c.reload()
  }
  return (
    <div className="space-y-3">
      <section className="rounded-xl bg-white p-3 shadow-sm">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div><p className="text-[11px] text-stone-500">予定の合計</p><p className="font-black">{man(all)}</p></div>
          <div><p className="text-[11px] text-stone-500">支払い済み</p><p className="font-black text-moss">{man(paid)}</p></div>
          <div><p className="text-[11px] text-stone-500">これから</p><p className="font-black">{man(all - paid)}</p></div>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
          {SOURCES.map((s) => {
            const v = sum((p) => p.source === s.key && !p.paid)
            return v ? <div key={s.key} className={`flex justify-between rounded-lg px-2 py-1 ${s.cls}`}><span>{s.label}</span><b>{man(v)}</b></div> : null
          })}
        </div>
        {sum((p) => p.source === 'tbd' && !p.paid) > 0 && (
          <p className="mt-2 text-[11px] text-stone-500">「未定」は、自己資金・住宅ローン・つなぎ融資のどれで払うか決まっていない分です。完成前の支払いをローンで払うなら、つなぎ融資（または分割実行）が必要です</p>
        )}
      </section>

      {months.map((g) => {
        cum += g.sum
        return (
          <section key={g.m} className="rounded-xl bg-white px-3 py-2 shadow-sm">
            <div className="flex items-center justify-between border-b border-stone-100 pb-1 text-xs">
              <b className="text-stone-700">{g.m}</b>
              <span className="text-stone-500">{man(g.sum)}<span className="ml-2 text-stone-400">累計 {man(cum)}</span></span>
            </div>
            {g.rows.map((p) => <PayRow key={p.id} p={p} vendor={vendorOf(p.doc_id)} onOpen={() => setPay(p)} />)}
          </section>
        )
      })}

      {gaps.length > 0 && (
        <section className="rounded-xl border border-dashed border-amber-400 bg-white p-3">
          <p className="mb-1 text-xs font-bold text-amber-700">支払い予定が入っていない分</p>
          {gaps.map((g) => (
            <div key={g.d.id} className="flex items-center justify-between gap-2 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">{g.d.vendor} <span className="text-xs text-stone-400">{g.d.title}</span></span>
              <span className="shrink-0 font-bold">{yen(g.left)}</span>
              {g.left > 0 && <button className="shrink-0 text-xs font-bold text-moss" onClick={() => addRest(g)}>＋追加</button>}
            </div>
          ))}
        </section>
      )}
      <button className="w-full rounded-xl border border-moss bg-white py-2.5 text-sm font-bold text-moss" onClick={() => setPay({ _new: true })}>＋ 支払い予定を追加</button>
      {outCount > 0 && <p className="px-1 text-[11px] text-stone-400">合計に使わない建物パターンの支払い予定 {outCount}件は含めていません</p>}
      <PayForm hid={hid} c={c} pay={pay} docId={null} onClose={() => setPay(null)} />
    </div>
  )
}

// ───────── VE・CD ─────────
export function VeView({ hid, c, summary }) {
  const [v, setV] = useState(null)
  const groups = VE_STATUSES.map((s) => ({ s, rows: c.ve.filter((x) => x.status === s.key) })).filter((g) => g.rows.length)
  return (
    <div className="space-y-3">
      <section className="rounded-xl bg-white p-3 shadow-sm text-sm">
        <Line label="見積・見込みの合計" v={man(summary.total)} />
        <Line label="採用したVE・CD" v={manSigned(summary.adopted)} />
        <Line label="採用後の総額" v={man(summary.withVe)} bold />
        {summary.considering !== 0 && (
          <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800">
            案・検討中を全部採用すると {manSigned(summary.considering)} → {man(summary.withVe + summary.considering)}
            <span className="block text-[11px] text-amber-700/80">同じ工事の別案（どちらか一方）も足し算しているので目安です</span>
          </p>
        )}
        <p className="mt-1 text-[11px] text-stone-400">見積書が出し直されて金額に入ったら「見積に反映済」にすると、二重に引かれません</p>
      </section>
      {groups.map(({ s, rows }) => (
        <section key={s.key} className="space-y-1.5">
          <p className="px-1 text-xs font-bold text-stone-500">{s.label}</p>
          {rows.map((x) => {
            const d = c.docs.find((dd) => dd.id === x.doc_id)
            return (
              <button key={x.id} onClick={() => setV(x)} className="block w-full rounded-xl bg-white p-3 text-left shadow-sm">
                <div className="flex items-start gap-2">
                  <p className={`min-w-0 flex-1 text-sm ${x.status === 'rejected' ? 'text-stone-400 line-through' : ''}`}>{x.title}</p>
                  <span className={`shrink-0 text-sm font-black ${Number(x.delta) < 0 ? 'text-moss' : 'text-rose-600'}`}>{x.delta != null && x.delta !== '' ? manSigned(x.delta) : '—'}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                  <span className={`rounded-full px-2 py-0.5 ${veStatusOf(x.status).cls}`}>{veStatusOf(x.status).label}</span>
                  {d && <span>{d.vendor}</span>}
                  {x.note && <span className="w-full whitespace-pre-wrap">{x.note}</span>}
                </div>
              </button>
            )
          })}
        </section>
      ))}
      <button className="w-full rounded-xl border border-moss bg-white py-2.5 text-sm font-bold text-moss" onClick={() => setV({ _new: true })}>＋ VE・CDの案を追加</button>
      <VeForm hid={hid} c={c} v={v} onClose={() => setV(null)} />
    </div>
  )
}

function VeForm({ hid, c, v, onClose }) {
  const [f, setF] = useState(null)
  const [unit, setUnit] = useState('man')
  useEffect(() => {
    if (!v) return setF(null)
    setF({ title: '', doc_id: null, delta: '', status: 'idea', note: '', ...v })
  }, [v])
  if (!v || !f) return null
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const shownDelta = f.delta === '' || f.delta == null ? '' : unit === 'man' ? Number(f.delta) / 10000 : f.delta
  const save = async () => {
    if (!f.title.trim()) return alert('内容を入れてください')
    const row = { title: f.title.trim(), doc_id: f.doc_id || null, delta: f.delta === '' ? null : f.delta, status: f.status, note: f.note }
    const ok = v._new
      ? await run(supabase.from('cost_ve').insert({ ...row, household_id: hid, sort: Math.max(0, ...c.ve.map((x) => x.sort || 0)) + 1 }))
      : await run(supabase.from('cost_ve').update(row).eq('id', v.id))
    if (ok) { await c.reload(); onClose() }
  }
  const del = async () => {
    if (!confirm('この案を削除しますか？')) return
    if (await run(supabase.from('cost_ve').delete().eq('id', v.id))) { await c.reload(); onClose() }
  }
  return (
    <BottomSheet open title={v._new ? 'VE・CDの案を追加' : 'VE・CDの案'} onClose={onClose}>
      <div className="space-y-3">
        <Field label="内容"><Text value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="例：ブロック積をやめて基礎ブロックに" /></Field>
        <Field label="対象の見積書">
          <select className="w-full rounded-lg border border-stone-300 bg-white px-2 py-2 text-sm" value={f.doc_id || ''} onChange={(e) => set({ doc_id: e.target.value || null })}>
            <option value="">（なし）</option>
            {c.docs.map((d) => <option key={d.id} value={d.id}>{d.vendor} {d.title}</option>)}
          </select>
        </Field>
        <Field label="増減額（税込）" hint="減らす案はマイナスで（例：-180）">
          <div className="flex items-center gap-2">
            <Num value={shownDelta} onChange={(x) => set({ delta: x === '' ? '' : unit === 'man' ? Math.round(x * 10000) : x })} className="flex-1" />
            <Chips options={[{ key: 'man', label: '万円' }, { key: 'yen', label: '円' }]} value={unit} onChange={setUnit} />
          </div>
        </Field>
        <Field label="状態"><Chips options={VE_STATUSES} value={f.status} onChange={(x) => set({ status: x })} /></Field>
        <Field label="メモ（質の変化・リスク・業者の回答など）"><textarea rows={3} className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="flex gap-2">
          {!v._new && <button className="rounded-xl border border-rose-300 px-4 py-3 text-sm text-rose-600" onClick={del}>削除</button>}
          <button className="flex-1 rounded-xl bg-moss py-3 font-bold text-white" onClick={save}>保存</button>
        </div>
      </div>
    </BottomSheet>
  )
}

// ───────── 抜け漏れチェック ─────────
export function ChecksView({ checks, setChecks, furnishYen }) {
  const st = (k) => checks?.[k] || {}
  const set = (k, patch) => setChecks({ ...(checks || {}), [k]: { ...st(k), ...patch } })
  const open = CHECKS.filter((k) => !k.list && !st(k.key).state).length
  return (
    <div className="space-y-2">
      <p className="px-1 text-[11px] text-stone-500">
        見積に入っていないことが多い費用です。「含む」「不要」で消し込み、かかりそうなら見込み額（税込・円）を入れると総額に仮置きで足します。
        {open ? <b className="ml-1 text-rose-600">未確認 {open}件</b> : <b className="ml-1 text-moss">全部確認済み</b>}
      </p>
      {CHECKS.map((k) => {
        const s = st(k.key)
        if (k.list) {
          return (
            <div key={k.key} className="rounded-xl bg-white p-3 shadow-sm">
              <div className="flex items-center justify-between text-sm"><span>{k.label}</span><b>{furnishYen ? yen(furnishYen) : '—'}</b></div>
              <p className="text-[11px] text-stone-400">{k.hint}</p>
            </div>
          )
        }
        return (
          <div key={k.key} className={`rounded-xl bg-white p-3 shadow-sm ${s.state === 'na' || s.state === 'included' ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm">{!s.state && <span className="mr-1 text-rose-500">●</span>}{k.label}</p>
                {k.hint && <p className="text-[11px] text-stone-400">{k.hint}</p>}
              </div>
              <span className="shrink-0 text-[10px] text-stone-400">{bucketLabel(k.bucket)}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {[['included', '含む'], ['na', '不要'], ['added', '見込み額']].map(([key, label]) => (
                <button key={key} type="button" onClick={() => set(k.key, { state: s.state === key ? null : key })}
                  className={`rounded-full px-3 py-1 text-xs ${s.state === key ? 'bg-ink text-white' : 'bg-stone-100 text-stone-600'}`}>{label}</button>
              ))}
              {s.state === 'added' && <><Num value={s.amount ?? ''} onChange={(v) => set(k.key, { amount: v })} className="ml-auto w-28" /><span className="text-xs text-stone-500">円</span></>}
            </div>
            {(s.state || s.note) && (
              <input type="text" placeholder="メモ（どの見積に含まれるか など）" value={s.note || ''} onChange={(e) => set(k.key, { note: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-stone-200 px-2 py-1 text-xs" />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ───────── 取り込み（JSON） ─────────
// { format: 'homest-costs', version: 1, docs: [{ vendor, title, issued_on, tax_mode, bucket, status, note, items: [...], payments: [...] }], ve: [{ doc: 見積書の番号, title, delta, status, note }], checks: {...}, plan: { down_payment } }
export async function importCosts(hid, json, c, { checks, setChecks, plan, update }) {
  let d
  try { d = typeof json === 'string' ? JSON.parse(json) : json } catch { return alert('ファイルを読めませんでした（JSONではありません）') }
  if (d?.format !== 'homest-costs' || !Array.isArray(d.docs)) return alert('homestの費用データではありません')
  const itemN = d.docs.reduce((s, x) => s + (x.items?.length || 0), 0)
  const dup = d.docs.filter((x) => c.docs.some((y) => y.vendor === x.vendor && y.title === x.title && c.items.some((i) => i.doc_id === y.id)))
  if (!confirm(`見積書 ${d.docs.length}件・明細 ${itemN}行・支払い ${d.docs.reduce((s, x) => s + (x.payments?.length || 0), 0)}件・VE/CD ${d.ve?.length || 0}件を追加します。${dup.length ? `\n\n※同じ業者・書類名がすでに${dup.length}件あります。二重に入ります` : ''}`)) return
  // 建物のパターンとして入れ、ほかのパターンを合計から外す（exclusive）
  // 前回の取り込みが途中で止まって明細が空のままの見積書（同じ業者名・書類名）
  const emptyOf = (doc) => c.docs.filter((y) => y.vendor === (doc.vendor || '') && y.title === (doc.title || '') && !c.items.some((i) => i.doc_id === y.id))
  const switchOff = []
  for (const doc of d.docs.filter((x) => x.exclusive && x.pattern_name)) {
    const skip = new Set(emptyOf(doc).map((y) => y.id))
    const others = c.docs.filter((y) => y.bucket === (doc.bucket || 'building') && inTotal(y) && !skip.has(y.id))
    if (others.length && confirm(`「${doc.pattern_name}」を合計に使い、${others.map((y) => `「${patternLabel(y)}」`).join('')}を合計から外しますか？\n（キャンセルすると両方とも合計に入ります。タブのチェックであとから切り替えられます）`)) switchOff.push(...others)
  }
  let sort = Math.max(0, ...c.docs.map((x) => x.sort || 0))
  const ids = []
  for (const doc of d.docs) {
    const { items = [], payments = [], ...head } = doc
    const row = {
      household_id: hid, vendor: head.vendor || '', title: head.title || '', issued_on: head.issued_on || null,
      tax_mode: head.tax_mode || 'incl', bucket: head.bucket || 'fees', status: head.status || 'estimate', note: head.note || '', sort: ++sort,
    }
    if (head.pattern_name) row.pattern_name = head.pattern_name
    if (head.in_total === false) row.in_total = false
    // 明細が空のままの見積書があれば、1つ目に入れ直し、ほかの空のものは消す
    const [empty, ...extra] = emptyOf(head)
    let data
    if (empty) {
      data = { id: empty.id }
      await supabase.from('cost_payments').delete().eq('doc_id', empty.id)
      await supabase.from('cost_docs').update({ in_total: head.in_total !== false, ...(head.pattern_name ? { pattern_name: head.pattern_name } : {}) }).eq('id', empty.id)
      for (const y of extra) await supabase.from('cost_docs').delete().eq('id', y.id)
    } else {
      const r = await supabase.from('cost_docs').insert(row).select('id').single()
      if (r.error) {
        return alert(/in_total|pattern_name/.test(r.error.message) ? 'データベースの更新（supabase/migrations/0013_cost_patterns.sql）を SQL Editor で一度実行してください' : r.error.message)
      }
      data = r.data
    }
    ids.push(data.id)
    if (items.length) {
      const rows = items.map((it, i) => ({
        household_id: hid, doc_id: data.id, section: it.section || '', name: it.name || '', spec: it.spec || '',
        qty: it.qty ?? null, unit: it.unit || '', unit_price: it.unit_price ?? null, amount: it.amount ?? null,
        taxable: it.taxable !== false, status: it.status || null, bucket: it.bucket || null, note: it.note || '', sort: i + 1,
      }))
      // まとめて入れるときは全行で同じ列にそろえる（そろっていないと空欄が「値なし」になり失敗する）
      if (items.some((it) => it.adopted === false)) rows.forEach((r, i) => { r.adopted = items[i].adopted !== false })
      const r = await supabase.from('cost_items').insert(rows)
      if (r.error) {
        await c.reload()
        return alert(/adopted/.test(r.error.message)
          ? 'データベースの更新（supabase/migrations/0014_cost_item_adopted.sql）を SQL Editor で一度実行してから、もう一度取り込んでください'
          : `明細を入れられませんでした：${r.error.message}\nもう一度取り込むと、空の見積書に入れ直します`)
      }
    }
    if (payments.length) {
      const r = await supabase.from('cost_payments').insert(payments.map((p, i) => ({
        household_id: hid, doc_id: data.id, label: p.label || '', due_on: p.due_on || null, amount: p.amount ?? null,
        source: p.source || 'tbd', paid: Boolean(p.paid), note: p.note || '', sort: sort * 100 + i,
      })))
      if (r.error) return alert(r.error.message)
    }
  }
  for (const y of switchOff) await supabase.from('cost_docs').update({ in_total: false }).eq('id', y.id)
  if (d.ve?.length) {
    const r = await supabase.from('cost_ve').insert(d.ve.map((v, i) => ({
      household_id: hid, doc_id: v.doc != null ? ids[v.doc] || null : null, title: v.title || '', delta: v.delta ?? null,
      status: v.status || 'idea', note: v.note || '', sort: Math.max(0, ...c.ve.map((x) => x.sort || 0)) + i + 1,
    })))
    if (r.error) return alert(r.error.message)
  }
  const patch = {}
  if (d.checks) setChecks({ ...(d.checks || {}), ...(checks || {}) })
  if (d.plan?.down_payment != null && (plan.down_payment === '' || plan.down_payment == null)) patch.down_payment = d.plan.down_payment
  if (Object.keys(patch).length) update(patch)
  await c.reload()
  return true
}

export function ImportButton({ onFile, children, className }) {
  const ref = useRef(null)
  return (
    <>
      <button type="button" className={className} onClick={() => ref.current?.click()}>{children}</button>
      <input ref={ref} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''
        if (f) onFile(await f.text())
      }} />
    </>
  )
}

