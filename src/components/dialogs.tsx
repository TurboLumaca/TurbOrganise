"use client";

import { useEffect, useState } from "react";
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

/** Conferma per le azioni distruttive: sostituisce i confirm nativi. */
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
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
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
