"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Riquadro ancorato a un elemento (filtri, ordinamenti, calcoli), come i popup di Notion.
 * Si chiude con Esc o con un clic fuori. Il contenuto può avere campi di testo
 * (a differenza dei menu a discesa, che rubano i tasti).
 */
export default function Popover({
  anchor,
  open,
  onClose,
  align = "start",
  width = 300,
  label,
  children,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  align?: "start" | "end";
  width?: number;
  label?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const w = Math.min(width, window.innerWidth - 16);
      let left = align === "end" ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      setPos({ top: r.bottom + 6, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchor, align, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      // i menu a discesa aperti da dentro il riquadro vivono in un portale: non sono «fuori»
      if ((t as Element).closest?.("[data-radix-popper-content-wrapper], [role=menu], [role=listbox]")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, anchor, onClose]);

  if (!open || !pos) return null;
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-db-popover
      className="db-pop fixed z-50 p-1.5 text-sm"
      style={{ top: pos.top, left: pos.left, width: Math.min(width, window.innerWidth - 16) }}
    >
      {children}
    </div>,
    document.body
  );
}

/** Voce di menu semplice dentro un Popover. */
export function PopItem({
  children,
  onClick,
  active,
  danger,
  ...rest
}: { children: React.ReactNode; onClick?: () => void; active?: boolean; danger?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[var(--db-hover)] ${active ? "text-app-accent" : danger ? "text-app-danger" : "text-app-text"}`}
      {...rest}
    >
      {children}
    </button>
  );
}
