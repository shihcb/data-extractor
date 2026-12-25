import React, { useLayoutEffect, useRef } from 'react';
import { MOTION_MS, MOTION_EASING, canAnimate } from '../motion';
import { animateTo, isMoving, naturalSize } from '../engine';
import { trackEasedHeight } from '../heightMotion';

// Ported from instagram-follower-checker's instructions steps: every pane
// sits in the same spot (stacked) and stays mounted, so each tab keeps its
// state. The pane you leave slides away while the new one slides in, and
// the area eases to the new pane's height; a tap mid-slide carries on from
// where each pane is drawn. Only the active pane takes up room — the others
// are laid over it — so a tall tab never stretches a short one.
export default function TabPanes({ tabs, active, children }) {
  const containerRef = useRef(null);
  const paneRefs = useRef({});
  const prev = useRef(null);
  const timer = useRef(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const oldKey = prev.current;
    prev.current = active;
    const panes = paneRefs.current;
    const newPane = panes[active];
    const order = (key) => tabs.findIndex(t => t.key === key);
    const fromHeight = container.getBoundingClientRect().height;

    const shown = Object.entries(panes).filter(([key, p]) =>
      p && (key === oldKey || p.classList.contains('pane-out')));
    const at = new Map(shown.map(([, p]) => {
      const cs = getComputedStyle(p);
      return [p, { x: new DOMMatrixReadOnly(cs.transform).m41 || 0, o: +cs.opacity }];
    }));
    shown.forEach(([, p]) => p.getAnimations().forEach(a => a.cancel()));
    clearTimeout(timer.current);

    Object.entries(panes).forEach(([key, p]) => {
      if (!p) return;
      p.classList.toggle('active', key === active);
      p.classList.toggle('pane-out', key !== active && shown.some(([k]) => k === key));
    });

    const settle = () => Object.entries(panes).forEach(([key, p]) => {
      if (!p || key === prev.current) return;
      p.getAnimations().forEach(a => a.cancel());
      p.classList.remove('pane-out');
    });

    if (oldKey === null || oldKey === active || !canAnimate(newPane)) {
      settle();
      return;
    }

    container._heightTo = naturalSize(container, 'height');
    animateTo(container, 'height', container._heightTo, { from: fromHeight });

    const w = container.clientWidth;
    const dir = order(active) > order(oldKey) ? 1 : -1;
    // Every trip, an interrupted one too, takes the one motion's 450ms
    const timing = () => ({ duration: MOTION_MS, easing: MOTION_EASING });

    const from = at.get(newPane) || { x: dir * w, o: 0.35 };
    const tIn = timing();
    let longest = tIn.duration;
    newPane.animate([
      { transform: `translateX(${from.x}px)`, opacity: from.o },
      { transform: 'translateX(0)', opacity: 1 },
    ], tIn);

    shown.filter(([, p]) => p !== newPane).forEach(([key, p]) => {
      const f = at.get(p) || { x: 0, o: 1 };
      const to = order(key) < order(active) ? -w : w; // carousel order
      const t = timing();
      longest = Math.max(longest, t.duration);
      p.animate([
        { transform: `translateX(${f.x}px)`, opacity: f.o },
        { transform: `translateX(${to}px)`, opacity: 0.35 },
      ], { ...t, fill: 'forwards' });
    });

    timer.current = setTimeout(settle, longest + 30);
  }, [active, tabs]);

  useLayoutEffect(() => () => clearTimeout(timer.current), []);

  // The new pane changing size mid-push (the window resized or turned, its
  // text rewrapping) is followed: the height measured at the tap went stale,
  // and the area snapped to the real one when the push ended
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => {
      if (!isMoving(container, 'height')) return;
      container._heightTo = naturalSize(container, 'height');
      animateTo(container, 'height', container._heightTo);
    });
    Object.values(paneRefs.current).forEach(p => p && ro.observe(p));
    // (where it's headed counts for the page's glide to top)
    const untrack = trackEasedHeight(container, () => container._heightTo ?? container.offsetHeight);
    return () => { ro.disconnect(); untrack(); };
  }, []);

  return (
    <div ref={containerRef} className="tab-panes">
      {tabs.map((tab, i) => (
        <div
          key={tab.key}
          ref={el => { paneRefs.current[tab.key] = el; }}
          className="tab-pane"
          role="tabpanel"
          id={`pane-${tab.key}`}
          aria-labelledby={`tab-${tab.key}`}
          aria-hidden={tab.key !== active}
          inert={tab.key !== active ? true : undefined}
        >
          {children[i]}
        </div>
      ))}
    </div>
  );
}
