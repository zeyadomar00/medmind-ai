import type { Paginated } from "@/types";

export function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[\s\-+()]/g, "");
}

/** Case/diacritic-insensitive search across EN, AR and phone fields */
export function matches(query: string, ...fields: (string | undefined | null)[]) {
  const q = normalize(query.trim());
  if (!q) return true;
  return fields.some((f) => f && normalize(f).includes(q.startsWith("0") ? q.slice(1) : q));
}

export function sortBy<T>(list: T[], key: (x: T) => string | number, dir: "asc" | "desc") {
  const m = dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return 0;
    if (ka === "" || ka === null) return 1;
    if (kb === "" || kb === null) return -1;
    return ka > kb ? m : -m;
  });
}

export function paginate<T>(list: T[], page = 1, pageSize = 25): Paginated<T> {
  const p = Math.max(1, page);
  return { count: list.length, page: p, pageSize, results: list.slice((p - 1) * pageSize, p * pageSize) };
}
