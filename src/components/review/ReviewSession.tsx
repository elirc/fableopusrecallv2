"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FlagReason } from "@/db/schema";
import { CardBody } from "@/components/review/CardBody";
import { FlagPopover } from "@/components/review/FlagPopover";
import { GradeBar } from "@/components/review/GradeBar";
import { SessionComplete, type Summary } from "@/components/review/SessionComplete";
import { SessionHeader } from "@/components/review/SessionHeader";
import { ShortcutHelp } from "@/components/review/ShortcutHelp";
import { flagCard } from "@/lib/actions/flag";
import { gradeCard, undoLastReview } from "@/lib/actions/review";
import type { SessionCard } from "@/lib/session";
import type { Rating } from "@/lib/xp";

/** The card face shown when no request or overlay is active. */
type Face = "prompt" | "revealed";
/**
 * Keyboard state machine: keys act only in `prompt`/`revealed`. `pending` (a grade or undo in flight)
 * and `overlay` (flag popover or help) ignore card keys; both remember the face to return to.
 */
type Phase =
  | { mode: Face }
  | { mode: "pending"; resume: Face }
  | { mode: "overlay"; overlay: "flag" | "help"; resume: Face };

type LastGrade = { item: SessionCard; reviewLogId: number; xpEarned: number; again: boolean };
type Failure = { message: string; retry: { kind: "grade"; rating: Rating } | { kind: "undo" } };

const MCQ_KEYS: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
const TYPE_LABEL: Record<SessionCard["card"]["type"], string> = { basic: "Basic", mcq: "Multiple choice", cloze: "Cloze" };
const MAX_DURATION_MS = 6 * 60 * 60 * 1000;

function faceOf(phase: Phase): Face {
  return "resume" in phase ? phase.resume : phase.mode;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT"));
}

type Props = { cards: SessionCard[]; scopeLabel: string; moreHref: string };

