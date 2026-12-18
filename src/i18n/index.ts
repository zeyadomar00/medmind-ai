"use client";

import { useCallback, useMemo } from "react";
import type { Locale, LocalizedText } from "@/types";
import { useUi } from "@/stores/ui";
import { en, type Dictionary } from "./en";
import { ar } from "./ar";

const dictionaries: Record<Locale, Dictionary> = { en, ar };

type Leaves<T, P extends string = ""> = {
  [K in keyof T & (string | number)]: T[K] extends string
    ? `${P}${K}`
    : T[K] extends readonly unknown[]
      ? never
      : Leaves<T[K], `${P}${K}.`>;
}[keyof T & (string | number)];

export type TKey = Leaves<Dictionary>;
export type TParams = Record<string, string | number>;

function lookup(dict: Dictionary, key: string): unknown {
  return key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), dict);
}

export function translate(locale: Locale, key: TKey, params?: TParams): string {
  const raw = lookup(dictionaries[locale], key) ?? lookup(en, key);
  let s = typeof raw === "string" ? raw : key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Intl locale tag: Arabic UI uses Western (latn) digits consistently */
export const intlLocale = (l: Locale) => (l === "ar" ? "ar-EG-u-nu-latn" : "en-US");

export function createFormatters(locale: Locale) {
  const tag = intlLocale(locale);
  const num = new Intl.NumberFormat(tag);
  const num1 = new Intl.NumberFormat(tag, { maximumFractionDigits: 1 });
  const compact = new Intl.NumberFormat(tag, { notation: "compact", maximumFractionDigits: 1 });
  const rtf = new Intl.RelativeTimeFormat(tag, { numeric: "auto", style: "short" });
  const dateFmt = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" });
  const dateShort = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" });
  const monthFmt = new Intl.DateTimeFormat(tag, { month: "short" });
  const weekdayFmt = new Intl.DateTimeFormat(tag, { weekday: "short" });
  const timeFmt = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" });
  const dateTimeFmt = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  const toDate = (d: string | number | Date) => (d instanceof Date ? d : new Date(d));

  return {
    number: (n: number) => num.format(Math.round(n)),
    decimal: (n: number) => num1.format(n),
    compact: (n: number) => compact.format(n),
    percent: (n: number, digits = 1) => `${new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(n)}%`,
    /** Average star rating, e.g. "4.6 ★" */
    rating: (n: number) => `${new Intl.NumberFormat(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n)} ★`,
    date: (d: string | number | Date) => dateFmt.format(toDate(d)),
    dateShort: (d: string | number | Date) => dateShort.format(toDate(d)),
    month: (d: string | number | Date) => monthFmt.format(toDate(d)),
    weekday: (d: string | number | Date) => weekdayFmt.format(toDate(d)),
    time: (d: string | number | Date) => timeFmt.format(toDate(d)),
    dateTime: (d: string | number | Date) => dateTimeFmt.format(toDate(d)),
    relative: (d: string | number | Date, now = Date.now()) => {
      const diff = toDate(d).getTime() - now;
      const abs = Math.abs(diff);
      const m = 60_000;
      if (abs < m) return rtf.format(0, "second");
      if (abs < 60 * m) return rtf.format(Math.round(diff / m), "minute");
      if (abs < 24 * 60 * m) return rtf.format(Math.round(diff / (60 * m)), "hour");
      if (abs < 7 * 24 * 60 * m) return rtf.format(Math.round(diff / (24 * 60 * m)), "day");
      return dateShort.format(toDate(d));
    },
    /** Compact "5m / 3h / 2d" style for dense lists */
    ago: (d: string | number | Date, now = Date.now()) => {
      const diff = Math.max(0, now - toDate(d).getTime());
      const m = Math.floor(diff / 60_000);
      const u = locale === "ar" ? { m: "د", h: "س", d: "ي" } : { m: "m", h: "h", d: "d" };
      if (m < 1) return locale === "ar" ? "الآن" : "now";
      if (m < 60) return `${m}${locale === "ar" ? " " : ""}${u.m}`;
      const h = Math.floor(m / 60);
      if (h < 24) return `${h}${locale === "ar" ? " " : ""}${u.h}`;
      const days = Math.floor(h / 24);
      if (days < 7) return `${days}${locale === "ar" ? " " : ""}${u.d}`;
      return dateShort.format(toDate(d));
    },
    phone: (p: string) => {
      // +201012345678 -> 010 1234 5678 (local Egyptian format)
      const local = p.startsWith("+20") ? `0${p.slice(3)}` : p;
      return local.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1 $2 $3");
    },
  };
}
export type Formatters = ReturnType<typeof createFormatters>;

export function useI18n() {
  const locale = useUi((s) => s.locale);
  const setLocale = useUi((s) => s.setLocale);
  const t = useCallback((key: TKey, params?: TParams) => translate(locale, key, params), [locale]);
  const fmt = useMemo(() => createFormatters(locale), [locale]);
  const l = useCallback((text: LocalizedText | null | undefined) => (text ? text[locale] || text.en : ""), [locale]);
  const list = useCallback((key: "weekdays" | "receptionistExamples"): readonly string[] => (key === "weekdays" ? dictionaries[locale].weekdays : dictionaries[locale].aiReceptionist.examples), [locale]);
  const features = useCallback((module: keyof Dictionary["placeholder"]["features"]) => dictionaries[locale].placeholder.features[module], [locale]);
  return { locale, setLocale, dir: locale === "ar" ? ("rtl" as const) : ("ltr" as const), t, l, fmt, list, features };
}
