import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { isPhone } from '../phone.js'

const GAP = 8
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]'

// The nearest place to `at` where the whole pop-up is inside the window.
const inWindow = (el, at) => ({
  left: Math.max(GAP, Math.min(at.left, document.documentElement.clientWidth - el.offsetWidth - GAP)),
  top: Math.max(GAP, Math.min(at.top, window.innerHeight - el.offsetHeight - GAP)),
})

// A pop-up beside `anchor` (the day's box on the calendar): to its right if there's room, otherwise to its left,
// and always inside the window. On a phone's width it can't fit beside every column, so it's a sheet at the bottom.
// Closes with Esc or a click outside; clicking another day moves it there instead.
// Every pop-up can be dragged by its heading, to see what it covers (#74 while building, #75 everywhere). `spot` is a ref
// that keeps where it was dragged to ({ anchor, left, top }, in the window). That only counts for the day it was
// dragged on: every other day opens beside itself, and so does this one once the caller has cleared it.
// While a month is being built, `avoid` is a ref to the counts, so it opens on the left of a day where the right would
// cover them (#74).
export default function DayPopup({ anchor, label, onClose, avoid, spot, children }) {
  const ref = useRef(null)

  const place = useCallback(() => {
    const el = ref.current
    if (!el?.offsetWidth) return // hidden while the month prints (#12): leave it where it is
    if (isPhone()) {
      el.style.left = el.style.top = el.style.position = ''
      return
    }
    document.body.style.paddingBottom = ''
    if (spot.current?.anchor === anchor) {
      const at = inWindow(el, spot.current)
      el.style.position = 'fixed' // it stays put when the page scrolls
      el.style.left = `${at.left}px`
      el.style.top = `${at.top}px`
      return
    }
    el.style.position = ''
    const day = anchor.getBoundingClientRect()
    const w = el.offsetWidth
    const vw = document.documentElement.clientWidth
    const h = el.offsetHeight
    let left = day.right + GAP
    let top = Math.max(GAP, Math.min(day.top, window.innerHeight - h - GAP))
    const counts = avoid?.current?.getBoundingClientRect()
    const covers = (x, y) => counts && x < counts.right && x + w > counts.left && y < counts.bottom && y + h > counts.top
    const onLeft = day.left - GAP - w
    if (left + w + GAP > vw || (covers(left, top) && onLeft >= GAP)) left = Math.max(GAP, onLeft)
    // On a narrower window the counts are below the calendar, so the way off them is up.
    if (covers(left, top) && counts.top - GAP - h >= GAP) top = counts.top - GAP - h
    el.style.left = `${left + window.scrollX}px`
    el.style.top = `${top + window.scrollY}px`
  }, [anchor, avoid, spot])

  // Drag it by its heading (#74). Only a real move counts, so a click on the heading does nothing.
  const grabbed = (e) => e.button === 0 && !isPhone() && !e.target.closest('button') && e.target.closest('.day-panel > .card-head')
  // Without this, Safari also selects the page's text along the way, and on the next drag it moves that text, not the pop-up (#75).
  const dontSelect = (e) => { if (grabbed(e)) e.preventDefault() }
  const startDrag = (e) => {
    const head = grabbed(e)
    if (!head) return
    const box = ref.current.getBoundingClientRect()
    let moving = false
    const onMove = (m) => {
      const x = m.clientX - e.clientX
      const y = m.clientY - e.clientY
      if (!moving && Math.hypot(x, y) < 4) return
      moving = true
      spot.current = { anchor, ...inWindow(ref.current, { left: box.left + x, top: box.top + y }) }
      place()
    }
    const stop = () => {
      head.removeEventListener('pointermove', onMove)
      head.removeEventListener('pointerup', stop)
      head.removeEventListener('pointercancel', stop)
    }
    head.setPointerCapture(e.pointerId) // keeps following a pointer that gets ahead of it, or leaves the window
    head.addEventListener('pointermove', onMove)
    head.addEventListener('pointerup', stop)
    head.addEventListener('pointercancel', stop)
  }

  // As a sheet, it would cover days low on the screen, so scroll the page until the day shows above it.
  const reveal = useCallback(() => {
    const el = ref.current
    if (!el || !isPhone()) return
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
    // Any pop-up, not just this one: a request button in the picker (#32) has already swapped the pop-up by the time its click gets here.
    const inside = (e) => e.composedPath().some((el) => el.classList?.contains('day-popup'))
    const onDown = (e) => { pressedInside = inside(e) }
    const onClick = (e) => {
      // A drag that starts in the pop-up (selecting the note's text) isn't a click outside. Days handle their own clicks.
      if (inside(e) || pressedInside || e.target.closest?.('.day')) return
      onClose()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('click', onClick)
    }
  }, [anchor, onClose])

  // Before it's painted, so a key pressed the moment it opens isn't lost (#88).
  useLayoutEffect(() => {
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
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [anchor, onClose])

  return createPortal(
    <>
      <div className="sheet-backdrop" />
      <div className="day-popup" ref={ref} onPointerDown={startDrag} onMouseDown={dontSelect} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </>,
    document.body,
  )
}
