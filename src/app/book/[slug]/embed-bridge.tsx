"use client";

import { useEffect } from "react";

/**
 * In a frame, the page can't move the website around it: it asks the
 * website to (public/embed/book.js listens). On its own, it scrolls itself.
 *
 * `scrollIntoView` from inside a frame is what this replaces: the browser
 * may drag the outer website along with it, to wherever it likes.
 */
export function toCardTop(el: HTMLElement | null) {
  if (typeof window === "undefined") return;
  if (window.parent !== window) window.parent.postMessage({ type: "sollos:top" }, "*");
  else el?.scrollIntoView({ block: "start" });
}

// The first page a frame loads stays where the website put it. Every page
// after that (Book a clean, Back) is a step the visitor took.
let opened = false;

/**
 * Inside a company's website (public/embed/book.js made the frame): tell
 * the website how tall the page is, every time that changes, so the frame
 * fits it. Measures the page's own box, not the window: the window is the
 * frame, and measuring it would only ever let the frame grow.
 *
 * Two things the app's own pages want and a framed page must not have
 * (src/app/globals.css) are undone here, for the framed page only:
 *   - a page background: the frame is wider than the card, and the
 *     background showed as a tinted box on the company's website;
 *   - `overscroll-behavior: contain`: it stops a scroll leaving the page,
 *     so the wheel did nothing to the website while over the frame.
 *
 * Does nothing else when the page is opened on its own.
 */
export function EmbedBridge() {
  useEffect(() => {
    if (window.parent === window) return;
    if (opened) window.parent.postMessage({ type: "sollos:top" }, "*");
    opened = true;
    const root = document.querySelector<HTMLElement>("[data-embed-root]");
    if (!root) return;
    let last = 0;
    const tell = () => {
      const height = Math.ceil(root.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      // The height is all it says, and it says it to whoever framed it.
      window.parent.postMessage({ type: "sollos:height", height }, "*");
    };
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(root);
    return () => watch.disconnect();
  }, []);
  return (
    <style>{`html,body{background:transparent!important;overscroll-behavior:auto!important}`}</style>
  );
}
