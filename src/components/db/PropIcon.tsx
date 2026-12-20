"use client";

import {
  AlignLeft, ArrowUpRight, AtSign, Calendar, CircleChevronDown, CircleUser, Clock, Fingerprint, Hash, History,
  Link, List, Loader, Paperclip, Phone, Sigma, SquareCheck, Type, User,
} from "lucide-react";
import type { DbColumnType } from "../types";

const ICONS: Record<DbColumnType | "title", typeof AlignLeft> = {
  title: Type,
  text: AlignLeft,
  number: Hash,
  select: CircleChevronDown,
  multiselect: List,
  status: Loader,
  date: Calendar,
  user: User,
  checkbox: SquareCheck,
  url: Link,
  email: AtSign,
  phone: Phone,
  file: Paperclip,
  relation: ArrowUpRight,
  formula: Sigma,
  created_time: Clock,
  created_by: CircleUser,
  last_edited: History,
  id: Fingerprint,
};

/** Icona del tipo di proprietà, come nelle intestazioni di Notion. */
export default function PropIcon({ type, className = "size-3.5" }: { type: DbColumnType | "title"; className?: string }) {
  const I = ICONS[type] || AlignLeft;
  return <I className={`shrink-0 ${className}`} aria-hidden />;
}
