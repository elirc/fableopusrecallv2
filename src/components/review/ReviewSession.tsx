"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FlagReason } from "@/db/schema";
import { BasicCard } from "@/components/review/BasicCard";
import { ClozeCard } from "@/components/review/ClozeCard";
import { FlagPopover } from "@/components/review/FlagPopover";
import { GradeBar } from "@/components/review/GradeBar";
import { McqCard } from "@/components/review/McqCard";
import { flagCard } from "@/lib/actions/flag";
import { gradeCard } from "@/lib/actions/review";
import type { SessionCard } from "@/lib/session";
import { xpForReview, type Rating } from "@/lib/xp";

type Summary = { reviewed: number; xp: number; again: number };

const MCQ_KEYS: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
const TYPE_LABEL: Record<SessionCard["card"]["type"], string> = { basic: "Basic", mcq: "Multiple choice", cloze: "Cloze" };

export function ReviewSession({ cards, dueCount, newCount }: { cards: SessionCard[]; dueCount: number; newCount: number }) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [flagOpen, setFlagOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary>({ reviewed: 0, xp: 0, again: 0 });
  const [flaggedIds, setFlaggedIds] = useState<Set<number>>(() => new Set());
  const shownAt = useRef<number>(Date.now());

  const current = cards[index];
  const done = index >= cards.length;

  const reveal = useCallback(() => setRevealed(true), []);

  const advance = useCallback(() => {
    setIndex((i) => i + 1);
    setRevealed(false);
    setSelected(null);
    setTyped("");
    setFlagOpen(false);
    shownAt.current = Date.now();
  }, []);

  const grade = useCallback(
    (rating: Rating) => {
      if (!current || !revealed) return;
      const durationMs = Math.min(Date.now() - shownAt.current, 6 * 60 * 60 * 1000);
      const xp = xpForReview(rating, current.card.difficulty);
      // Optimistic: the pure xp formula matches the server, so the summary updates immediately.
      setSummary((s) => ({ reviewed: s.reviewed + 1, xp: s.xp + xp, again: s.again + (rating === 1 ? 1 : 0) }));
      advance();
      gradeCard(current.card.id, rating, durationMs).catch((err: unknown) => {
        console.error(err);
        setNotice("Saving that grade failed; it will not count. Check your connection.");
      });
    },
    [advance, current, revealed],
  );

  const selectChoice = useCallback(
    (i: number) => {
      if (revealed) return;
      setSelected(i);
      setRevealed(true);
    },
    [revealed],
  );

  const submitFlag = useCallback(
    (reason: FlagReason, note: string) => {
      if (!current) return;
      const id = current.card.id;
      setFlagOpen(false);
      setFlaggedIds((prev) => new Set(prev).add(id));
      setNotice(reason === "wrong" ? "Flagged as wrong; card removed from rotation after this session." : "Flagged for curation.");
      flagCard(id, reason, note).catch((err: unknown) => {
        console.error(err);
        setNotice("Flagging failed. Check your connection.");
      });
    },
    [current],
  );

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (done || flagOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const inField = target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT");
      if (inField) return; // the cloze textarea handles its own Enter
      const key = e.key.toLowerCase();

      if (!revealed) {
        if (current.card.type === "mcq" && key in MCQ_KEYS) {
          e.preventDefault();
          selectChoice(MCQ_KEYS[key]);
          return;
        }
        if (key === " " || key === "enter") {
          e.preventDefault();
          reveal();
          return;
        }
      } else if (key >= "1" && key <= "4") {
        e.preventDefault();
        grade(Number(key) as Rating);
        return;
      }
      if (key === "f") {
        e.preventDefault();
        setFlagOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, done, flagOpen, grade, reveal, revealed, selectChoice]);

  if (done) {
    return (
      <div className="mx-auto max-w-md space-y-5 rounded-lg border border-zinc-800 bg-zinc-900 p-6 text-center">
        <h1 className="text-xl font-semibold">Session complete</h1>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <div className="text-2xl font-semibold">{summary.reviewed}</div>
            <div className="text-xs text-zinc-500">reviewed</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-emerald-400">+{summary.xp}</div>
            <div className="text-xs text-zinc-500">XP</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-red-400">{summary.again}</div>
            <div className="text-xs text-zinc-500">again</div>
          </div>
        </div>
        <div className="flex justify-center gap-3 text-sm">
          <Link href="/" className="rounded-md bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white">
            Dashboard
          </Link>
          <Link href="/review" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
            Check for more
          </Link>
        </div>
      </div>
    );
  }

  const isFlagged = flaggedIds.has(current.card.id);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <span>
          {index + 1} / {cards.length} · {dueCount} due · {newCount} new
        </span>
        <span className="truncate">
          {current.trackTitle} › {current.moduleTitle} › {current.lessonTitle}
        </span>
      </div>

      <div className="relative rounded-lg border border-zinc-800 bg-zinc-900 p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span className="rounded bg-zinc-800 px-1.5 py-0.5">{TYPE_LABEL[current.card.type]}</span>
            <span>difficulty {current.card.difficulty}</span>
            {current.state.state === 0 ? <span className="text-sky-400">new</span> : null}
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => setFlagOpen((v) => !v)}
              disabled={isFlagged}
              className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
            >
              {isFlagged ? "Flagged" : "Flag (f)"}
            </button>
            {flagOpen ? <FlagPopover onSubmit={submitFlag} onClose={() => setFlagOpen(false)} /> : null}
          </div>
        </div>

        {current.card.type === "basic" ? <BasicCard card={current.card} revealed={revealed} /> : null}
        {current.card.type === "mcq" ? (
          <McqCard card={current.card} revealed={revealed} selected={selected} onSelect={selectChoice} />
        ) : null}
        {current.card.type === "cloze" ? (
          <ClozeCard card={current.card} revealed={revealed} typed={typed} onType={setTyped} onReveal={reveal} />
        ) : null}
      </div>

      {/* Sticky action bar on small screens so grading never needs a scroll; inline from sm up. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-zinc-800 bg-zinc-950/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
      {revealed ? (
        <GradeBar labels={current.previewLabels} disabled={false} onGrade={grade} />
      ) : (
        <button
          type="button"
          onClick={reveal}
          className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          Reveal <kbd className="ml-1 rounded bg-zinc-800 px-1 text-xs text-zinc-500">Space</kbd>
        </button>
      )}
      </div>

      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>
          +{summary.xp} XP this session · {summary.reviewed} done
        </span>
        {notice ? <span className="text-zinc-300">{notice}</span> : null}
      </div>
    </div>
  );
}