export function ReviewSession({ cards, scopeLabel, moreHref }: Props) {
  const [queue, setQueue] = useState<SessionCard[]>(cards);
  const [doneCount, setDoneCount] = useState(0);
  const [phase, setPhase] = useState<Phase>({ mode: "prompt" });
  const [selected, setSelected] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [summary, setSummary] = useState<Summary>({ reviewed: 0, xp: 0, again: 0 });
  const [lastGrade, setLastGrade] = useState<LastGrade | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [flaggedIds, setFlaggedIds] = useState<Set<number>>(() => new Set());
  const shownAt = useRef<number>(Date.now());
  // Synchronous guard: two key presses can land before React re-renders with `pending`.
  const busy = useRef(false);

  const current = queue[0];
  const done = !current;
  const face = faceOf(phase);
  const revealed = face === "revealed";
  const pending = phase.mode === "pending";

  const resetCard = useCallback(() => {
    setSelected(null);
    setTyped("");
    shownAt.current = Date.now();
  }, []);

  const reveal = useCallback(() => {
    setPhase((p) => (p.mode === "prompt" ? { mode: "revealed" } : p));
  }, []);

  const selectChoice = useCallback(
    (i: number) => {
      if (phase.mode !== "prompt") return;
      setSelected(i);
      setPhase({ mode: "revealed" });
    },
    [phase.mode],
  );

  const grade = useCallback(
    async (rating: Rating) => {
      if (busy.current || !current || faceOf(phase) !== "revealed" || phase.mode === "overlay") return;
      busy.current = true;
      setFailure(null);
      setPhase({ mode: "pending", resume: "revealed" });
      const durationMs = Math.min(Date.now() - shownAt.current, MAX_DURATION_MS);
      try {
        const res = await gradeCard(current.card.id, rating, durationMs);
        const again = rating === 1;
        setSummary((s) => ({ reviewed: s.reviewed + 1, xp: s.xp + res.xpEarned, again: s.again + (again ? 1 : 0) }));
        setLastGrade({ item: current, reviewLogId: res.reviewLogId, xpEarned: res.xpEarned, again });
        setQueue((q) => q.slice(1));
        setDoneCount((n) => n + 1);
        resetCard();
        setPhase({ mode: "prompt" });
      } catch (err: unknown) {
        console.error(err);
        setPhase({ mode: "revealed" });
        setFailure({ message: "Saving that grade failed. Check your connection.", retry: { kind: "grade", rating } });
      } finally {
        busy.current = false;
      }
    },
    [current, phase, resetCard],
  );

  const undo = useCallback(async () => {
    if (busy.current || !lastGrade || phase.mode === "pending" || phase.mode === "overlay") return;
    busy.current = true;
    const resume = faceOf(phase);
    setFailure(null);
    setPhase({ mode: "pending", resume });
    try {
      await undoLastReview(lastGrade.item.card.id, lastGrade.reviewLogId);
      setSummary((s) => ({
        reviewed: s.reviewed - 1,
        xp: s.xp - lastGrade.xpEarned,
        again: s.again - (lastGrade.again ? 1 : 0),
      }));
      setQueue((q) => [lastGrade.item, ...q]);
      setDoneCount((n) => n - 1);
      setLastGrade(null);
      resetCard();
      setPhase({ mode: "prompt" });
      setNotice("Last grade undone.");
    } catch (err: unknown) {
      console.error(err);
      setPhase({ mode: resume });
      setFailure({ message: "Undo failed. Check your connection.", retry: { kind: "undo" } });
    } finally {
      busy.current = false;
    }
  }, [lastGrade, phase, resetCard]);

  const openOverlay = useCallback((overlay: "flag" | "help") => {
    setPhase((p) => (p.mode === "prompt" || p.mode === "revealed" ? { mode: "overlay", overlay, resume: p.mode } : p));
  }, []);

  const closeOverlay = useCallback(() => {
    setPhase((p) => (p.mode === "overlay" ? { mode: p.resume } : p));
  }, []);

  const submitFlag = useCallback(
    (reason: FlagReason, note: string) => {
      if (!current) return;
      const id = current.card.id;
      closeOverlay();
      setFlaggedIds((prev) => new Set(prev).add(id));
      setNotice(reason === "wrong" ? "Flagged as wrong; card removed from rotation after this session." : "Flagged for curation.");
      flagCard(id, reason, note).catch((err: unknown) => {
        console.error(err);
        setNotice("Flagging failed. Check your connection.");
      });
    },
    [closeOverlay, current],
  );

  const retry = useCallback(() => {
    if (!failure) return;
    if (failure.retry.kind === "grade") void grade(failure.retry.rating);
    else void undo();
  }, [failure, grade, undo]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (phase.mode === "overlay") {
      // The flag popover handles its own keys (and stops propagation); the help modal closes here.
      if (phase.overlay === "help" && (e.key === "Escape" || e.key === "?")) {
        e.preventDefault();
        closeOverlay();
      }
      return;
    }
    if (phase.mode === "pending" || isTypingTarget(e.target)) return; // the cloze textarea handles its own Enter
    const key = e.key.toLowerCase();

    if (key === "?") {
      e.preventDefault();
      openOverlay("help");
    } else if (key === "z") {
      e.preventDefault();
      void undo();
    } else if (!current) {
      return;
    } else if (key === "f") {
      e.preventDefault();
      if (!flaggedIds.has(current.card.id)) openOverlay("flag");
    } else if (phase.mode === "prompt") {
      if (current.card.type === "mcq" && key in MCQ_KEYS) {
        e.preventDefault();
        selectChoice(MCQ_KEYS[key]);
      } else if (key === " " || key === "enter") {
        e.preventDefault();
        reveal();
      }
    } else if (key >= "1" && key <= "4" && key.length === 1) {
      e.preventDefault();
      if (!e.repeat) void grade(Number(key) as Rating);
    }
  };
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;

  // One listener for the whole session; it always dispatches to the latest render's handler.
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const help = phase.mode === "overlay" && phase.overlay === "help" ? <ShortcutHelp onClose={closeOverlay} /> : null;
  const errorBar = failure ? (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-red-500/50 bg-red-500/10 px-3 py-2 text-sm text-red-300">
      <span>{failure.message}</span>
      <button
        type="button"
        onClick={retry}
        disabled={pending}
        className="rounded-md border border-red-400/60 px-2 py-0.5 text-xs hover:bg-red-500/20 disabled:opacity-50"
      >
        Retry
      </button>
    </div>
  ) : null;

  if (done) {
    return (
      <div className="space-y-4">
        {errorBar}
        <SessionComplete summary={summary} moreHref={moreHref} canUndo={lastGrade !== null} pending={pending} onUndo={() => void undo()} />
        {help}
      </div>
    );
  }

  const isFlagged = flaggedIds.has(current.card.id);
  const newLeft = queue.filter((c) => c.state.state === 0).length;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <SessionHeader
        done={doneCount}
        total={doneCount + queue.length}
        dueLeft={queue.length - newLeft}
        newLeft={newLeft}
        scopeLabel={scopeLabel}
        breadcrumb={`${current.trackTitle} › ${current.moduleTitle} › ${current.lessonTitle}`}
        onHelp={() => openOverlay("help")}
      />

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
              onClick={() => (phase.mode === "overlay" ? closeOverlay() : openOverlay("flag"))}
              disabled={isFlagged || pending}
              className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
            >
              {isFlagged ? "Flagged" : "Flag (f)"}
            </button>
            {phase.mode === "overlay" && phase.overlay === "flag" ? <FlagPopover onSubmit={submitFlag} onClose={closeOverlay} /> : null}
          </div>
        </div>

        <CardBody
          card={current.card}
          revealed={revealed}
          selected={selected}
          onSelect={selectChoice}
          typed={typed}
          onType={setTyped}
          onReveal={reveal}
        />
      </div>

      {errorBar}

      {/* Sticky action bar on small screens so grading never needs a scroll; inline from sm up. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-zinc-800 bg-zinc-950/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
      {revealed ? (
        <GradeBar labels={current.previewLabels} disabled={pending} onGrade={(r) => void grade(r)} />
      ) : (
        <button
          type="button"
          onClick={reveal}
          disabled={pending}
          className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
        >
          Reveal <kbd className="ml-1 rounded bg-zinc-800 px-1 text-xs text-zinc-500">Space</kbd>
        </button>
      )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <span className="flex items-center gap-3">
          <span>
            +{summary.xp} XP this session · {summary.reviewed} done
          </span>
          <button
            type="button"
            onClick={() => void undo()}
            disabled={!lastGrade || pending}
            className="rounded border border-zinc-700 px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40"
          >
            Undo (z)
          </button>
          {pending ? <span className="text-zinc-400">Saving…</span> : null}
        </span>
        {notice ? <span className="text-zinc-300">{notice}</span> : null}
      </div>

      {help}
    </div>
  );
}
