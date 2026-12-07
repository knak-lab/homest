import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ReactFlow, ReactFlowProvider, Background, Handle, Position, BaseEdge,
  useNodesState, useInternalNode, useReactFlow,
} from '@xyflow/react'
import { supabase } from '../lib/supabase'
import { NODE_COLORS } from '../lib/constants'
import BottomSheet from '../components/BottomSheet'
import Attachments from '../components/Attachments'
import { linkKind } from '../lib/linkKind'
import PhotoViewer from '../components/PhotoViewer'

// ───────── 子ノードの自動配置（360°放射状） ─────────
const angDist = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d }

function placeChild(parent, wishes) {
  const kids = wishes.filter((w) => w.parent_id === parent.id)
  const used = kids.map((k) => Math.atan2(k.y - parent.y, k.x - parent.x))
  const minGap = (c) => (used.length ? Math.min(...used.map((a) => angDist(a, c))) : Math.PI)
  const gp = wishes.find((w) => w.id === parent.parent_id)
  let angle, R
  if (!gp) {
    // 中心ノード：全周のうち、いちばん空いている方向へ
    R = 210
    const cands = Array.from({ length: 24 }, (_, i) => -Math.PI / 2 + (i * Math.PI) / 12)
    angle = cands.reduce((best, c) => (minGap(c) > minGap(best) + 1e-6 ? c : best), cands[0])
  } else {
    // それ以外：中心から外へ向かう方向を基準に、兄弟と重ならない角度
    R = 170
    const base = Math.atan2(parent.y - gp.y, parent.x - gp.x)
    const cands = [0, 1, -1, 2, -2, 3, -3, 4, -4].map((k) => base + k * 0.45)
    angle = cands.find((c) => minGap(c) >= 0.4) ?? cands.reduce((b, c) => (minGap(c) > minGap(b) ? c : b), cands[0])
  }
  return { x: parent.x + R * Math.cos(angle), y: parent.y + R * Math.sin(angle) }
}

// ───────── 親を動かしたとき、配下を周りの空きスペースへ並べ直す ─────────
// 位置(x,y)はノードの左上。大きさは文字数からおおよそで見積もる
const boxOf = (w, p = w) => {
  const width = Math.min(160, Math.max(56, (w.title || '').length * 13 + 26))
  return { x: p.x, y: p.y, w: width, h: 40 }
}
const overlaps = (a, b, pad = 14) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad

export function relayoutSubtree(rootId, rootPos, wishes) {
  const byId = Object.fromEntries(wishes.map((w) => [w.id, w]))
  const kidsOf = {}
  wishes.forEach((w) => { if (w.parent_id) (kidsOf[w.parent_id] ||= []).push(w) })
  const subtree = new Set([rootId]); const st = [rootId]
  while (st.length) { const id = st.pop(); (kidsOf[id] || []).forEach((k) => { subtree.add(k.id); st.push(k.id) }) }
  // 配下以外のノードは障害物
  const occupied = wishes.filter((w) => !subtree.has(w.id)).map((w) => boxOf(w))
  const pos = { [rootId]: { x: rootPos.x, y: rootPos.y } }
  occupied.push(boxOf(byId[rootId], rootPos))
  const center = (w, p) => { const b = boxOf(w, p); return { x: b.x + b.w / 2, y: b.y + b.h / 2 } }

  const queue = [rootId]
  while (queue.length) {
    const pid = queue.shift(); const parent = byId[pid]
    const kids = kidsOf[pid] || []
    if (!kids.length) continue
    const pc = center(parent, pos[pid])
    // 外向きの方向：親の親から見た向き（中心ノードの真下なら右向き）
    const gp = parent.parent_id && byId[parent.parent_id]
    const gpPos = gp && (pos[gp.id] || gp)
    const gc = gp ? center(gp, gpPos) : null
    const base = gc ? Math.atan2(pc.y - gc.y, pc.x - gc.x) : 0
    // 元の並び順（親から見た角度の順）をなるべく保つ
    const oldPc = center(parent, parent)
    const oldBase = gp ? Math.atan2(oldPc.y - center(gp, gp).y, oldPc.x - center(gp, gp).x) : 0
    const rel = (k) => { let a = Math.atan2(center(k, k).y - oldPc.y, center(k, k).x - oldPc.x) - oldBase; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a }
    const sorted = [...kids].sort((a, b) => rel(a) - rel(b))
    const n = sorted.length
    const spread = Math.min(Math.PI * 1.1, 0.5 * (n - 1))
    sorted.forEach((k, i) => {
      const want = base + (n > 1 ? -spread / 2 + (spread * i) / (n - 1) : 0)
      let best = null
      outer: for (const R of [170, 220, 270, 330, 400]) {
        for (const off of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.5, -1.5]) {
          const a = want + off
          const c = { x: pc.x + R * Math.cos(a), y: pc.y + R * Math.sin(a) }
          const b = boxOf(k, { x: c.x - boxOf(k).w / 2, y: c.y - 20 })
          if (!occupied.some((o) => overlaps(o, b))) { best = b; break outer }
        }
      }
      if (!best) { const c = { x: pc.x + 170 * Math.cos(want), y: pc.y + 170 * Math.sin(want) }; best = boxOf(k, { x: c.x - boxOf(k).w / 2, y: c.y - 20 }) }
      pos[k.id] = { x: Math.round(best.x), y: Math.round(best.y) }
      occupied.push(best)
      queue.push(k.id)
    })
  }
  return pos
}

