"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

export interface DialogField {
  key: string;
  label: string;
  type?: "text" | "select";
  options?: { value: string; label: string }[];
  placeholder?: string;
  initial?: string;
  hint?: string;
  /** Campo facoltativo: non blocca il pulsante di conferma. */
  optional?: boolean;
}

/** Dialog con campi: sostituisce i prompt nativi del browser. */
export function InputDialog({
  open,
  title,
  description,
  fields,
  submitLabel = "Salva",
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description?: string;
  fields: DialogField[];
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      const v: Record<string, string> = {};
      fields.forEach((f) => (v[f.key] = f.initial || ""));
      setValues(v);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const canSubmit = fields.every((f) => f.initial !== undefined || f.optional || (values[f.key] || "").trim() !== "");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="neu-anim-content neu-panel p-6 sm:max-w-md" showClose={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-3">
          {fields.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <label className="jv-label block text-xs text-app-text2" htmlFor={`fld-${f.key}`}>
                {f.label}
              </label>
              {f.type === "select" ? (
                <select
                  id={`fld-${f.key}`}
                  value={values[f.key] || ""}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  className="h-9 w-full text-sm outline-none"
                >
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`fld-${f.key}`}
                  autoFocus
                  value={values[f.key] || ""}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canSubmit) onSubmit(values);
                  }}
                  placeholder={f.placeholder}
                  className="h-9 w-full text-sm outline-none"
                />
              )}
              {f.hint && <p className="text-[11px] text-app-text3">{f.hint}</p>}
            </div>
          ))}
        </div>
        <DialogFooter>
          <button onClick={onClose} className="neu-btn px-4 py-2 text-sm text-app-text2">
            Annulla
          </button>
          <button
            onClick={() => canSubmit && onSubmit(values)}
            disabled={!canSubmit}
            className="neu-btn jv-btn-primary px-4 py-2 text-sm"
          >
            {submitLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* Ultima posizione di click/tocco: serve a far comparire le conferme vicino al cursore. */
let lastPoint: { x: number; y: number } | null = null;
let trackerInstalled = false;
function installPointTracker() {
  if (trackerInstalled || typeof window === "undefined") return;
  trackerInstalled = true;
  window.addEventListener(
    "click",
    (e) => {
      if (e.detail === 0) {
        // attivazione da tastiera: ancora all'elemento che ha scatenato l'azione
        const r = (e.target as HTMLElement | null)?.getBoundingClientRect?.();
        lastPoint = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      } else lastPoint = { x: e.clientX, y: e.clientY };
    },
    true,
  );
}
if (typeof window !== "undefined") installPointTracker();

const NARROW_VIEWPORT = 640;
const EDGE = 8;
const GAP = 14;

/** Conferma per le azioni distruttive: sostituisce i confirm nativi. Compare vicino al cursore. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Elimina",
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const ref = useCallback((n: HTMLDivElement | null) => setNode(n), []);

  useEffect(() => {
    if (open) setAnchor(lastPoint && window.innerWidth >= NARROW_VIEWPORT ? { ...lastPoint } : null);
    else {
      setAnchor(null);
      setPos(null);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!node || !anchor) return;
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(anchor.x - w / 2, EDGE), Math.max(EDGE, vw - w - EDGE));
    let top = anchor.y - h - GAP; // preferisce sopra il cursore
    if (top < EDGE) top = anchor.y + GAP; // altrimenti sotto
    top = Math.min(Math.max(top, EDGE), Math.max(EDGE, vh - h - EDGE));
    setPos({ left, top });
  }, [node, anchor]);

  const placed = anchor && pos;
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent
        ref={ref}
        data-anchored={placed ? "true" : undefined}
        style={
          anchor
            ? { transform: "none", translate: "none", left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden" }
            : undefined
        }
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
