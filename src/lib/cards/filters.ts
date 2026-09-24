// Pure, client-safe parsing of the /cards URL search params. No DB imports.
import type { CardStatus, CardType } from "@/db/schema";

export const PAGE_SIZE = 50;
export const MAX_QUERY_LENGTH = 200;
export const CARD_TYPES: readonly CardType[] = ["basic", "mcq", "cloze"];
export const CARD_STATUSES: readonly CardStatus[] = ["active", "flagged", "retired"];
export const STATE_LABELS: Record<number, string> = { 0: "New", 1: "Learning", 2: "Review", 3: "Relearning" };

export type CardFilters = {
  q: string;
  track: string | null;
  type: CardType | null;
  status: CardStatus | null;
  tag: string | null;
  flagged: boolean;
  page: number;
};

export type RawSearchParams = Record<string, string | string[] | undefined>;

export const DEFAULT_FILTERS: CardFilters = {
  q: "",
  track: null,
  type: null,
  status: null,
  tag: null,
  flagged: false,
  page: 1,
};

function first(value: string | string[] | undefined): string {
  const v = Array.isArray(value) ? value[0] : value;
  return (v ?? "").trim();
}

function oneOf<T extends string>(value: string, allowed: readonly T[]): T | null {
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** Unknown or malformed params fall back to their defaults instead of erroring. */
export function parseCardFilters(params: RawSearchParams): CardFilters {
  const pageRaw = first(params.page);
  const page = /^\d+$/.test(pageRaw) ? Math.max(1, Math.min(Number(pageRaw), 100_000)) : 1;
  const flaggedRaw = first(params.flagged).toLowerCase();
  return {
    q: first(params.q).slice(0, MAX_QUERY_LENGTH),
    track: first(params.track) || null,
    type: oneOf(first(params.type), CARD_TYPES),
    status: oneOf(first(params.status), CARD_STATUSES),
    tag: first(params.tag).toLowerCase() || null,
    flagged: flaggedRaw === "1" || flaggedRaw === "true" || flaggedRaw === "on",
    page,
  };
}

/** Serialises filters back to a query string (defaults omitted), e.g. for pagination links. */
export function cardFiltersToQuery(filters: CardFilters, patch: Partial<CardFilters> = {}): string {
  const f = { ...filters, ...patch };
  const params = new URLSearchParams();
  if (f.q) params.set("q", f.q);
  if (f.track) params.set("track", f.track);
  if (f.type) params.set("type", f.type);
  if (f.status) params.set("status", f.status);
  if (f.tag) params.set("tag", f.tag);
  if (f.flagged) params.set("flagged", "1");
  if (f.page > 1) params.set("page", String(f.page));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** Escapes LIKE/ILIKE wildcards so user input matches literally (Postgres default escape is `\`). */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** `%needle%` pattern for a substring ILIKE, or null when there is nothing to search. */
export function likePattern(q: string): string | null {
  const trimmed = q.trim();
  return trimmed ? `%${escapeLike(trimmed)}%` : null;
}

export function pageOffset(page: number, pageSize = PAGE_SIZE): number {
  return (Math.max(1, Math.floor(page)) - 1) * pageSize;
}

export function totalPages(total: number, pageSize = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}