// ───────── 箇条書き（インデント）テキストの読み取り ─────────
// 例：「薪ストーブ」「  ・リビングの中心」のように、字下げで親子を表す
export function parseOutline(text) {
  const lines = text.split(/\r?\n/).map((raw) => {
    const m = raw.replace(/\t/g, '    ').replace(/\u3000/g, '  ').match(/^(\s*)(.*)$/)
    const title = m[2].replace(/^([-*・•●○◯▶▷→]|\d+[.)．、])\s*/, '').trim()
    return { indent: m[1].length, title }
  }).filter((l) => l.title)
  // 字下げ幅がバラついても、前の行より深いか浅いかで階層を決める
  const stack = []
  return lines.map((l) => {
    while (stack.length && l.indent < stack[stack.length - 1]) stack.pop()
    if (!stack.length || l.indent > stack[stack.length - 1]) stack.push(l.indent)
    return { depth: stack.length - 1, title: l.title }
  })
}

// ───────── ノードとエッジの見た目 ─────────
const hiddenHandle = { top: '50%', left: '50%', opacity: 0, pointerEvents: 'none', width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0 }

function WishNode({ data }) {
  const { wish, isRoot, selected, hiddenCount, attachCount, creatorColor, drop } = data
  const dropRing = drop === 'child' ? 'ring-4 ring-sky-500' : drop === 'swap' ? 'ring-4 ring-amber-500' : drop === 'ng' ? 'ring-4 ring-red-400 opacity-60' : ''
  return (
    <div
      className={`relative rounded-2xl border border-stone-300 px-3 py-2 text-center shadow-sm ${isRoot ? 'min-w-28 text-base font-bold' : 'text-sm'} ${selected && !drop ? 'ring-3 ring-moss' : ''} ${dropRing}`}
      style={{ background: wish.color, maxWidth: 160 }}
    >
      {drop && (
        <span className={`absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold text-white ${drop === 'child' ? 'bg-sky-500' : drop === 'swap' ? 'bg-amber-500' : 'bg-red-400'}`}>
          {drop === 'child' ? 'ここの子にする' : drop === 'swap' ? '親子を入れ替え' : '移動できません'}
        </span>
      )}
      <Handle type="target" position={Position.Top} style={hiddenHandle} isConnectable={false} />
      <Handle type="source" position={Position.Top} style={hiddenHandle} isConnectable={false} />
      {creatorColor && !isRoot && <span className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full border border-white" style={{ background: creatorColor }} />}
      <span className="break-words whitespace-pre-wrap">{wish.title || '（無題）'}</span>
      {(wish.in_priority || attachCount > 0 || wish.note) && (
        <span className="mt-0.5 block text-[10px] text-stone-500">
          {wish.in_priority && '⭐'}{wish.note && ' 📝'}{attachCount > 0 && ` 📎${attachCount}`}
        </span>
      )}
      {hiddenCount > 0 && (
        <span className="absolute -right-2 -bottom-2 rounded-full bg-stone-700 px-1.5 text-[10px] text-white">+{hiddenCount}</span>
      )}
    </div>
  )
}

// 中心どうしを、マインドマップらしい柔らかい曲線でつなぐ（根元ほど太く、枝ごとに色分け）
function CurveEdge({ source, target, data }) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  if (!s || !t) return null
  const c = (n) => [n.internals.positionAbsolute.x + (n.measured?.width ?? 0) / 2, n.internals.positionAbsolute.y + (n.measured?.height ?? 0) / 2]
  const [sx, sy] = c(s); const [tx, ty] = c(t)
  const dx = tx - sx; const dy = ty - sy
  // 横に長い線は横方向に、縦に長い線は縦方向にふくらませる
  const path = Math.abs(dx) >= Math.abs(dy)
    ? `M${sx},${sy} C${sx + dx * 0.5},${sy} ${tx - dx * 0.5},${ty} ${tx},${ty}`
    : `M${sx},${sy} C${sx},${sy + dy * 0.5} ${tx},${ty - dy * 0.5} ${tx},${ty}`
  const width = Math.max(2, 7 - (data?.depth ?? 1) * 2)
  return <BaseEdge path={path} style={{ stroke: data?.color ?? '#a8a29e', strokeWidth: width, strokeLinecap: 'round', opacity: 0.75 }} />
}

