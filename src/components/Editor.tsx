"use client";

import dynamic from "next/dynamic";

/** Scheletro: indica visivamente la struttura dell'editor mentre il bundle carica. */
function EditorSkeleton() {
  return (
    <div className="space-y-4 py-4" aria-label="Caricamento editor…" role="status">
      <div className="h-4 w-11/12 neu-inset-sm opacity-70" />
      <div className="h-4 w-8/12 neu-inset-sm opacity-70" />
      <div className="h-4 w-10/12 neu-inset-sm opacity-70" />
      <div className="h-4 w-6/12 neu-inset-sm opacity-70" />
    </div>
  );
}

const BlockNoteEditor = dynamic(() => import("./BlockNoteEditor"), {
  ssr: false,
  loading: () => <EditorSkeleton />,
});

export default BlockNoteEditor;
