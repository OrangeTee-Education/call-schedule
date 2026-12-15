import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

const GAP = 8
// Below this width a pop-up can't fit beside every column, so it becomes a sheet at the bottom. Matches styles.css.
const SHEET = '(max-width: 840px)'
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]'

// A pop-up beside `anchor` (the day's box on the calendar): to its right if there's room, otherwise to its left,
// and always inside the window. Closes with Esc or a click outside; clicking another day moves it there instead.
export default function DayPopup({ anchor, label, onClose, children }) {
  const ref = useRef(null)

  const place = useCallback(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia(SHEET).matches) {
      el.style.left = el.style.top = ''
      return
    }
    document.body.style.paddingBottom = ''
    const day = anchor.getBoundingClientRect()
    const w = el.offsetWidth
    const vw = document.documentElement.clientWidth
    let left = day.right + GAP
    if (left + w + GAP > vw) left = Math.max(GAP, day.left - GAP - w)
    const top = Math.max(GAP, Math.min(day.top, window.innerHeight - el.offsetHeight - GAP))
    el.style.left = `${left + window.scrollX}px`
    el.style.top = `${top + window.scrollY}px`
  }, [anchor])

  // As a sheet, it would cover days low on the screen, so scroll the page until the day shows above it.
  const reveal = useCallback(() => {
    const el = ref.current
    if (!el || !window.matchMedia(SHEET).matches) return
    document.body.style.paddingBottom = `${el.offsetHeight}px` // room to scroll up the last week of the month
    const day = anchor.getBoundingClientRect()
    const hidden = day.bottom + GAP - (window.innerHeight - el.offsetHeight)
    const by = day.top < GAP ? day.top - GAP : Math.min(Math.max(hidden, 0), day.top - GAP)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (by) window.scrollBy({ top: by, behavior: calm ? 'auto' : 'smooth' })
  }, [anchor])

  // Place it before it's painted, and again when its contents or the window change size.
  useLayoutEffect(() => {
    place()
    const sizes = new ResizeObserver(() => { place(); reveal() }) // also runs once as soon as it starts watching
    sizes.observe(ref.current)
    window.addEventListener('resize', place)
    return () => {
      sizes.disconnect()
      window.removeEventListener('resize', place)
      document.body.style.paddingBottom = ''
    }
  }, [place, reveal])

  useEffect(() => { ref.current.focus({ preventScroll: true }) }, [anchor])

  useEffect(() => {
    let pressedInside = false
    const inside = (e) => e.composedPath().includes(ref.current)
    const onDown = (e) => { pressedInside = inside(e) }
    const onClick = (e) => {
      // A drag that starts in the pop-up (selecting the note's text) isn't a click outside. Days handle their own clicks.
      if (inside(e) || pressedInside || e.target.closest?.('.day')) return
      onClose()
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        onClose()
        anchor.focus()
      } else if (e.key === 'Tab') {
        // Keep Tab inside the pop-up while it's open.
        const items = [...ref.current.querySelectorAll(FOCUSABLE)]
        const at = items.indexOf(document.activeElement)
        const wrapTo = e.shiftKey ? (at <= 0 ? items.length - 1 : -1) : (at === -1 || at === items.length - 1 ? 0 : -1)
        if (items.length && wrapTo !== -1) { e.preventDefault(); items[wrapTo].focus() }
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [anchor, onClose])

  return createPortal(
    <>
      <div className="sheet-backdrop" />
      <div className="day-popup" ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </>,
    document.body,
  )
}
