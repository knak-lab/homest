import { useEffect, useRef, useState } from 'react'

// 写真の全画面ビューア
// ・左右スワイプ（または ‹ › ボタン・矢印キー）で前後の写真へ
// ・2本指でピンチイン／アウト、ダブルタップで拡大／元に戻す、拡大中は1本指で移動
// ・onDelete があれば削除もできる
const MAX_ZOOM = 5
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
export default function PhotoViewer({ images, urls, startIndex = 0, onClose, onDelete }) {
  const [index, setIndex] = useState(startIndex)
  const [dragX, setDragX] = useState(0)
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const [gesturing, setGesturing] = useState(false)
  const touch = useRef(null)
  const lastTap = useRef({ t: 0, x: 0, y: 0 })
  const areaRef = useRef(null)
  const lastTouchAt = useRef(0) // タッチ後にブラウザが出すダブルクリックは無視する
  const zoomed = zoom.s > 1.01
  const n = images.length
  const cur = images[Math.min(index, n - 1)]

  useEffect(() => { if (index > n - 1) setIndex(Math.max(0, n - 1)) }, [n, index])
  useEffect(() => { if (!n) onClose() }, [n, onClose])

  const go = (d) => setIndex((i) => Math.min(n - 1, Math.max(0, i + d)))
  // 写真が変わったら拡大を戻す
  useEffect(() => { setZoom({ s: 1, x: 0, y: 0 }) }, [index])

  // 画面の中心を原点にした座標
  const rel = (cx, cy) => {
    const r = areaRef.current.getBoundingClientRect()
    return { x: cx - r.left - r.width / 2, y: cy - r.top - r.height / 2, w: r.width, h: r.height }
  }
  // 拡大中に写真が画面の外へ行き過ぎないようにする
  const bound = (z) => {
    const r = areaRef.current?.getBoundingClientRect(); if (!r) return z
    if (z.s <= 1.01) return { s: 1, x: 0, y: 0 }
    const mx = ((z.s - 1) * r.width) / 2; const my = ((z.s - 1) * r.height) / 2
    return { s: z.s, x: clamp(z.x, -mx, mx), y: clamp(z.y, -my, my) }
  }
  // 指定した点を中心に倍率を変える
  const zoomAt = (p, s, base = zoom) => {
    const c = { x: (p.x - base.x) / base.s, y: (p.y - base.y) / base.s }
    return bound({ s, x: p.x - s * c.x, y: p.y - s * c.y })
  }
  const toggleZoom = (cx, cy) => {
    const p = rel(cx, cy)
    setZoom(zoomed ? { s: 1, x: 0, y: 0 } : zoomAt(p, 2.5))
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  const onTouchStart = (e) => {
    lastTouchAt.current = Date.now()
    const ts = e.touches
    if (ts.length >= 2) {
      const m = rel((ts[0].clientX + ts[1].clientX) / 2, (ts[0].clientY + ts[1].clientY) / 2)
      touch.current = { mode: 'pinch', d0: dist(ts[0], ts[1]), z0: zoom, c: { x: (m.x - zoom.x) / zoom.s, y: (m.y - zoom.y) / zoom.s } }
      setDragX(0); setGesturing(true)
    } else {
      const t = ts[0]
      touch.current = { mode: zoomed ? 'pan' : 'swipe', x: t.clientX, y: t.clientY, z0: zoom, dir: null, moved: false, t: Date.now() }
      setGesturing(true)
    }
  }
  const onTouchMove = (e) => {
    const s = touch.current; if (!s) return
    const ts = e.touches
    if (s.mode === 'pinch' && ts.length >= 2) {
      const m = rel((ts[0].clientX + ts[1].clientX) / 2, (ts[0].clientY + ts[1].clientY) / 2)
      const sc = clamp(s.z0.s * (dist(ts[0], ts[1]) / s.d0), 0.8, MAX_ZOOM)
      setZoom({ s: sc, x: m.x - sc * s.c.x, y: m.y - sc * s.c.y })
      return
    }
    if (ts.length !== 1 || s.mode === 'pinch') return
    const t = ts[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) s.moved = true
    if (s.mode === 'pan') { setZoom(bound({ s: s.z0.s, x: s.z0.x + dx, y: s.z0.y + dy })); return }
    if (!s.dir && s.moved) s.dir = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (s.dir === 'x') {
      // 端ではゴムのように少しだけ動く
      const edge = (index === 0 && dx > 0) || (index === n - 1 && dx < 0)
      setDragX(edge ? dx / 4 : dx)
    }
  }
  const onTouchEnd = (e) => {
    const s = touch.current
    if (e.touches?.length) {
      // ピンチの途中で1本指になったら、その指で移動を続ける
      const t = e.touches[0]
      touch.current = { mode: 'pan', x: t.clientX, y: t.clientY, z0: zoom, moved: true }
      return
    }
    touch.current = null; setGesturing(false)
    if (!s) return
    if (s.mode === 'pinch' || s.mode === 'pan') { setZoom((z) => bound(z)); return }
    if (s.dir === 'x') {
      if (dragX < -60) go(1)
      else if (dragX > 60) go(-1)
    }
    setDragX(0)
    // ダブルタップで拡大／元に戻す
    if (!s.moved && Date.now() - s.t < 300) {
      const now = Date.now(); const lt = lastTap.current
      if (now - lt.t < 300 && Math.hypot(s.x - lt.x, s.y - lt.y) < 40) { toggleZoom(s.x, s.y); lastTap.current = { t: 0, x: 0, y: 0 } }
      else lastTap.current = { t: now, x: s.x, y: s.y }
    }
  }
  // パソコン：ホイールで拡大縮小、ダブルクリックで切り替え、拡大中はドラッグで移動
  const onWheel = (e) => {
    const p = rel(e.clientX, e.clientY)
    setZoom(zoomAt(p, clamp(zoom.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 1, MAX_ZOOM)))
  }
  const onMouseDown = (e) => {
    if (!zoomed || e.button !== 0) return
    const z0 = zoom; const sx = e.clientX; const sy = e.clientY
    const move = (ev) => setZoom(bound({ s: z0.s, x: z0.x + ev.clientX - sx, y: z0.y + ev.clientY - sy }))
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setGesturing(false) }
    setGesturing(true)
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  const del = async () => {
    if (!cur || busy) return
    setBusy(true)
    try { await onDelete(cur) } finally { setBusy(false) }
  }

  if (!cur) return null
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white select-none" style={{ paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}>
      <div className="flex items-center justify-between gap-3 p-3 text-sm landscape:py-1.5" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
        <span className="min-w-0 flex-1 truncate">{cur.caption}</span>
        {n > 1 && <span className="shrink-0 text-xs text-white/70">{index + 1} / {n}</span>}
        {onDelete && <button disabled={busy} className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 disabled:opacity-40" onClick={del}>🗑 削除</button>}
        <button className="shrink-0 rounded-full bg-white/10 px-3 py-1.5" onClick={onClose}>✕ 閉じる</button>
      </div>

      <div
        ref={areaRef}
        className={`relative min-h-0 flex-1 overflow-hidden ${zoomed ? 'cursor-grab' : ''}`}
        style={{ touchAction: 'none' }}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}
        onWheel={onWheel} onMouseDown={onMouseDown}
        onDoubleClick={(e) => { if (Date.now() - lastTouchAt.current > 800) toggleZoom(e.clientX, e.clientY) }}
      >
        <div
          className="flex h-full"
          style={{
            width: `${n * 100}%`,
            transform: `translateX(calc(${(-index * 100) / n}% + ${dragX}px))`,
            transition: dragX ? 'none' : 'transform 250ms ease-out',
          }}
        >
          {images.map((a, i) => (
            <div key={a.id} className="flex h-full items-center justify-center px-1" style={{ width: `${100 / n}%` }}>
              {Math.abs(i - index) <= 1 && urls[a.storage_path] && (
                <img
                  src={urls[a.storage_path]} alt={a.caption || ''} draggable={false}
                  className="max-h-full max-w-full object-contain"
                  style={i === index ? {
                    transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`,
                    transition: gesturing ? 'none' : 'transform 200ms ease-out',
                  } : undefined}
                />
              )}
            </div>
          ))}
        </div>
        {index > 0 && !zoomed && (
          <button aria-label="前の写真" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-2xl" onClick={() => go(-1)}>‹</button>
        )}
        {index < n - 1 && !zoomed && (
          <button aria-label="次の写真" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-2xl" onClick={() => go(1)}>›</button>
        )}
      </div>

      {n > 1 && (
        <div className={`flex justify-center gap-1.5 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 landscape:pb-2 landscape:pt-1 ${zoomed ? 'invisible' : ''}`}>
          {images.map((a, i) => (
            <button key={a.id} aria-label={`${i + 1}枚目`} onClick={() => setIndex(i)} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/40'}`} />
          ))}
        </div>
      )}
    </div>
  )
}
