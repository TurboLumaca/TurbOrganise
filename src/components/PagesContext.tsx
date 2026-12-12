"use client";
import { createContext, useContext } from "react";
import type { PageNode } from "./types";

/** Albero leggero delle pagine del workspace (id, genitore, titolo, icona): una sola copia per tutta l'app. */
export const PagesContext = createContext<{ pages: PageNode[]; reload: () => void }>({ pages: [], reload: () => {} });
export const usePages = () => useContext(PagesContext);
