// Small, quiet bits of motion for feedback. All of it is decoration:
// the words on screen always say what happened, and nothing moves when the
// student has asked for reduced motion. No sound, ever.

import { useCallback, useLayoutEffect, useRef } from "react";

function reduced(): boolean {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Target = Element | null | undefined;

function run(el: Target, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (!el || reduced() || typeof (el as HTMLElement).animate !== "function") return;
  (el as HTMLElement).animate(frames, options);
}

/**
 * Queues motion for the moment React has put the latest answer on the page, before the browser
 * shows it, so new content never flashes in its final state and then jumps to the animation's
 * first frame. Falls back to the next frame if no render follows.
 */
export function useAfterRender() {
  const queue = useRef<(() => void)[]>([]);
  useLayoutEffect(() => {
    queue.current.splice(0).forEach((fn) => fn());
  });
  return useCallback((fn: () => void) => {
    queue.current.push(fn);
    requestAnimationFrame(() => {
      const i = queue.current.indexOf(fn);
      if (i === -1) return;
      queue.current.splice(i, 1);
      fn();
    });
  }, []);
}

/** A right answer: a quick swell. */
export function pop(el: Target, delay = 0) {
  run(el, [{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }], {
    duration: 280,
    delay,
    easing: "cubic-bezier(.3,1.5,.6,1)",
  });
}

/** A wrong answer: a small side-to-side nudge. */
export function shake(el: Target) {
  run(
    el,
    [
      { transform: "translateX(0)" },
      { transform: "translateX(-4px)" },
      { transform: "translateX(4px)" },
      { transform: "translateX(-3px)" },
      { transform: "translateX(2px)" },
      { transform: "translateX(0)" },
    ],
    { duration: 320, easing: "ease-in-out" },
  );
}

/** A revealed crossword letter: the tile turns over. */
export function flip(el: Target, delay = 0) {
  run(el, [{ transform: "perspective(200px) rotateX(90deg)" }, { transform: "perspective(200px) rotateX(0)" }], {
    duration: 360,
    delay,
    easing: "ease-out",
    fill: "backwards",
  });
}

/** A result box or card appearing. */
export function riseIn(el: Target) {
  run(el, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }], {
    duration: 220,
    easing: "ease-out",
  });
}

const BURST_COLOURS = ["#6366f1", "#10b981", "#f59e0b", "#a5b4fc", "#34d399"];

/** A gentle burst of dots from the middle of an element. Silent and gone in under a second. */
export function burst(anchor: Target, count = 14) {
  if (!anchor || reduced() || typeof document === "undefined") return;
  const box = anchor.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    position: "fixed",
    left: `${box.left + box.width / 2}px`,
    top: `${box.top + box.height / 2}px`,
    width: "0",
    height: "0",
    pointerEvents: "none",
    zIndex: "50",
  });
  document.body.appendChild(layer);
  for (let i = 0; i < count; i++) {
    const dot = document.createElement("span");
    const size = 4 + Math.random() * 4;
    Object.assign(dot.style, {
      position: "absolute",
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: i % 3 === 0 ? "2px" : "9999px",
      background: BURST_COLOURS[i % BURST_COLOURS.length],
      left: `${-size / 2}px`,
      top: `${-size / 2}px`,
    });
    layer.appendChild(dot);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const distance = 28 + Math.random() * 30;
    dot.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        {
          transform: `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance + 10}px) scale(.6)`,
          opacity: 0,
        },
      ],
      { duration: 650 + Math.random() * 200, easing: "cubic-bezier(.2,.7,.4,1)", fill: "forwards" },
    );
  }
  setTimeout(() => layer.remove(), 1000);
}
