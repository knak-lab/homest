import { useEffect, useRef, useState } from 'react'

// 写真の全画面ビューア：左右スワイプ（または ‹ › ボタン・矢印キー）で前後の写真へ。onDelete があれば削除もできる
export default function PhotoViewer({ images, urls, startIndex = 0, onClose, onDelete }) {
  const [index, setIndex] = useState(startIndex)
  const [dragX, setDragX] = useState(0)
  const [busy, setBusy] = useState(false)
  const touch = useRef(null)
  const n = images.length
  const cur = images[Math.min(index, n - 1)]

  useEffect(() => { if (index > n - 1) setIndex(Math.max(0, n - 1)) }, [n, index])
  useEffect(() => { if (!n) onClose() }, [n, onClose])

  const go = (d) => setIndex((i) => Math.min(n - 1, Math.max(0, i + d)))

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onTouchStart = (e) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY, dir: null } }
  const onTouchMove = (e) => {
    const s = touch.current; if (!s || e.touches.length > 1) return
    const t = e.touches[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y
    if (!s.dir && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) s.dir = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (s.dir === 'x') {
      // 端ではゴムのように少しだけ動く
      const edge = (index === 0 && dx > 0) || (index === n - 1 && dx < 0)
      setDragX(edge ? dx / 4 : dx)
    }
  }
  const onTouchEnd = () => {
    const s = touch.current; touch.current = null
    if (s?.dir === 'x') {
      if (dragX < -60) go(1)
      else if (dragX > 60) go(-1)
    }
    setDragX(0)
  }

  const del = async () => {
    if (!cur || busy) return
    setBusy(true)
    try { await onDelete(cur) } finally { setBusy(false) }
  }

  if (!cur) return null
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/95 text-white select-none">
      <div className="flex items-center justify-between gap-3 p-3 text-sm">
        <span className="min-w-0 flex-1 truncate">{cur.caption}</span>
        {n > 1 && <span className="shrink-0 text-xs text-white/70">{index + 1} / {n}</span>}
        {onDelete && <button disabled={busy} className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 disabled:opacity-40" onClick={del}>🗑 削除</button>}
        <button className="shrink-0 rounded-full bg-white/10 px-3 py-1.5" onClick={onClose}>✕ 閉じる</button>
      </div>

      <div
        className="relative flex-1 overflow-hidden"
        style={{ touchAction: 'pan-y pinch-zoom' }}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}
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
                <img src={urls[a.storage_path]} alt={a.caption || ''} draggable={false} className="max-h-full max-w-full object-contain" />
              )}
            </div>
          ))}
        </div>
        {index > 0 && (
          <button aria-label="前の写真" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-2xl" onClick={() => go(-1)}>‹</button>
        )}
        {index < n - 1 && (
          <button aria-label="次の写真" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 px-3 py-2 text-2xl" onClick={() => go(1)}>›</button>
        )}
      </div>

      {n > 1 && (
        <div className="flex justify-center gap-1.5 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
          {images.map((a, i) => (
            <button key={a.id} aria-label={`${i + 1}枚目`} onClick={() => setIndex(i)} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/40'}`} />
          ))}
        </div>
      )}
    </div>
  )
}