const BRANCH_COLORS = ['#e07a5f', '#81b29a', '#f2cc8f', '#3d85c6', '#b07cc6', '#e5989b', '#6d9886', '#d4a373']

const nodeTypes = { wish: WishNode }
const edgeTypes = { curve: CurveEdge }

// ───────── 本体 ─────────
export default function MindMap(props) {
  return (
    <ReactFlowProvider>
      <MindMapInner {...props} />
    </ReactFlowProvider>
  )
}

function MindMapInner({ ctx }) {
  const hid = ctx.household.id
  const [wishes, setWishes] = useState([])
  const [attachCounts, setAttachCounts] = useState({})
  const [selectedId, setSelectedId] = useState(null)
  const [focusId, setFocusId] = useState(null)
  const [editId, setEditId] = useState(null)
  const [addParentId, setAddParentId] = useState(null)
  const [insertFor, setInsertFor] = useState(null)
  const [moveFrom, setMoveFrom] = useState(null) // 親を付け替えるノード（移動先を選んでいる間）
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const { fitView, getIntersectingNodes } = useReactFlow()
  const [lastTap, setLastTap] = useState({ id: null, t: 0 }) // ダブルタップ判定

  const load = useCallback(async () => {
    const [w, a] = await Promise.all([
      supabase.from('wishes').select('*').eq('household_id', hid).order('created_at'),
      supabase.from('attachments').select('target_id').eq('household_id', hid).eq('target_type', 'wish'),
    ])
    if (w.error) return alert(w.error.message)
    setWishes(w.data)
    const counts = {}
    a.data?.forEach((r) => { counts[r.target_id] = (counts[r.target_id] || 0) + 1 })
    setAttachCounts(counts)
  }, [hid])

  useEffect(() => {
    load()
    const onVis = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [load])

  const byId = useMemo(() => Object.fromEntries(wishes.map((w) => [w.id, w])), [wishes])
  const childrenOf = useMemo(() => {
    const m = {}
    wishes.forEach((w) => { if (w.parent_id) (m[w.parent_id] ||= []).push(w.id) })
    return m
  }, [wishes])
  const descendants = useCallback((id) => {
    const out = []; const stack = [...(childrenOf[id] || [])]
    while (stack.length) { const x = stack.pop(); out.push(x); stack.push(...(childrenOf[x] || [])) }
    return out
  }, [childrenOf])

  // 表示するノード（折りたたみ・フォーカスを反映）
  const visible = useMemo(() => {
    const roots = focusId && byId[focusId] ? [focusId] : wishes.filter((w) => !w.parent_id).map((w) => w.id)
    const out = []; const stack = [...roots]
    while (stack.length) {
      const id = stack.pop(); out.push(id)
      if (!byId[id]?.collapsed) stack.push(...(childrenOf[id] || []))
    }
    return out
  }, [wishes, byId, childrenOf, focusId])

  useEffect(() => {
    const creator = Object.fromEntries(ctx.members.map((m) => [m.user_id, m.color]))
    setNodes(visible.map((id) => {
      const w = byId[id]
      return {
        id, type: 'wish', position: { x: w.x, y: w.y },
        data: {
          wish: w, isRoot: !w.parent_id, selected: id === selectedId,
          hiddenCount: w.collapsed ? descendants(id).length : 0,
          attachCount: attachCounts[id] || 0,
          creatorColor: creator[w.created_by],
        },
      }
    }))
  }, [visible, byId, selectedId, attachCounts, descendants, ctx.members, setNodes])

  const edges = useMemo(() => {
    const vis = new Set(visible)
    // 第1階層のノードごとに色を決め、その配下の線も同じ色にする
    const top = {}; const depth = {}
    const rootIds = wishes.filter((w) => !w.parent_id).map((w) => w.id)
    rootIds.forEach((r) => (childrenOf[r] || []).forEach((c, i) => {
      const stack = [[c, 1]]
      while (stack.length) {
        const [id, d] = stack.pop(); top[id] = BRANCH_COLORS[i % BRANCH_COLORS.length]; depth[id] = d
        ;(childrenOf[id] || []).forEach((k) => stack.push([k, d + 1]))
      }
    }))
    return visible.filter((id) => byId[id].parent_id && vis.has(byId[id].parent_id))
      .map((id) => ({ id: `e-${id}`, source: byId[id].parent_id, target: id, type: 'curve', data: { color: top[id], depth: depth[id] } }))
  }, [visible, byId, wishes, childrenOf])

  useEffect(() => { setTimeout(() => fitView({ padding: 0.3, duration: 300 }), 50) }, [focusId, fitView])

  const patch = async (id, values) => {
    setWishes((ws) => ws.map((w) => (w.id === id ? { ...w, ...values } : w)))
    const { error } = await supabase.from('wishes').update({ ...values, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) alert(error.message)
  }

  // 位置をまとめて反映（親子の付け替えがあれば一緒に）
  const applyPositions = async (pos, extra = {}) => {
    setWishes((ws) => ws.map((w) => (pos[w.id] ? { ...w, ...pos[w.id], ...(extra[w.id] || {}) } : w)))
    const now = new Date().toISOString()
    const results = await Promise.all(Object.entries(pos).map(([id, p]) =>
      supabase.from('wishes').update({ ...p, ...(extra[id] || {}), updated_at: now }).eq('id', id)))
    const failed = results.find((r) => r.error)
    if (failed) { alert(failed.error.message); load() }
  }

  // ドラッグ中に重なっているノード（いちばん近いもの）と、落としたときの動き
  const dropTargetOf = (node) => {
    const cx = node.position.x + (node.measured?.width || 0) / 2; const cy = node.position.y + (node.measured?.height || 0) / 2
    const hits = getIntersectingNodes(node).filter((n) => n.id !== node.id)
    if (!hits.length) return null
    const d = (n) => Math.hypot(n.position.x + (n.measured?.width || 0) / 2 - cx, n.position.y + (n.measured?.height || 0) / 2 - cy)
    const t = hits.reduce((a, b) => (d(b) < d(a) ? b : a))
    const w = byId[node.id]
    let kind = 'child'
    if (t.id === w.parent_id) kind = byId[t.id]?.parent_id ? 'swap' : 'ng'
    else if (descendants(node.id).includes(t.id)) kind = 'ng'
    return { id: t.id, kind }
  }
  const showDrop = (target) => setNodes((ns) => ns.map((n) => {
    const drop = target && n.id === target.id ? target.kind : undefined
    return n.data.drop === drop ? n : { ...n, data: { ...n.data, drop } }
  }))
  const onNodeDrag = (_e, node) => { if (byId[node.id]?.parent_id) showDrop(dropTargetOf(node)) }
  const onNodeDragStop = (_e, node) => {
    const w = byId[node.id]
    const target = w?.parent_id ? dropTargetOf(node) : null
    showDrop(null)
    const snapBack = () => setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, position: { x: w.x, y: w.y } } : n)))
    if (!target) {
      const p = { x: node.position.x, y: node.position.y }
      // 中心ノードは全体をそのまま平行移動、それ以外は配下を新しい位置の周りへ並べ直す
      if (!w.parent_id) {
        const dx = p.x - w.x; const dy = p.y - w.y
        return applyPositions(Object.fromEntries(wishes.map((x) => [x.id, { x: x.x + dx, y: x.y + dy }])))
      }
      if (!(childrenOf[node.id] || []).length) return patch(node.id, p)
      return applyPositions(relayoutSubtree(node.id, p, wishes))
    }
    if (target.kind === 'ng') return snapBack()
    if (target.kind === 'swap') return swapWithParent(node.id)
    if (target.id === w.parent_id) return snapBack()
    reparent(node.id, target.id)
  }
  const onNodeTap = (id) => {
    if (moveFrom) return reparent(moveFrom, id)
    const now = Date.now()
    if (lastTap.id === id && now - lastTap.t < 350) { setLastTap({ id: null, t: 0 }); setSelectedId(id); return setEditId(id) }
    setLastTap({ id, t: now }); setSelectedId(id)
  }

  // 選んだノードと親を入れ替える（親の位置・ほかの子は選んだノードへ、選んだノードの子は元の親へ）
  const swapWithParent = async (id) => {
    const node = byId[id]; const parent = byId[node.parent_id]
    if (!parent || !parent.parent_id) return alert('中心ノードとは入れ替えられません')
    const siblings = (childrenOf[parent.id] || []).filter((c) => c !== id)
    const kids = childrenOf[id] || []
    const changes = [
      [id, { parent_id: parent.parent_id, x: parent.x, y: parent.y, collapsed: false }],
      [parent.id, { parent_id: id, x: node.x, y: node.y }],
      ...siblings.map((c) => [c, { parent_id: id }]),
      ...kids.map((c) => [c, { parent_id: parent.id }]),
    ]
    setWishes((ws) => ws.map((w) => { const c = changes.find(([cid]) => cid === w.id); return c ? { ...w, ...c[1] } : w }))
    const now = new Date().toISOString()
    // 親子のつながりを一時的に切ってから付け替える（途中で輪にならないように）
    await supabase.from('wishes').update({ parent_id: parent.parent_id }).eq('id', id)
    const results = await Promise.all(changes.map(([cid, v]) => supabase.from('wishes').update({ ...v, updated_at: now }).eq('id', cid)))
    const failed = results.find((r) => r.error)
    if (failed) { alert(failed.error.message); load() }
  }

  // 選んだノードと親の間に、新しい親を差し込む
  const insertParent = async (id, title) => {
    const node = byId[id]; const parent = byId[node.parent_id]
    if (!parent) return
    const pos = { x: (node.x + parent.x) / 2, y: (node.y + parent.y) / 2 }
    const { data, error } = await supabase.from('wishes').insert({ household_id: hid, parent_id: parent.id, title, ...pos }).select().single()
    if (error) return alert(error.message)
    // 子は元の位置から少し外側へずらす
    const nx = node.x + (node.x - parent.x) * 0.35; const ny = node.y + (node.y - parent.y) * 0.35
    setWishes((ws) => [...ws.map((w) => (w.id === id ? { ...w, parent_id: data.id, x: nx, y: ny } : w)), data])
    const { error: e2 } = await supabase.from('wishes').update({ parent_id: data.id, x: nx, y: ny, updated_at: new Date().toISOString() }).eq('id', id)
    if (e2) { alert(e2.message); load() }
    setSelectedId(data.id)
  }

  // 親を付け替える：配下ごと、選んだノードの子にする（位置も新しい親のそばへ配下ごと移す）
  const reparent = async (id, newParentId) => {
    setMoveFrom(null)
    const node = byId[id]; const np = byId[newParentId]
    if (!node || !np || node.parent_id === newParentId) return
    if (newParentId === id || descendants(id).includes(newParentId)) return alert('自分自身や、自分の下にあるノードには付け替えられません')
    const others = wishes.filter((w) => w.id !== id && !descendants(id).includes(w.id))
    const start = placeChild(np, others)
    // 新しい親の下に付けた状態で、配下を周りの空きへ並べ直す
    const next = wishes.map((w) => (w.id === id ? { ...w, parent_id: newParentId } : w))
    const pos = relayoutSubtree(id, start, next)
    if (np.collapsed) patch(newParentId, { collapsed: false })
    await applyPositions(pos, { [id]: { parent_id: newParentId } })
    setSelectedId(id)
  }

  const addChild = async (parentId, title) => {
    const parent = byId[parentId]
    const pos = placeChild(parent, wishes)
    const { data, error } = await supabase.from('wishes')
      .insert({ household_id: hid, parent_id: parentId, title, ...pos })
      .select().single()
    if (error) return alert(error.message)
    setWishes((ws) => [...ws, data])
    if (parent.collapsed) patch(parentId, { collapsed: false })
  }

  // インデント付きテキストからまとめて追加（OCR結果の貼り付け用）
  const addBulk = async (parentId, text) => {
    const rows = parseOutline(text)
    if (!rows.length) return 0
    let local = [...wishes]
    const stack = [parentId]
    let count = 0
    for (const { depth, title } of rows) {
      const pid = stack[Math.min(depth, stack.length - 1)]
      const parent = local.find((w) => w.id === pid)
      const pos = placeChild(parent, local)
      const { data, error } = await supabase.from('wishes')
        .insert({ household_id: hid, parent_id: pid, title, ...pos })
        .select().single()
      if (error) { alert(error.message); break }
      local = [...local, data]
      stack.length = Math.min(depth, stack.length - 1) + 1
      stack.push(data.id)
      count++
    }
    setWishes(local)
    if (byId[parentId]?.collapsed) patch(parentId, { collapsed: false })
    setTimeout(() => fitView({ padding: 0.3, duration: 300 }), 100)
    return count
  }

  const removeWish = async (id) => {
    const ids = [id, ...descendants(id)]
    const msg = ids.length > 1 ? `「${byId[id].title}」と、その下の ${ids.length - 1} 個もまとめて削除します。よろしいですか？` : `「${byId[id].title}」を削除しますか？`
    if (!confirm(msg)) return
    const { data: imgs } = await supabase.from('attachments').select('storage_path')
      .eq('target_type', 'wish').eq('kind', 'image').in('target_id', ids)
    const paths = (imgs || []).map((r) => r.storage_path).filter(Boolean)
    if (paths.length) await supabase.storage.from('attachments').remove(paths)
    const { error } = await supabase.from('wishes').delete().eq('id', id)
    if (error) return alert(error.message)
    setSelectedId(null); setEditId(null)
    if (ids.includes(focusId)) setFocusId(null)
    load()
  }

  const sel = selectedId && byId[selectedId]

  // キーボードの Delete / Backspace（Macのdelete）で選択中のノードを削除
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const t = e.target
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (!selectedId || !byId[selectedId] || editId || moveFrom) return
      e.preventDefault()
      if (!byId[selectedId].parent_id) return alert('中心ノードは削除できません')
      removeWish(selectedId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="absolute inset-0">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={(_e, n) => onNodeTap(n.id)}
        onPaneClick={() => setSelectedId(null)}
        nodesConnectable={false}
        deleteKeyCode={null}
        elementsSelectable={false}
        zoomOnDoubleClick={false}
        nodeDragThreshold={6}
        minZoom={0.2}
        maxZoom={2.5}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="#d6d0c4" gap={24} />
      </ReactFlow>

      {/* 上部：フォーカス表示・全体表示 */}
      <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-between px-3">
        {focusId && byId[focusId] ? (
          <button className="pointer-events-auto rounded-full bg-stone-800 px-3 py-2 text-xs text-white" onClick={() => setFocusId(null)}>
            「{byId[focusId].title}」を表示中 ✕
          </button>
        ) : <span />}
        <button className="pointer-events-auto rounded-full bg-white px-3 py-2 text-xs shadow" onClick={() => fitView({ padding: 0.3, duration: 300 })}>
          全体表示
        </button>
      </div>

      {/* 下部：選択中ノードのアクションバー */}
      {moveFrom && byId[moveFrom] && (
        <div className="absolute inset-x-2 bottom-2 z-10 flex items-center gap-2 rounded-2xl bg-stone-800 p-3 text-sm text-white shadow-lg">
          <span className="min-w-0 flex-1">「{byId[moveFrom].title}」の新しい親になるノードをタップしてください</span>
          <button className="shrink-0 rounded-lg bg-white/15 px-3 py-2 text-xs" onClick={() => { setSelectedId(moveFrom); setMoveFrom(null) }}>やめる</button>
        </div>
      )}
      {sel && !moveFrom && (
        <div className="absolute inset-x-2 bottom-2 rounded-2xl bg-white p-2 shadow-lg">
          <p className="truncate px-2 pb-1 text-xs text-stone-500">{sel.title || '（無題）'}</p>
          {(sel.note || attachCounts[sel.id] > 0) && (
            <NodePreview wish={sel} count={attachCounts[sel.id] || 0} onEdit={() => setEditId(sel.id)} onChanged={() => setAttachCounts((c) => ({ ...c, [sel.id]: Math.max(0, (c[sel.id] || 1) - 1) }))} />
          )}
          <div className="grid grid-cols-4 gap-0.5 text-[11px]">
            <ActionBtn icon="＋" label="子を追加" onClick={() => setAddParentId(sel.id)} />
            <ActionBtn icon="⤒" label="親を追加" disabled={!sel.parent_id} onClick={() => setInsertFor(sel.id)} />
            <ActionBtn icon="↪" label="親を付替" disabled={!sel.parent_id} onClick={() => { setMoveFrom(sel.id); setSelectedId(null) }} />
            <ActionBtn icon="⇅" label="親と入替" disabled={!sel.parent_id || !byId[sel.parent_id]?.parent_id}
              onClick={() => { if (confirm(`「${sel.title}」と親の「${byId[sel.parent_id].title}」を入れ替えますか？`)) swapWithParent(sel.id) }} />
            <ActionBtn icon="✎" label="編集" onClick={() => setEditId(sel.id)} />
            <ActionBtn
              icon={sel.collapsed ? '▸' : '▾'}
              label={sel.collapsed ? '開く' : 'たたむ'}
              disabled={!childrenOf[sel.id]?.length}
              onClick={() => patch(sel.id, { collapsed: !sel.collapsed })}
            />
            <ActionBtn
              icon={sel.in_priority ? '☑' : '☐'}
              label="優先"
              active={sel.in_priority}
              disabled={!sel.parent_id}
              onClick={() => patch(sel.id, { in_priority: !sel.in_priority })}
            />
            <ActionBtn icon="🗑" label="削除" disabled={!sel.parent_id} onClick={() => removeWish(sel.id)} />
          </div>
        </div>
      )}

      {insertFor && byId[insertFor] && (
        <InsertParentSheet node={byId[insertFor]} parent={byId[byId[insertFor].parent_id]}
          onAdd={(t) => { insertParent(insertFor, t); setInsertFor(null) }} onClose={() => setInsertFor(null)} />
      )}
      {addParentId && (
        <AddSheet parent={byId[addParentId]} onAdd={(t) => addChild(addParentId, t)} onBulk={(txt) => addBulk(addParentId, txt)} onClose={() => setAddParentId(null)} />
      )}
      {editId && byId[editId] && (
        <EditSheet
          wish={byId[editId]}
          ctx={ctx}
          onSave={(v) => patch(editId, v)}
          onAttachChange={load}
          onDelete={() => removeWish(editId)}
          onClose={() => setEditId(null)}
        />
      )}
    </div>
  )
}

