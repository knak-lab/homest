import { useMemo, useRef, useState } from 'react'
import BottomSheet from './BottomSheet'
import { supabase } from '../lib/supabase'

// スケジュール（JSON）をタスクマニアの「家づくり」PJに取り込む
// { format: 'homest-schedule', version: 1,
//   groups: [{ name: 'BESS', items: [{ text, date: 'YYYY-MM-DD' }] }],
//   paymentDates: [{ vendor: 'BESS', label: '上棟', due_on: 'YYYY-MM-DD' }] }  ← 予算の支払い予定の日付合わせ（任意）
const md = (s) => (s ? `${s.slice(0, 4)}/${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : '')
const uid = () => `hm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export function ScheduleImportButton({ onFile }) {
  const ref = useRef(null)
  return (
    <>
      <button className="rounded-lg bg-white px-2 py-1.5" onClick={() => ref.current?.click()}>📥 取り込み</button>
      <input ref={ref} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''
        if (!f) return
        try {
          const d = JSON.parse(await f.text())
          if (d?.format !== 'homest-schedule' || !Array.isArray(d.groups)) throw new Error()
          onFile(d)
        } catch { alert('homestのスケジュールのファイルではありません') }
      }} />
    </>
  )
}

export function ScheduleImportSheet({ data, pj, hid, onClose, mutate }) {
  const [withPay, setWithPay] = useState(true)
  const [busy, setBusy] = useState(false)
  // 同じ名前のタスクがあればそこへ足す。同じ内容のサブタスクは足さない
  const plan = useMemo(() => {
    if (!data || !pj) return []
    return data.groups.map((g) => {
      const items = [...(g.items || [])].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
      const task = (pj.tasks || []).find((t) => t.name.trim() === g.name.trim())
      const have = new Set((task?.subtasks || []).map((x) => x.text.trim()))
      return {
        name: g.name, task,
        items: items.map((it) => ({ ...it, dup: have.has(it.text.trim()) })),
        start: items.find((i) => i.date)?.date || '', end: [...items].reverse().find((i) => i.date)?.date || '',
      }
    })
  }, [data, pj])
  if (!data) return null
  const addCount = plan.reduce((s, g) => s + g.items.filter((i) => !i.dup).length, 0)
  const pays = data.paymentDates || []

  const run = async () => {
    setBusy(true)
    const ops = []
    for (const g of plan) {
      let taskId = g.task?.id
      if (!taskId) {
        taskId = uid()
        ops.push({ op: 'addTask', projectId: pj.id, task: { id: taskId, name: g.name, startDate: g.start, endDate: g.end } })
      } else {
        // 既存のタスクは期間を広げるだけ（縮めない）
        const s = [g.task.startDate, g.start].filter(Boolean).sort()[0] || ''
        const e = [g.task.endDate, g.end].filter(Boolean).sort().reverse()[0] || ''
        if (s !== (g.task.startDate || '') || e !== (g.task.endDate || '')) ops.push({ op: 'update', kind: 'task', id: taskId, fields: { startDate: s, endDate: e } })
      }
      for (const it of g.items.filter((i) => !i.dup)) {
        ops.push({ op: 'addSubtask', taskId, subtask: { id: uid(), text: it.text, scheduledDate: it.date || '' } })
      }
    }
    // 予算の支払い予定の日付を合わせる
    let payMsg = ''
    if (withPay && pays.length && hid) {
      const [{ data: docs }, { data: ps }] = await Promise.all([
        supabase.from('cost_docs').select('id,vendor').eq('household_id', hid),
        supabase.from('cost_payments').select('id,doc_id,label,due_on').eq('household_id', hid),
      ])
      let n = 0
      for (const r of pays) {
        const hit = (ps || []).find((p) => p.label.includes(r.label) && (docs || []).find((d) => d.id === p.doc_id)?.vendor.includes(r.vendor))
        if (hit && hit.due_on !== r.due_on) { await supabase.from('cost_payments').update({ due_on: r.due_on }).eq('id', hit.id); n++ }
      }
      payMsg = n ? `\n予算の支払い予定 ${n}件の日付を合わせました` : ''
    }
    await mutate(ops)
    setBusy(false)
    alert(`タスクマニアに ${addCount}件 追加しました${payMsg}`)
    onClose()
  }

  return (
    <BottomSheet open title="スケジュールを取り込む" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-stone-500">タスクマニアの「{pj?.name}」に、次のタスクとサブタスクを追加します。上旬・中旬・下旬は 5日・15日・25日 にしています。</p>
        {plan.map((g) => (
          <section key={g.name} className="rounded-xl border border-stone-200">
            <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50 px-3 py-1.5">
              <b>{g.name}</b>
              <span className="text-[11px] text-stone-500">{g.task ? '既存のタスクに追加' : '新しいタスク'} ・ {md(g.start)}〜{md(g.end)}</span>
            </div>
            <ul className="divide-y divide-stone-100">
              {g.items.map((it, i) => (
                <li key={i} className={`flex gap-2 px-3 py-1.5 text-xs ${it.dup ? 'text-stone-300 line-through' : ''}`}>
                  <span className="w-20 shrink-0 text-stone-500">{md(it.date)}</span>
                  <span className="min-w-0 flex-1">{it.text}</span>
                  {it.dup && <span className="shrink-0 no-underline">登録済み</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {pays.length > 0 && (
          <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={withPay} onChange={(e) => setWithPay(e.target.checked)} />
            <span>予算の支払い予定の日付もこのスケジュールに合わせる
              <span className="mt-1 block text-[11px] text-amber-800/80">{pays.map((p) => `${p.vendor} ${p.label} → ${md(p.due_on)}`).join('、')}</span>
            </span>
          </label>
        )}
        <button disabled={busy || !addCount} className="w-full rounded-xl bg-moss py-3 font-bold text-white disabled:opacity-40" onClick={run}>
          {busy ? '追加中…' : `タスクマニアに追加（${addCount}件）`}
        </button>
      </div>
    </BottomSheet>
  )
}
