import { useSyncExternalStore } from 'react'

// The phone layout (#11) applies at this width and under. styles.css has the same words, and tests/app.test.js checks
// that they match. "screen" keeps it off paper: a portrait letter page is only about 816 px wide (#12).
export const PHONE = 'screen and (max-width: 840px)'

export const isPhone = () => window.matchMedia(PHONE).matches

// The same, for a component that shows something else on a phone. It follows a turned phone or a resized window.
const watch = (changed) => {
  const query = window.matchMedia(PHONE)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}
export const usePhone = () => useSyncExternalStore(watch, isPhone)
