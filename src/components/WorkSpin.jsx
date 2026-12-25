import React, { useLayoutEffect, useRef } from 'react';
import { MOTION, MOTION_MS, canAnimate } from '../motion';
import { animateTo, stop } from '../engine';

// The button at work (financial-dashboard's workButton): its words stay, a
// little dimmed; the button glides wider as a spinner swoops in after them
// (from 20% size, blurred, fading in); done, the spinner swoops away and the
// button glides back to its size. Never other words ("saving…"). The room is
// the engine's width, so a FlipRow sees it easing and the row slides along.
const ROOM = 18;
const SWOOP_IN = [
  { opacity: 0, transform: 'scale(0.2)', filter: 'blur(1.5px)' },
  { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' },
];

export default function WorkSpin({ on }) {
  const ref = useRef(null);
  const prev = useRef(on);
  // React's only on the first render; after that the motion owns it
  const initialStyle = useRef(on ? undefined : { width: '0px' }).current;
  // Its spinner turns only while it's there (`data-spin`: on with the work,
  // off once it has swooped away). Turning for good out of sight in every
  // save button's shut room, it kept the browser animating a page with
  // nothing happening on it: an idle app should ask for no frames at all.
  const initialSpin = useRef(on ? '' : undefined).current;

  useLayoutEffect(() => {
    const el = ref.current;
    if (prev.current === on) return;
    prev.current = on;
    const spin = el.firstElementChild; // (the swoop's own wrapper: the spinner's turning is a transform too)
    // Turned round mid-swoop (a save done in a blink): from where it's drawn
    // now, not from the far end (it flashed to full size, or vanished)
    const anims = spin.getAnimations();
    let drawn = null;
    if (anims.some(a => a.playState === 'running')) {
      const cs = getComputedStyle(spin);
      drawn = { opacity: +cs.opacity, transform: cs.transform === 'none' ? 'scale(1)' : cs.transform, filter: cs.filter === 'none' ? 'blur(0)' : cs.filter };
    }
    anims.forEach(a => a.cancel());
    if (on) el.setAttribute('data-spin', '');
    if (!canAnimate(el)) {
      stop(el);
      el.style.width = on ? '' : '0px';
      if (!on) el.removeAttribute('data-spin');
      return;
    }
    const from = el.getBoundingClientRect().width;
    if (on) {
      animateTo(el, 'width', ROOM, { from });
      spin.animate(drawn ? [drawn, SWOOP_IN[1]] : SWOOP_IN, { ...MOTION });
    } else {
      // (it goes a little quicker than it came, its room shutting just after)
      const away = spin.animate(drawn ? [drawn, SWOOP_IN[0]] : [...SWOOP_IN].reverse(), { duration: MOTION_MS * 0.6, easing: 'cubic-bezier(0.5, 0, 0.9, 0.4)', fill: 'forwards' });
      const rest = () => { if (!prev.current) el.removeAttribute('data-spin'); };
      away.finished.then(rest, rest);
      // Done before it was all there (a save in a blink): its room shuts now,
      // turning round where it's drawn — after the usual pause it kept
      // opening, and the button swelled 17px once it was already green
      // (its row is told once the room has shut: FlipRow remembers the
      // button at the width it ends up, not the one it had while at work)
      const shut = () => { if (!prev.current) animateTo(el, 'width', 0, { from: el.getBoundingClientRect().width, keep: true, onSettle: () => el.dispatchEvent(new CustomEvent('row-resized', { bubbles: true })) }); };
      if (drawn) shut();
      else setTimeout(shut, MOTION_MS * 0.35);
    }
  }, [on]);

  useLayoutEffect(() => () => stop(ref.current), []);

  return (
    <span ref={ref} className="work-spin" style={initialStyle} data-spin={initialSpin} aria-hidden="true">
      <span className="work-spin-swoop"><span className="spinner" /></span>
    </span>
  );
}
