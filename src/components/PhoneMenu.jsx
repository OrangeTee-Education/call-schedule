import { useEffect, useRef, useState } from 'react'

// The menu on a phone (#11): one button at the top, with how many things there are to look at (#84), that opens every page, who's signed
// in and Sign out (the children). It closes after a choice, with a tap outside, or with Esc.
export default function PhoneMenu({ count, children }) {
  const [open, setOpen] = useState(false)
  const button = useRef(null)
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }) }

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation() // Esc closes just the menu, not the vacation being asked for under it
      close()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])

  return (
    <>
      <button ref={button} className="btn menu-btn" aria-expanded={open} aria-controls="phone-menu" onClick={() => setOpen(!open)}>
        Menu{count > 0 && <span className="badge">{count}<span className="sr"> to look at</span></span>}
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={close} />
          <div id="phone-menu" className="phone-menu" onClick={(e) => { if (e.target.closest('button')) close() }}>{children}</div>
        </>
      )}
    </>
  )
}
