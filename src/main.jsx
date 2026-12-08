import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { MOTION, prefersReducedMotion } from './motion.js'

// A box that only clips (overflow hidden: a tab area mid-push, a panel or
// box easing its height) is never scrolled: focus landing inside one (Tab
// into a tab sliding in, focus handed on mid-ease) made the browser scroll
// it to show the button, and the whole pane leapt 294px in a frame. Put
// back as the scroll is heard, before the frame is drawn. Each axis on its
// own (the tab bar scrolls sideways, but never up and down)
document.addEventListener('scroll', (e) => {
  const el = e.target
  if (!(el instanceof Element) || (!el.scrollTop && !el.scrollLeft)) return
  // (text fields scroll themselves to keep the caret in view: Chrome counts
  // an input as clipped, and held at the start a long value typed on out
  // of sight)
  if (el.matches('input, textarea, select, [contenteditable]')) return
  const cs = getComputedStyle(el)
  if (el.scrollLeft && (cs.overflowX === 'hidden' || cs.overflowX === 'clip')) el.scrollLeft = 0
  if (el.scrollTop && (cs.overflowY === 'hidden' || cs.overflowY === 'clip')) el.scrollTop = 0
}, true)

// The opening spinner (index.html, financial-dashboard's boot) goes once the
// app has drawn and its fonts are in: it fades out as the app fades in, on
// the shared curve. Never kept past 3s.
let booted = false
function bootDone() {
  if (booted) return
  booted = true
  const boot = document.getElementById('boot')
  const root = document.getElementById('root')
  const still = prefersReducedMotion()
  boot?.classList.add('done') // (the app's no longer held hidden: its fade shows it)
  if (!still && boot?.animate) {
    boot.animate([{ opacity: 1 }, { opacity: 0 }], { ...MOTION, fill: 'forwards' })
    root.animate([{ opacity: 0 }, { opacity: 1 }], { ...MOTION, fill: 'backwards' })
  }
  setTimeout(() => boot?.remove(), still ? 0 : MOTION.duration + 50)
}

function Booted({ children }) {
  useEffect(() => {
    const fonts = document.fonts?.ready ?? Promise.resolve()
    fonts.then(() => requestAnimationFrame(bootDone), bootDone)
    const cap = setTimeout(bootDone, 3000)
    return () => clearTimeout(cap)
  }, [])
  return children
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Booted>
      <App />
    </Booted>
  </StrictMode>,
)

// Offline support for the installed app (public/sw.js is generated at build
// time with the list of files to keep). Dev builds skip it so a stale cache
// never hides code changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
