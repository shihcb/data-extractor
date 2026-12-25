import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ToastContext } from '../toastContext';
import { MOTION_MS } from '../motion';
import SlideSwap from './SlideSwap';

// A small message at the bottom of the screen, as instagram-follower-checker
// does it: one toast that comes in from 14px down at 95% scale, stays 5
// seconds, and leaves the same way. A new message while it's up just
// changes the words (and restarts the 5 seconds): the word swap, the pill
// easing to its new width (swapped at once, it jumped wider and the words
// snapped). Shown afresh once it's fully gone, the words just change.
const SHOW_MS = 5000;

export function ToastProvider({ children }) {
  const [toast, setToast] = useState({ text: '', warn: false });
  const [visible, setVisible] = useState(false);
  // What screen readers are told: put in a beat after it's emptied, so the
  // same words again are said again (changed inside the hidden toast, the
  // words weren't read out at all)
  const [said, setSaid] = useState('');
  const hideTimer = useRef(null);
  const showFrame = useRef(null);
  const goneAt = useRef(-Infinity); // when it started to leave (Infinity: up)
  const [round, setRound] = useState(0); // a fresh one: its words not swapped

  const show = useCallback((text, { warn = false } = {}) => {
    clearTimeout(hideTimer.current);
    cancelAnimationFrame(showFrame.current);
    if (performance.now() - goneAt.current > MOTION_MS) setRound(r => r + 1);
    goneAt.current = Infinity;
    setToast({ text, warn });
    setSaid('');
    // Its hidden state is drawn first, then it's shown: showing it in the
    // same frame lets Safari skip straight to the end
    showFrame.current = requestAnimationFrame(() => {
      showFrame.current = requestAnimationFrame(() => { setVisible(true); setSaid(text); });
    });
    hideTimer.current = setTimeout(() => { goneAt.current = performance.now(); setVisible(false); }, SHOW_MS);
  }, []);

  // Said without a toast (a button gone green: "copied", "saved")
  useEffect(() => {
    let frame = null;
    const onSay = (e) => {
      cancelAnimationFrame(frame);
      setSaid('');
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setSaid(e.detail)); });
    };
    window.addEventListener('toolbox:say', onSay);
    return () => { window.removeEventListener('toolbox:say', onSay); cancelAnimationFrame(frame); };
  }, []);

  useEffect(() => () => {
    clearTimeout(hideTimer.current);
    cancelAnimationFrame(showFrame.current);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className={`feature-toast ${toast.warn ? 'warn' : ''} ${visible ? 'show' : ''}`} aria-hidden="true">
        <span className="feature-toast-text"><SlideSwap key={round} text={toast.text} /></span>
      </div>
      <div className="sr-only" role="status" aria-live="polite">{said}</div>
    </ToastContext.Provider>
  );
}
