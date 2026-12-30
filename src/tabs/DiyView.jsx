import { useState } from 'react'
import { Num } from './Costs'
import { itemTotal, partTotal } from './furnishItems'

// DIYの詳細見積。「資金」の家具・家電とDIYの品目リスト（DIY）と同じデータを編集する
const PART_KINDS = ['材料', '道具', '外注', '運搬', 'その他']
const uid = () => Math.random().toString(36).slice(2, 10)
const yen = (v) => `${Math.round(Number(v) || 0).toLocaleString()}円`
const man = (v) => `${(Math.round(((Number(v) || 0) / 10000) * 10) / 10).toLocaleString()}万円`

export default function DiyView({ list, setList, onOpenList }) {
  const items = list || []
  const diy = items.filter((x) => x.cat === 'diy')
  const [openId, setOpenId] = useState(null)
  const edit = (id, patch) => setList(items.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  const editPart = (id, pid, patch) => {
    const x = items.find((y) => y.id === id)
    edit(id, { parts: x.parts.map((pt) => (pt.id === pid ? { ...pt, ...patch } : pt)) })
  }
  const addItem = () => {
    const id = uid()
    setList([...items, { id, cat: 'diy', name: '', qty: 1, price: '', on: true, url: '', note: '' }])
    setOpenId(id)
  }
  const removeItem = (x) => {
    if (!confirm(`「${x.name || 'この品目'}」を削除しますか？\n資金の品目リストからも消えます`)) return
    setList(items.filter((y) => y.id !== x.id))
  }
  const total = diy.filter((x) => x.on !== false).reduce((t, x) => t + itemTotal(x), 0)
  const detailed = diy.filter((x) => x.parts?.length).length
  const byKind = {}
  diy.filter((x) => x.on !== false).forEach((x) => (x.parts || []).filter((pt) => pt.on !== false)
    .forEach((pt) => { byKind[pt.kind || '材料'] = (byKind[pt.kind || '材料'] || 0) + partTotal(pt) }))

  return (
    <div className="space-y-2">
      <section className="rounded-xl bg-white p-3 shadow-sm">
        <div className="flex items-baseline justify-between">
          <p className="text-sm font-bold">🔨 DIYの合計</p>
          <p className="text-xl font-black">{man(total)}</p>
        </div>
        <p className="text-[11px] text-stone-500">{diy.length}品目・詳細見積あり {detailed}品目</p>
        {Object.keys(byKind).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-stone-600">
            {PART_KINDS.filter((k) => byKind[k]).map((k) => <span key={k}>{k} {man(byKind[k])}</span>)}
          </div>
        )}
        <p className="mt-1 text-[11px] text-stone-400">
          「資金」の品目リストのDIYと同じデータです。ここで直すと品目リストと総額にも反映されます。
          <button className="ml-1 font-bold text-moss" onClick={onOpenList}>品目リストを見る</button>
        </p>
      </section>

      {diy.map((x) => {
        const open = openId === x.id
        const t = itemTotal(x)
        const parts = x.parts || []
        return (
          <section key={x.id} className={`rounded-xl bg-white shadow-sm ${x.on === false ? 'opacity-60' : ''}`}>
            <div className="flex items-center gap-2 px-3 py-2.5">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#3f6212]" checked={x.on !== false}
                onChange={(e) => edit(x.id, { on: e.target.checked })} aria-label="合計に入れる" />
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpenId(open ? null : x.id)}>
                <span className="block truncate text-sm font-bold">{x.name || '（名前なし）'}</span>
                <span className="block text-[11px] text-stone-400">
                  {parts.length ? `詳細見積 ${parts.length}行` : `${Number(x.price || 0).toLocaleString()}円 × ${x.qty || 0}`}
                </span>
              </button>
              <span className="shrink-0 text-sm font-black">{yen(t)}</span>
              <button className="shrink-0 px-1 text-xs text-stone-400" onClick={() => setOpenId(open ? null : x.id)}>{open ? '▲' : '▼'}</button>
            </div>

            {open && (
              <div className="space-y-2 border-t border-stone-100 px-3 pt-2 pb-3">
                <input type="text" value={x.name} placeholder="品目名（例：薪棚）" onChange={(e) => edit(x.id, { name: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-2 py-1.5 text-base" />

                {parts.length === 0 ? (
                  <div className="space-y-2 rounded-lg bg-stone-50 p-2">
                    <div className="flex items-center gap-1.5 text-xs text-stone-500">
                      <Num value={x.price} onChange={(v) => edit(x.id, { price: v })} className="w-28" />
                      <span>円 ×</span>
                      <Num value={x.qty} onChange={(v) => edit(x.id, { qty: v })} className="w-16" />
                      <span className="ml-auto font-bold text-ink">{yen(t)}</span>
                    </div>
                    <button className="w-full rounded-lg border border-moss bg-white py-2 text-sm font-bold text-moss"
                      onClick={() => edit(x.id, { parts: [{ id: uid(), kind: '材料', name: x.name || '材料', spec: '', qty: x.qty || 1, unit: '', price: x.price || '', on: true }] })}>
                      ＋ 材料・道具ごとに詳しく見積もる
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
                    {parts.map((pt) => (
                      <PartRow key={pt.id} pt={pt} onChange={(patch) => editPart(x.id, pt.id, patch)}
                        onRemove={() => edit(x.id, { parts: parts.filter((q) => q.id !== pt.id) })} />
                    ))}
                    <div className="flex items-center justify-between px-2 py-1.5">
                      <button className="text-xs font-bold text-moss"
                        onClick={() => edit(x.id, { parts: [...parts, { id: uid(), kind: '材料', name: '', spec: '', qty: 1, unit: '', price: '', on: true }] })}>＋ 行を追加</button>
                      <span className="text-sm font-black">計 {yen(t)}</span>
                    </div>
                  </div>
                )}

                <input type="url" value={x.url || ''} placeholder="参考ページのURL" onChange={(e) => edit(x.id, { url: e.target.value })}
                  className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm" />
                <textarea value={x.note || ''} rows={2} placeholder="メモ（サイズ・作り方・いつ作るか など）" onChange={(e) => edit(x.id, { note: e.target.value })}
                  className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm" />
                <div className="flex justify-between">
                  {parts.length > 0 && (
                    <button className="text-xs text-stone-500" onClick={() => {
                      if (confirm('詳細見積をやめて、単価×数量に戻しますか？（明細の行は消えます）')) edit(x.id, { parts: [], price: x.qty ? Math.round(t / (Number(x.qty) || 1)) : t })
                    }}>詳細見積をやめる</button>
                  )}
                  <button className="ml-auto text-xs text-rose-600" onClick={() => removeItem(x)}>この品目を削除</button>
                </div>
              </div>
            )}
          </section>
        )
      })}

      <button className="w-full rounded-xl border border-moss bg-white py-2.5 text-sm font-bold text-moss" onClick={addItem}>＋ DIYを追加</button>
    </div>
  )
}

function PartRow({ pt, onChange, onRemove }) {
  const sub = partTotal(pt)
  return (
    <div className={`space-y-1 px-2 py-2 ${pt.on === false ? 'bg-stone-50 opacity-50' : ''}`}>
      <div className="flex items-center gap-1.5">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#3f6212]" checked={pt.on !== false} onChange={(e) => onChange({ on: e.target.checked })} aria-label="採用" />
        <select value={pt.kind || '材料'} onChange={(e) => onChange({ kind: e.target.value })}
          className="shrink-0 rounded border border-stone-200 bg-white px-1 py-1 text-xs">
          {PART_KINDS.map((k) => <option key={k}>{k}</option>)}
        </select>
        <input type="text" value={pt.name} placeholder="名前（例：防腐SPF 2×4 6ft）" onChange={(e) => onChange({ name: e.target.value })}
          className="min-w-0 flex-1 rounded border border-stone-200 px-1.5 py-1 text-sm" />
        <button className="shrink-0 px-1 text-stone-400" aria-label="行を削除" onClick={onRemove}>✕</button>
      </div>
      <div className="flex items-center gap-1 pl-5 text-xs text-stone-500">
        <Num value={pt.price} onChange={(v) => onChange({ price: v })} className="w-24" />
        <span>円×</span>
        <Num value={pt.qty} onChange={(v) => onChange({ qty: v })} className="w-14" />
        <input type="text" value={pt.unit || ''} placeholder="本" onChange={(e) => onChange({ unit: e.target.value })}
          className="w-10 rounded border border-stone-200 px-1 py-1 text-xs" />
        <span className="ml-auto font-bold text-ink">{yen(sub)}</span>
      </div>
      <input type="text" value={pt.spec || ''} placeholder="サイズ・買う店・URLなど" onChange={(e) => onChange({ spec: e.target.value })}
        className="ml-5 w-[calc(100%-1.25rem)] rounded border border-stone-100 px-1.5 py-1 text-[11px]" />
    </div>
  )
}
