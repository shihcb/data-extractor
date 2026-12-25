import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard } from 'lucide-react';
import CaseConverter from './components/CaseConverter';
import ImageConverter from './components/ImageConverter';
import PdfTools from './components/PdfTools';
import PdfEditor from './components/PdfEditor';
import QrTool from './components/QrTool';
import TabSwitcher from './components/TabSwitcher';
import TabPanes from './components/TabPanes';
import Modal from './components/Modal';
import { ToastProvider } from './components/Toast';
import { MOTION_MS, motionEase, prefersReducedMotion } from './motion';
import { heightStillToCome } from './heightMotion';
import { downloadBlob, shareFiles } from './utils';

const TABS = [
  { key: 'case',      label: 'case converter' },
  { key: 'image',     label: 'image converter' },
  { key: 'pdf',       label: 'PDF tools' },
  { key: 'pdfedit',   label: 'PDF editor' },
  { key: 'qr',        label: 'QR code' },
];

// A file dropped anywhere outside a drop box must not open in the browser
// in place of the app (and take all the work with it). Drop boxes handle
// their own drops first; here the rest are just stopped.
if (typeof window !== 'undefined') {
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
}

const readTab = () => {
  try {
    const saved = localStorage.getItem('active_tab');
    return TABS.some(t => t.key === saved) ? saved : 'case';
  } catch {
    return 'case';
  }
};

