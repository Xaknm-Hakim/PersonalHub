"use client";

/*
 * Shared Workbench motion, ported from the approved v5.0 prototype (motion.js).
 * Durations come from the CSS tokens in app/globals.css. Three modes:
 *   standard: full movement,
 *   reduced:  opacity only, at 90 ms or less (OS reduce-motion, Motion "System"),
 *   off:      no animation.
 * Motion never delays state or focus.
 */

import * as React from "react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode
} from "react";
import { cn } from "@/lib/utils";

type Mode = "off" | "standard" | "reduced";

export function currentMotionMode(): Mode {
  if (typeof document === "undefined") return "off";
  const pref = document.documentElement.dataset.motion;
  if (pref === "off") return "off";
  if (pref === "standard") return "standard";
  const reduce =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduce ? "reduced" : "standard";
}

const EASE_OUT = "cubic-bezier(0, 0, 0.2, 1)";
const EASE = "cubic-bezier(0.3, 0, 0.2, 1)";

type Snapshot = { top: number; left: number; height: number; html: string };

/**
 * A list whose rows glide to new positions when the list changes, fade in when they
 * arrive, and leave a short ghost when they are removed. Rows must be direct <li>
 * children with a unique data-key. The first render never animates.
 */
export function MotionList({
  className,
  children,
  ...rest
}: {
  children: ReactNode;
  className?: string;
} & HTMLAttributes<HTMLUListElement>) {
  const ref = useRef<HTMLUListElement>(null);
  const previous = useRef<Map<string, Snapshot> | null>(null);

  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const origin = list.getBoundingClientRect();
    const items = Array.from(
      list.querySelectorAll<HTMLElement>(":scope > li[data-key]")
    );
    const next = new Map<string, Snapshot>();
    for (const el of items) {
      const r = el.getBoundingClientRect();
      next.set(el.dataset.key ?? "", {
        top: r.top - origin.top,
        left: r.left - origin.left,
        height: r.height,
        html: el.outerHTML
      });
    }
    const before = previous.current;
    previous.current = next;
    if (!before) return;

    const mode = currentMotionMode();
    if (mode === "off") return;
    const duration = mode === "reduced" ? 90 : 165;

    for (const el of items) {
      const key = el.dataset.key ?? "";
      const old = before.get(key);
      if (!old) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration,
          easing: EASE_OUT
        });
        continue;
      }
      if (mode !== "standard") continue;
      const dy = old.top - (el.getBoundingClientRect().top - origin.top);
      if (Math.abs(dy) > 1) {
        el.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "none" }],
          { duration, easing: EASE }
        );
      }
    }

    for (const [key, old] of before) {
      if (next.has(key)) continue;
      const template = document.createElement("template");
      template.innerHTML = old.html;
      const ghost = template.content.firstElementChild as HTMLElement | null;
      if (!ghost) continue;
      ghost.removeAttribute("data-key");
      ghost.setAttribute("aria-hidden", "true");
      ghost.setAttribute("inert", "");
      ghost
        .querySelectorAll("[id]")
        .forEach((node) => node.removeAttribute("id"));
      ghost.className = `${ghost.className} pointer-events-none absolute inset-x-0 bg-card`;
      Object.assign(ghost.style, {
        top: `${old.top}px`,
        left: "0px",
        right: "0px",
        height: `${old.height}px`,
        margin: "0"
      });
      list.appendChild(ghost);
      const frames =
        mode === "standard"
          ? [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: "translateX(8px)" }
            ]
          : [{ opacity: 1 }, { opacity: 0 }];
      const animation = ghost.animate(frames, {
        duration: 150,
        easing: "cubic-bezier(0.4, 0, 1, 1)",
        fill: "forwards"
      });
      animation.onfinish = () => ghost.remove();
      animation.oncancel = () => ghost.remove();
    }
  });

  return (
    <ul ref={ref} className={cn("relative", className)} {...rest}>
      {children}
    </ul>
  );
}

/** Keeps children mounted while they animate in or out. */
function usePresence(show: boolean, ms: number) {
  const [mounted, setMounted] = useState(show);
  const [shown, setShown] = useState(show);
  useEffect(() => {
    if (show) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(
      () => setMounted(false),
      currentMotionMode() === "off" ? 0 : ms
    );
    return () => clearTimeout(timer);
  }, [show, ms]);
  return { mounted: mounted || show, shown: show && shown };
}

/** A disclosure that grows from zero height and unmounts once closed. */
export function Collapse({
  open,
  className,
  children,
  ...rest
}: {
  open: boolean;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  const { mounted, shown } = usePresence(open, 165);
  if (!mounted) return null;
  return (
    <div
      className="grid w-full transition-[grid-template-rows,opacity] duration-[var(--motion-base)] ease-out"
      style={{
        gridTemplateRows: shown ? "1fr" : "0fr",
        opacity: shown ? 1 : 0
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={className} {...rest}>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * A group of segment controls with one sliding selection. The selected child is the one
 * with aria-pressed="true" or aria-current (not "false"). Styling for the selected and
 * unselected children is in app/globals.css under [data-ind].
 */
export function SlidingGroup({
  as = "div",
  className,
  children,
  ...rest
}: {
  as?: "div" | "nav";
  children: ReactNode;
  className?: string;
} & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const Tag = as as "div";

  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const measure = () => {
      const active = group.querySelector<HTMLElement>(
        ':scope > [aria-pressed="true"], :scope > [aria-current]:not([aria-current="false"])'
      );
      const next = active
        ? {
            x: active.offsetLeft,
            y: active.offsetTop,
            w: active.offsetWidth,
            h: active.offsetHeight
          }
        : null;
      setBox((current) =>
        current &&
        next &&
        current.x === next.x &&
        current.y === next.y &&
        current.w === next.w &&
        current.h === next.h
          ? current
          : next
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(group);
    const attributes = new MutationObserver(measure);
    attributes.observe(group, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed", "aria-current"],
      childList: true
    });
    return () => {
      resize.disconnect();
      attributes.disconnect();
    };
  }, [children]);

  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      data-ind
      className={cn("relative", className)}
      {...(rest as HTMLAttributes<HTMLDivElement>)}
    >
      {box && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 rounded-[inherit] bg-primary transition-[transform,width,height] duration-[var(--motion-base)] ease-out"
          style={{
            transform: `translate(${box.x}px, ${box.y}px)`,
            width: box.w,
            height: box.h
          }}
        />
      )}
      {children}
    </Tag>
  );
}

/** Presence for a single element that animates out before it unmounts (used by the toast). */
export function useExitingValue<T>(value: T | null, ms = 160) {
  const [exiting, setExiting] = useState<T | null>(null);
  const last = useRef<T | null>(null);
  if (value) last.current = value;
  useEffect(() => {
    if (value || !last.current) return;
    setExiting(last.current);
    const timer = setTimeout(
      () => setExiting(null),
      currentMotionMode() === "off" ? 0 : ms
    );
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value ?? exiting;
}