// 選択中ノードのメモ・画像・リンクをちらっと見せる
function NodePreview({ wish, count, onEdit, onChanged }) {
  const [items, setItems] = useState([])
  const [urls, setUrls] = useState({})
  const [big, setBig] = useState(null) // 開いている写真の番号

  useEffect(() => {
    let alive = true
    if (!count) { setItems([]); setUrls({}); return }
    ;(async () => {
      const { data } = await supabase.from('attachments').select('*').eq('target_type', 'wish').eq('target_id', wish.id).order('created_at')
      if (!alive || !data) return
      setItems(data)
      const paths = data.filter((a) => a.kind === 'image').map((a) => a.storage_path)
      if (paths.length) {
        const { data: signed } = await supabase.storage.from('attachments').createSignedUrls(paths, 3600)
        if (alive) setUrls(Object.fromEntries((signed || []).map((x) => [x.path, x.signedUrl])))
      }
    })()
    return () => { alive = false }
  }, [wish.id, count])
  useEffect(() => { setItems([]); setUrls({}); setBig(null) }, [wish.id])

  const images = items.filter((a) => a.kind === 'image')
  const links = items.filter((a) => a.kind === 'link')
  const removeImage = async (a) => {
    if (!confirm('この写真を削除しますか？')) return
    const { error } = await supabase.from('attachments').delete().eq('id', a.id)
    if (error) return alert(error.message)
    if (a.storage_path) await supabase.storage.from('attachments').remove([a.storage_path])
    setItems((xs) => xs.filter((x) => x.id !== a.id))
    onChanged?.()
  }
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } }

  return (
    <div className="mb-1 space-y-1.5 border-b border-stone-100 px-2 pb-2">
      {wish.note && (
        <button className="block w-full text-left text-xs leading-relaxed text-stone-700" onClick={onEdit}>
          <span className="line-clamp-2 whitespace-pre-wrap">📝 {wish.note}</span>
        </button>
      )}
      {images.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto">
          {images.map((a) => (
            <button key={a.id} className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-stone-100" onClick={() => setBig(images.indexOf(a))}>
              {urls[a.storage_path] && <img src={urls[a.storage_path]} alt={a.caption} className="h-full w-full object-cover" />}
            </button>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto">
          {links.map((a) => (
            <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="max-w-40 shrink-0 truncate rounded-full bg-stone-100 px-2.5 py-1 text-[11px] text-blue-700">
              {linkKind(a.url).icon} {a.caption || (linkKind(a.url).kind === 'link' ? host(a.url) : linkKind(a.url).label)}
            </a>
          ))}
        </div>
      )}
      {big !== null && (
        <PhotoViewer images={images} urls={urls} startIndex={big} onClose={() => setBig(null)} onDelete={removeImage} />
      )}
    </div>
  )
}

function InsertParentSheet({ node, parent, onAdd, onClose }) {
  const [title, setTitle] = useState('')
  const submit = () => { const t = title.trim(); if (t) onAdd(t) }
  return (
    <BottomSheet open title="親を追加" onClose={onClose}>
      <p className="mb-3 text-xs text-stone-500">「{parent?.title}」と「{node.title}」の間に、新しいノードを入れます。</p>
      <div className="flex gap-2">
        <input autoFocus className="min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-3" placeholder="まとめる言葉（例：水まわり）"
          value={title} enterKeyHint="done" onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit() }} />
        <button className="min-h-12 rounded-lg bg-moss px-4 font-bold text-white" onClick={submit}>追加</button>
      </div>
    </BottomSheet>
  )
}

