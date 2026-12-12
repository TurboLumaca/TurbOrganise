"use client";

// Errore a runtime lato client: invece di una pagina morta senza spiegazioni,
// mostriamo uno stato chiaro con un pulsante per riprovare.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4">
      <div className="neu-panel max-w-sm px-8 py-7 text-center">
        <h1 className="text-base font-bold text-app-text">Qualcosa è andato storto</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-app-text2">
          L'applicazione non è riuscita a caricarsi completamente. Riprova a ricaricare la pagina.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <button onClick={reset} className="neu-btn jv-btn-primary px-4 py-2 text-sm">
            Riprova
          </button>
          <button onClick={() => window.location.reload()} className="neu-btn px-4 py-2 text-sm text-app-text2">
            Ricarica
          </button>
        </div>
      </div>
    </div>
  );
}