const isTyping = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export default function App() {
  const [activeTab, setActiveTab] = useState(readTab);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  // Files ready to save after the tap's moment passed (utils.saveFiles):
  // one more tap opens the share sheet
  const [ready, setReady] = useState(null); // { files, resolve }
  useEffect(() => {
    const onReady = (e) => setReady((prev) => {
      prev?.resolve('cancelled');
      return e.detail;
    });
    window.addEventListener('toolbox:save-ready', onReady);
    return () => window.removeEventListener('toolbox:save-ready', onReady);
  }, []);
  // (the files stay for the pop-up's closing motion)
  const [readyShown, setReadyShown] = useState(null);
  useEffect(() => { if (ready) setReadyShown(ready); }, [ready]);
  const closeReady = useCallback(() => setReady((prev) => {
    prev?.resolve('cancelled');
    return null;
  }), []);
  const shareReady = (e) => {
    if (e.detail) e.currentTarget.blur();
    const r = ready;
    if (!r) return;
    setReady(null);
    shareFiles(r.files).then(r.resolve, () => {
      // (the sheet refused them: each one downloaded instead)
      r.files.forEach((f, i) => setTimeout(() => downloadBlob(f, f.name), i * 250));
      r.resolve('downloaded');
    });
  };

  useEffect(() => {
    try {
      localStorage.setItem('active_tab', activeTab);
    } catch {
      // storage unavailable; the tab just won't be remembered
    }
  }, [activeTab]);

  // The case converter never scrolls the page (its box takes what the
  // screen has left, and its text scrolls inside it)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('no-scroll', activeTab === 'case');
    return () => root.classList.remove('no-scroll');
  }, [activeTab]);

  // Content shrinking (a file row deleted near the bottom of the page) must
  // not pull the page down. The page always has a floor at the bottom of the
  // view — but never taller than its content, so on its own it adds nothing.
  // It's in place before anything shrinks, so a shorter page keeps exactly the
  // room it needs to stay put; scrolling up gives that room back. Scrolling
  // can never raise it past the content (an earlier version followed every
  // scroll, and iPhone's growing view as its toolbar hides made it add blank
  // space without end).
  const shellRef = useRef(null);
  const tabGlide = useRef(null);
  useEffect(() => {
    const shell = shellRef.current;
    const content = shell.firstElementChild;
    let natural = 0;
    let floor = 0;
    const naturalHeight = () => {
      const cs = getComputedStyle(shell);
      return content.offsetHeight + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    };
    // Written only when it changes: this runs on every frame a box eases, and
    // rewriting the page's height each time made a phone lay it all out twice
    const apply = () => {
      const h = floor ? `${Math.floor(floor)}px` : '';
      if (shell.style.minHeight !== h) shell.style.minHeight = h;
    };
    const onScroll = () => {
      // Held room (floor above the content) can only shrink; otherwise the
      // floor follows the view, capped at the content
      floor = Math.min(window.scrollY + window.innerHeight, Math.max(natural, floor));
      apply();
      updateLock();
    };
    // When something is deleted and blank room opens up below the content,
    // the page slides up on the app's curve until that room is gone (instead
    // of holding it until you scroll it away). When everything fits on screen
    // again it slides all the way to the top and stops scrolling until
    // there's more than a screenful; it scrolls again as soon as it needs to.
    const root = document.documentElement;
    let glide = null;
    // (the breathing room below the content doesn't count: only the content)
    const fits = () => {
      const cs = getComputedStyle(shell);
      return content.offsetHeight + (parseFloat(cs.paddingTop) || 0) <= window.innerHeight + 1;
    };
    // Where the page belongs once the boxes easing now have landed: the
    // content's bottom at the view's bottom (the top, if it all fits). Aimed
    // at from the first frame, the page and the box move together on the
    // same curve; aimed at where the box is drawn, the page waited until
    // blank room showed, then rushed after the box.
    const target = () => {
      const still = heightStillToCome();
      const cs = getComputedStyle(shell);
      if (content.offsetHeight + still + (parseFloat(cs.paddingTop) || 0) <= window.innerHeight + 1) return 0;
      return Math.max(0, naturalHeight() + still - window.innerHeight);
    };
    const updateLock = () => {
      const lock = fits() && window.scrollY < 1 && !glide;
      if (root.classList.contains('page-fits') !== lock) root.classList.toggle('page-fits', lock);
    };
    let ownScroll = 0;
    const stopGlide = () => {
      ownScroll = performance.now();
      if (!glide) return;
      cancelAnimationFrame(glide);
      glide = null;
    };
    const glideUp = () => {
      if (glide || window.scrollY <= target() + 1) return;
      // The room to give back, which shrinks to nothing on the curve
      const extra = window.scrollY - target();
      let t0 = null; // (from the first frame it's drawn in)
      if (prefersReducedMotion()) {
        window.scrollTo(0, target());
        onScroll();
        return;
      }
      // Each frame heads for where things end up now (another change can
      // land mid-glide)
      const step = (now) => {
        if (t0 === null) t0 = now;
        const t = Math.min(1, (now - t0) / MOTION_MS);
        const to = target();
        window.scrollTo(0, Math.min(window.scrollY, to + extra * (1 - motionEase(t))));
        if (t < 1 && window.scrollY > to + 0.5) {
          glide = requestAnimationFrame(step);
        } else {
          glide = null;
          onScroll();
          // Still further to go (something else shrank meanwhile): carry on
          glideUp();
        }
      };
      glide = requestAnimationFrame(step);
    };
    const onResize = () => {
      natural = naturalHeight();
      if (floor > natural) {
        // Shorter content: hold what's in view, no more
        floor = Math.min(floor, window.scrollY + window.innerHeight);
      }
      apply();
      if (heightStillToCome() < -0.5 && !glide && target() < 1) {
        // Easing shut to where it all fits: one glide to the top on the
        // curve (followed frame by frame it reached the top while the box
        // was still easing and stopped dead, from 64px a frame to nothing)
        glideUp();
      } else if (heightStillToCome() < -0.5 && !glide && performance.now() - ownScroll > 500) {
        // A box easing shut: the page's bottom follows the content's bottom
        // frame by frame, so no blank room ever opens to be scrolled away
        // afterwards (that late scroll was the jump) — unless you're
        // scrolling it yourself
        const to = Math.max(0, natural - window.innerHeight);
        if (window.scrollY > to + 0.5) {
          window.scrollTo(0, to);
          floor = Math.min(floor, to + window.innerHeight);
          apply();
        }
      } else if (window.scrollY > target() + 1) {
        glideUp();
      }
      updateLock();
    };
    // A tab switch: one glide on the curve from the first frame, to where
    // the page belongs once the new tab's height has landed. Followed frame
    // by frame from the resizes instead, the page's scrolling was driven by
    // the box's every step (on iPhone it jittered and seemed to scroll up
    // before the tabs moved)
    tabGlide.current = () => {
      natural = naturalHeight();
      stopGlide();
      ownScroll = 0;
      glideUp();
    };
    natural = naturalHeight();
    onScroll();
    const ro = new ResizeObserver(onResize);
    ro.observe(content);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    // Your own scrolling takes over from a glide
    window.addEventListener('wheel', stopGlide, { passive: true });
    window.addEventListener('touchstart', stopGlide, { passive: true });
    updateLock();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(glide);
      window.removeEventListener('wheel', stopGlide);
      window.removeEventListener('touchstart', stopGlide);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      root.classList.remove('page-fits');
    };
  }, []);

  // (after the panes have started their push, so the height still to come is known)
  const firstTab = useRef(true);
  useLayoutEffect(() => {
    if (firstTab.current) { firstTab.current = false; return; }
    tabGlide.current?.();
  }, [activeTab]);

  // Shift+1..5 switch tabs, ? shows the shortcuts (not while typing)
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
      // (a pop-up open: only ? (to close it) — no switching tabs behind it)
      if (e.key !== '?' && document.body.classList.contains('modal-open')) return;
      if (e.key === '?') {
        e.preventDefault();
        // (closes the shortcuts; never opens them over another pop-up)
        setShortcutsOpen(open => (open || !document.body.classList.contains('modal-open') ? !open : open));
        return;
      }
      if (!e.shiftKey) return;
      // e.code, not e.key: Shift+1 types "!" (or other symbols on other layouts)
      const match = /^Digit([1-9])$/.exec(e.code);
      const tab = match && TABS[Number(match[1]) - 1];
      if (tab) {
        e.preventDefault();
        setActiveTab(tab.key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <ToastProvider>
      <h1 className="sr-only">toolbox</h1>
      <div ref={shellRef} className="app-shell">
        <main className="app-container">
          <div className="tab-switcher-row page-tabs">
            <TabSwitcher tabs={TABS} active={activeTab} onChange={setActiveTab} panes />
          </div>
          <TabPanes tabs={TABS} active={activeTab}>
            <CaseConverter active={activeTab === 'case'} />
            <ImageConverter active={activeTab === 'image'} />
            <PdfTools active={activeTab === 'pdf'} />
            <PdfEditor active={activeTab === 'pdfedit'} />
            <QrTool active={activeTab === 'qr'} />
          </TabPanes>
        </main>
      </div>

      <button
        className="btn btn-icon shortcuts-btn"
        onClick={(e) => { if (e.detail) e.currentTarget.blur(); setShortcutsOpen(true); }}
        title="Keyboard shortcuts (?)"
        aria-label="Keyboard shortcuts"
      >
        <Keyboard size={15} />
      </button>

      <Modal open={shortcutsOpen} onClose={closeShortcuts} title="keyboard shortcuts">
        <ul className="shortcut-list">
          {TABS.map((tab, i) => (
            <li key={tab.key}>
              <span>{tab.label}</span>
              <kbd>Shift + {i + 1}</kbd>
            </li>
          ))}
          <li>
            <span>show these shortcuts</span>
            <kbd>?</kbd>
          </li>
          <li>
            <span>close a pop-up</span>
            <kbd>Esc</kbd>
          </li>
          <li>
            <span>PDF editor: next text</span>
            <kbd>Tab</kbd>
          </li>
          <li>
            <span>undo (any tab)</span>
            <kbd>Ctrl + Z</kbd>
          </li>
          <li>
            <span>redo (any tab)</span>
            <kbd>Ctrl + Shift + Z</kbd>
          </li>
          <li>
            <span>PDF editor: bold · italic · underline</span>
            <kbd>Ctrl + B · I · U</kbd>
          </li>
          <li>
            <span>PDF editor: new line under this one</span>
            <kbd>Shift + Enter</kbd>
          </li>
          <li>
            <span>PDF editor: duplicate text</span>
            <kbd>Ctrl + D</kbd>
          </li>
          <li>
            <span>PDF editor: find and replace</span>
            <kbd>Ctrl + F</kbd>
          </li>
        </ul>
      </Modal>

      <Modal open={!!ready} onClose={closeReady} title="ready to save">
        <p className="save-ready-names">
          {(readyShown?.files || []).slice(0, 4).map(f => f.name).join(', ')}
          {(readyShown?.files.length || 0) > 4 ? ` and ${readyShown.files.length - 4} more` : ''}
        </p>
        <div className="tool-actions">
          <button className="btn" onClick={shareReady}>
            save {readyShown?.files.length > 1 ? `${readyShown.files.length} files` : 'file'}
          </button>
        </div>
      </Modal>
    </ToastProvider>
  );
}