function ActionBtn({ icon, label, onClick, disabled, active }) {
  return (
    <button disabled={disabled} onClick={onClick} className={`flex min-h-12 flex-col items-center justify-center rounded-lg active:bg-stone-100 disabled:opacity-30 ${active ? 'bg-amber-50 font-bold text-amber-700' : ''}`}>
      <span className="text-base leading-none">{icon}</span>{label}
    </button>
  )
}

// 続けてどんどん追加できるシート（ブレスト向け）
function AddSheet({ parent, onAdd, onBulk, onClose }) {
  const [mode, setMode] = useState('one') // one | bulk
  const [title, setTitle] = useState('')
  const [bulk, setBulk] = useState('')
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState([])
  const submit = async () => {
    const t = title.trim()
    if (!t) return
    setTitle('')
    setAdded((a) => [...a, t])
    await onAdd(t)
  }
  const submitBulk = async () => {
    const n = parseOutline(bulk).length
    if (!n) return
    if (!confirm(`${n} 個のノードを「${parent.title}」の下に追加します`)) return
    setBusy(true)
    const done = await onBulk(bulk)
    setBusy(false)
    alert(`${done} 個追加しました`)
    onClose()
  }
  return (
    <BottomSheet open title={`「${parent.title}」に追加`} onClose={onClose}>
      <div className="mb-3 grid grid-cols-2 rounded-lg bg-stone-200 p-1 text-sm">
        {[['one', '1つずつ'], ['bulk', 'まとめて貼り付け']].map(([m, l]) => (
          <button key={m} className={`min-h-10 rounded-md ${mode === m ? 'bg-white font-bold shadow' : ''}`} onClick={() => setMode(m)}>{l}</button>
        ))}
      </div>
      {mode === 'one' ? (
        <>
          <div className="flex gap-2">
            <input
              autoFocus
              className="min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-3"
              placeholder="やりたいこと・アイデア"
              value={title}
              enterKeyHint="send"
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit() }}
            />
            <button className="min-h-12 rounded-lg bg-moss px-4 font-bold text-white" onClick={submit}>追加</button>
          </div>
          {added.length > 0 && <p className="mt-3 text-xs text-stone-500">追加済み：{added.join('、')}</p>}
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-xs leading-relaxed text-stone-500">1行に1つ。字下げ（スペース）で親子になります。</p>
          <textarea
            className="min-h-56 w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-sm"
            placeholder={'薪ストーブ\n  リビングの中心に\n  薪置き場\n畑のある暮らし\n  家庭菜園'}
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
          />
          <button disabled={busy} className="min-h-12 w-full rounded-lg bg-moss font-bold text-white disabled:opacity-40" onClick={submitBulk}>
            {busy ? '追加中…' : `まとめて追加（${parseOutline(bulk).length}個）`}
          </button>
        </div>
      )}
    </BottomSheet>
  )
}

