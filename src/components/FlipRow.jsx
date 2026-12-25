import React, { useLayoutEffect, useRef } from 'react';
import { MOTION_MS, canAnimate } from '../motion';
import { animateTo, isMoving, shift, widthMovingIn } from '../engine';

// A row of buttons that never snaps. When a button's label changes, its
// width eases to the new one (like the source repo's next button widening
// into "close"); the buttons around it follow that width as it eases, so
// they slide rather than jump. Anything else that moves a button (the row
// rewrapping) slides it from where it was drawn. Driven by the motion
// engine, so changes in quick succession layer instead of restarting.
export default function FlipRow({ className = 'tool-actions', children }) {
  const ref = useRef(null);
  const last = useRef(new Map()); // element -> { left, top, width } (natural layout)
  const eased = useRef(new WeakSet()); // the buttons whose width this row has eased itself

  useLayoutEffect(() => {
    const row = ref.current;
    const els = [...row.children];
    // Hidden (a closed panel): nothing measures, so nothing to remember — the
    // first look once it's shown starts fresh rather than growing every
    // button from 0px
    if (!row.getClientRects().length || !row.offsetWidth) {
      last.current = new Map();
      return;
    }
    // Natural layout: the engine's inline widths off for a moment (only
    // when one is set: toggling them on every render cost a layout each)
    const saved = els.map(el => el.style.width);
    const held = saved.some(Boolean);
    if (held) els.forEach((el) => { el.style.width = ''; });
    const now = new Map(els.map(el => [el, { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth }]));
    if (held) els.forEach((el, i) => { el.style.width = saved[i]; });

    if (canAnimate(row)) {
      let widened = false;
      els.forEach((el) => {
        const before = last.current.get(el);
        const n = now.get(el);
        // Its words changed again while it was still easing to the last
        // ones' width ("stop camera" pressed half a second after "use
        // camera"): nothing's remembered mid-ease, so the ease just went on
        // to the old width and the button snapped 7px at its end. It's
        // turned towards the new width where it is (a piece added on top).
        if (eased.current.has(el) && isMoving(el, 'width') && (!before || Math.abs(before.width - n.width) >= 0.5)) {
          widened = true;
          animateTo(el, 'width', n.width);
          return;
        }
        if (!before || !before.width || Math.abs(before.width - n.width) < 0.5) return;
        // Something inside is already easing its width (the word slide in the
        // resize field, a counting number): that drives this one through
        // layout — easing it here too would fight it and jump
        if (widthMovingIn(el)) {
          widened = true;
          return;
        }
        widened = true;
        eased.current.add(el);
        animateTo(el, 'width', n.width, { from: before.width });
      });
      // No width change: something else moved them — slide from where they were
      if (!widened) {
        els.forEach((el) => {
          const before = last.current.get(el);
          if (!before || before.left === null) return;
          const n = now.get(el);
          shift(el, 'tx', before.left - n.left);
          shift(el, 'ty', before.top - n.top);
        });
      }
    }
    // A control whose insides are still moving isn't remembered: its size
    // right now is partway (comparing against it later eased it from a
    // stale width — the resize field jumped 29px)…
    // …and while any control is still changing width, the others' spots are
    // partway too (the row re-centres as it eases), so nothing is remembered
    const settling = widthMovingIn(row);
    // (…but a button with nothing easing inside it is as wide as its words
    // make it, whatever's moving around it: its width is kept, its spot
    // not. With nothing kept, words changed just as the ease ended — "stop
    // camera" pressed half a second after "use camera" — had no width to
    // ease from, and the button snapped 7px)
    last.current = settling
      ? new Map(els.filter(el => !widthMovingIn(el)).map(el => [el, { left: null, top: null, width: now.get(el).width }]))
      : now;
    if (settling) watchRewrap();
  });

  // While a control is easing its width, the row can rewrap partway (a
  // button no longer fits and drops to the next line, the others
  // re-centring) — between renders, so the slide above never sees it and
  // the buttons jumped. Watched as the row and its buttons change size: a
  // button whose spot jumps slides from where it was drawn instead. (A
  // ResizeObserver reports after the browser has laid the page out, so
  // reading the spots there is free; read every frame from a timer, right
  // after the engine wrote its styles, it forced a layout per frame.)
  const watching = useRef(null); // { ro, timer }
  const watchRewrap = () => {
    if (watching.current || typeof ResizeObserver !== 'function') return;
    const row = ref.current;
    const spots = new Map([...row.children].map(el => [el, { left: el.offsetLeft, top: el.offsetTop }]));
    const check = () => {
      if (!row.isConnected) return;
      [...row.children].forEach(el => {
        const n = { left: el.offsetLeft, top: el.offsetTop };
        const p = spots.get(el);
        // An ease moves a spot a few px a frame; a rewrap moves it at once
        if (p && (Math.abs(p.left - n.left) > 12 || Math.abs(p.top - n.top) > 12) && canAnimate(row)) {
          shift(el, 'tx', p.left - n.left);
          shift(el, 'ty', p.top - n.top);
        }
        spots.set(el, n);
      });
    };
    const ro = new ResizeObserver(check);
    ro.observe(row);
    [...row.children].forEach(el => ro.observe(el));
    const finish = () => {
      if (row.isConnected && widthMovingIn(row)) {
        watching.current.timer = setTimeout(finish, 100);
        return;
      }
      ro.disconnect();
      watching.current = null;
      // Settled: its layout remembered now (forgotten while it eased, the
      // next label change had nothing to ease from and snapped — "stop
      // camera" back to "use camera")
      if (row.isConnected && row.getClientRects().length && row.offsetWidth) {
        const els = [...row.children];
        const saved = els.map(el => el.style.width);
        els.forEach((el) => { el.style.width = ''; });
        last.current = new Map(els.map(el => [el, { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth }]));
        els.forEach((el, i) => { el.style.width = saved[i]; });
      }
    };
    watching.current = { ro, timer: setTimeout(finish, MOTION_MS) };
  };
  useLayoutEffect(() => () => {
    if (!watching.current) return;
    clearTimeout(watching.current.timer);
    watching.current.ro.disconnect();
  }, []);

  // A button that changes size between renders (its spinner's room shutting
  // a moment after the work is done, with nothing drawn again meanwhile) is
  // remembered as it ends up: remembered as it was, the next render eased it
  // from that stale width — the PDF editor's open button hopped 10px wider
  // as the pages came in, then eased back
  const fresh = useRef(null);
  useLayoutEffect(() => {
    if (typeof ResizeObserver !== 'function') return undefined;
    const row = ref.current;
    let later = null;
    const look = () => {
      later = null;
      if (!row.isConnected || watching.current) return;
      if (!row.getClientRects().length || !row.offsetWidth) return;
      // (each button by itself: one still easing — the last frame of an
      // ease changes no size, so nothing reports its end — is looked at
      // again in a moment; the others don't wait for it)
      // (their spots too, when nothing in the row is easing its width: the
      // row made narrower or wider from outside — the metadata editor's
      // reset sliding in beside the trash — moves them a little, and slid
      // "from where they were" at the next render they hopped 6px. Measured
      // as a render measures them: the engine's held widths off for a moment)
      const els = [...row.children];
      const moving = els.some(el => widthMovingIn(el, true));
      if (!moving && !widthMovingIn(row)) {
        const saved = els.map(el => el.style.width);
        const held = saved.some(Boolean);
        if (held) els.forEach((el) => { el.style.width = ''; });
        els.forEach((el) => {
          if (last.current.has(el)) last.current.set(el, { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth });
        });
        if (held) els.forEach((el, i) => { el.style.width = saved[i]; });
      }
      if (moving) later = setTimeout(look, 80);
    };
    const ro = new ResizeObserver(() => { if (later === null) look(); });
    // (and at once when something inside says its size has settled: the
    // next render can come before the moment's wait is over)
    const told = () => { clearTimeout(later); look(); };
    row.addEventListener('row-resized', told);
    fresh.current = ro;
    return () => { ro.disconnect(); clearTimeout(later); row.removeEventListener('row-resized', told); fresh.current = null; };
  }, []);
  useLayoutEffect(() => {
    const ro = fresh.current;
    if (!ro) return;
    ro.disconnect();
    ro.observe(ref.current);
    [...ref.current.children].forEach(el => ro.observe(el));
  });

  // Positioned, so its children measure their spots against the row itself:
  // the row moving with the boxes above it (a file row deleted) must not
  // look like them moving, or they get pushed away on top of that movement
  return <div ref={ref} className={className} style={{ position: 'relative' }}>{children}</div>;
}
