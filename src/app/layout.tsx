import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Montserrat, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { THEME_BOOT_SCRIPT } from "@/components/theme";

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TurbOrganise",
  description: "Il tuo spazio personale di pagine e database",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it" suppressHydrationWarning className={`neu ${montserrat.variable} ${jetbrains.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <noscript>
          <div className="fixed inset-x-0 top-0 z-[80] flex justify-center p-3">
            <p className="neu-panel px-4 py-3 text-xs text-app-text2">
              JavaScript è disattivato. Ricarica la pagina per usare NClone.
            </p>
          </div>
        </noscript>
        <div id="nclone-boot" hidden className="fixed inset-x-0 top-0 z-[80] flex justify-center p-3">
          <div className="neu-panel flex max-w-lg items-center gap-3 px-4 py-3">
            <p className="text-xs leading-relaxed text-app-text2">
              L&apos;applicazione non si è avviata. Ricarica la pagina.
            </p>
            <a href="" className="neu-btn jv-btn-primary shrink-0 px-3 py-1.5 text-xs">Ricarica</a>
          </div>
        </div>
        {children}
        <script
          dangerouslySetInnerHTML={{
            __html: `setTimeout(function(){if(window.__ncloneReady)return;var el=document.getElementById("nclone-boot");if(el)el.hidden=false;},8000);`,
          }}
        />
      </body>
    </html>
  );
}