function EditSheet({ wish, ctx, onSave, onAttachChange, onDelete, onClose }) {
  const [title, setTitle] = useState(wish.title)
  const [note, setNote] = useState(wish.note)
  const [color, setColor] = useState(wish.color)
  const [inPriority, setInPriority] = useState(wish.in_priority)
  const author = ctx.members.find((m) => m.user_id === wish.created_by)

  const close = () => {
    const v = {}
    if (title !== wish.title) v.title = title
    if (note !== wish.note) v.note = note
    if (color !== wish.color) v.color = color
    if (inPriority !== wish.in_priority) v.in_priority = inPriority
    if (Object.keys(v).length) onSave(v)
    onClose()
  }

  return (
    <BottomSheet open title="編集" onClose={close}>
      <div className="space-y-4 text-sm">
        <input className="w-full rounded-lg border border-stone-300 px-3 py-3 text-base" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="タイトル" />
        <textarea className="min-h-24 w-full rounded-lg border border-stone-300 px-3 py-2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="メモ（なぜやりたい？ どんなイメージ？）" />
        <div className="flex flex-wrap gap-2">
          {NODE_COLORS.map((c) => (
            <button key={c} className={`h-9 w-9 rounded-full border ${color === c ? 'ring-3 ring-moss' : 'border-stone-300'}`} style={{ background: c }} onClick={() => setColor(c)} />
          ))}
        </div>
        {wish.parent_id && (
          <label className="flex min-h-11 items-center justify-between rounded-lg bg-stone-100 px-3">
            <span>⭐ 優先順位に載せる</span>
            <input type="checkbox" className="h-5 w-5 accent-moss" checked={inPriority} onChange={(e) => setInPriority(e.target.checked)} />
          </label>
        )}
        <section>
          <p className="mb-2 font-bold">リンク・画像</p>
          <Attachments householdId={ctx.household.id} targetType="wish" targetId={wish.id} onChange={onAttachChange} />
        </section>
        <div className="flex items-center justify-between pt-2 text-xs text-stone-400">
          <span>{author ? `${author.display_name} が追加` : ''}</span>
          {wish.parent_id && <button className="min-h-11 px-2 text-rose-600" onClick={onDelete}>このノードを削除</button>}
        </div>
      </div>
    </BottomSheet>
  )
}
