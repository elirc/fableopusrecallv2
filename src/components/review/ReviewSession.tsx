"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { FlagReason } from "@/db/schema";
import { CardBody } from "@/components/review/CardBody";
import { FlagPopover } from "@/components/review/FlagPopover";
import { GradeBar } from "@/components/review/GradeBar";
import { LearningWait } from "@/components/review/LearningWait";
import { mcqResult } from "@/components/review/McqCard";
import { SessionComplete, type Summary } from "@/components/review/SessionComplete";
import { SessionHeader } from "@/components/review/SessionHeader";
import { ShortcutHelp } from "@/components/review/ShortcutHelp";
import { flagCard } from "@/lib/actions/flag";
import { gradeCard, undoLastReview } from "@/lib/actions/review";
import { mcqSeed } from "@/lib/mcq-shuffle";
import { insertByDue, queueAfterUndo, shouldRequeue, waitForFront, type SessionCard } from "@/lib/session";
import type { Rating } from "@/lib/xp";

/** The card face shown when no request or overlay is active. */
type Face = "prompt" | "revealed";
/**
 * Keyboard state machine: keys act only in `prompt`/`revealed`. `pending` (a grade, undo or flag in
 * flight) and `overlay` (flag popover or help) ignore card keys; both remember the face to return to.
 */
type Phase =
  | { mode: Face }
  | { mode: "pending"; resume: Face }
  | { mode: "overlay"; overlay: "flag" | "help"; resume: Face };

/** A queued card; `requeued` marks a learning card put back by this session (it may not be due yet). */
type QueueItem = SessionCard & { requeued?: boolean };

type LastGrade = { item: QueueItem; reviewLogId: number; xpEarned: number; again: boolean };
type Failure = {
  message: string;
  retry: { kind: "grade"; rating: Rating } | { kind: "undo" } | { kind: "flag"; reason: FlagReason; note: string };
};

/** MCQ picks use letters only: 1–4 are grade keys, and sharing them let one key press pick *and* grade. */
const MCQ_KEYS: Record<string, number> = { a: 0, b: 1, c: 2, d: 3 };
const TYPE_LABEL: Record<SessionCard["card"]["type"], string> = { basic: "Basic", mcq: "Multiple choice", cloze: "Cloze" };
const MAX_DURATION_MS = 6 * 60 * 60 * 1000;
/** After every advance (and reveal), input is ignored briefly so a double press cannot act on the next card. */
const INPUT_LOCK_MS = 300;

const dueOf = (c: QueueItem) => Date.parse(c.state.dueISO);
const idOf = (c: QueueItem) => c.card.id;

function lockInput(until: RefObject<number>) {
  until.current = Math.max(until.current, Date.now() + INPUT_LOCK_MS);
}

function isLocked(until: RefObject<number>): boolean {
  return Date.now() < until.current;
}

function faceOf(phase: Phase): Face {
  return "resume" in phase ? phase.resume : phase.mode;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT"));
}

function isActivatable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "BUTTON" || el.tagName === "A"));
}

type Props = { cards: SessionCard[]; scopeLabel: string; moreHref: string };

export function ReviewSession({ cards, scopeLabel, moreHref }: Props) {
  const [queue, setQueue] = useState<QueueItem[]>(cards);
  const [doneCount, setDoneCount] = useState(0);
  const [phase, setPhase] = useState<Phase>({ mode: "prompt" });
  const [selected, setSelected] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [summary, setSummary] = useState<Summary>({ reviewed: 0, xp: 0, again: 0 });
  const [lastGrade, setLastGrade] = useState<LastGrade | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [flaggedIds, setFlaggedIds] = useState<Set<number>>(() => new Set());
  // Clock for the learning-step gate; only consulted for re-queued cards, so SSR and hydration agree.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // A re-queued card the user chose to review before it is due ("Review now").
  const [releasedId, setReleasedId] = useState<number | null>(null);
  const shownAt = useRef<number>(Date.now());
  // Synchronous guard: two key presses can land before React re-renders with `pending`.
  const busy = useRef(false);
  const lockedUntil = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const waitRef = useRef<HTMLDivElement>(null);
  const flagButtonRef = useRef<HTMLButtonElement>(null);

  const current: QueueItem | undefined = queue[0];
  const face = faceOf(phase);
  const revealed = face === "revealed";
  const pending = phase.mode === "pending";
  const learningLeft = queue.filter((c) => c.requeued).length;
  const frontDueMs = current?.requeued && current.card.id !== releasedId ? dueOf(current) : null;
  const waitMs = waitForFront(frontDueMs === null ? undefined : { dueMs: frontDueMs, requeued: true }, nowMs);
  const waiting = waitMs > 0;
  const shuffleSeed = current ? mcqSeed(current.card.id, current.state.reps) : undefined;
  const cardKey = current ? `${current.card.id}:${current.state.reps}` : "none";

  /** Resets per-card UI after the queue changed: whatever is at the front is shown fresh. */
  const advanced = useCallback(() => {
    setSelected(null);
    setTyped("");
    setReleasedId(null);
    setNowMs(Date.now());
    setPhase({ mode: "prompt" });
    shownAt.current = Date.now();
    lockInput(lockedUntil);
  }, []);

  const reveal = useCallback(() => {
    if (isLocked(lockedUntil)) return;
    lockInput(lockedUntil);
    setPhase((p) => (p.mode === "prompt" ? { mode: "revealed" } : p));
  }, []);

  const selectChoice = useCallback(
    (i: number) => {
      if (phase.mode !== "prompt" || isLocked(lockedUntil)) return;
      lockInput(lockedUntil);
      setSelected(i);
      setPhase({ mode: "revealed" });
    },
    [phase.mode],
  );

  const grade = useCallback(
    async (rating: Rating, opts: { retry?: boolean } = {}) => {
      if (busy.current || !current || waiting || faceOf(phase) !== "revealed" || phase.mode === "overlay") return;
      if (!opts.retry && isLocked(lockedUntil)) return;
      busy.current = true;
      setFailure(null);
      setPhase({ mode: "pending", resume: "revealed" });
      const durationMs = Math.min(Date.now() - shownAt.current, MAX_DURATION_MS);
      try {
        // `expectedReps` makes the server write conditional: a replay or a second tab gets `stale`.
        const res = await gradeCard(current.card.id, rating, durationMs, current.state.reps);
        if (res.stale) {
          setNotice(
            res.reason === "inactive"
              ? "This card is no longer active; skipped."
              : "This card was already graded elsewhere; skipped without XP.",
          );
          setQueue((q) => q.filter((c) => c.card.id !== current.card.id));
        } else {
          const again = rating === 1;
          const now = Date.now();
          const dueMs = Date.parse(res.dueISO);
          const back: QueueItem = {
            ...current,
            state: { state: res.nextState.state, reps: res.nextState.reps, lapses: res.nextState.lapses, dueISO: res.dueISO },
            previewLabels: res.previewLabels,
            requeued: true,
          };
          setSummary((s) => ({ reviewed: s.reviewed + 1, xp: s.xp + res.xpEarned, again: s.again + (again ? 1 : 0) }));
          setLastGrade({ item: current, reviewLogId: res.reviewLogId, xpEarned: res.xpEarned, again });
          // Learning steps (due within the horizon) come back later in this session.
          setQueue((q) => (shouldRequeue(dueMs, now) ? insertByDue(q.slice(1), back, dueOf) : q.slice(1)));
          setDoneCount((n) => n + 1);
        }
        advanced();
      } catch (err: unknown) {
        console.error(err);
        setPhase({ mode: "revealed" });
        setFailure({ message: "Saving that grade failed. Check your connection.", retry: { kind: "grade", rating } });
      } finally {
        busy.current = false;
      }
    },
    [current, phase, waiting, advanced],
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
      // The undone card goes back to the front; a re-queued copy of it further back is dropped.
      setQueue((q) => queueAfterUndo(q, lastGrade.item, idOf));
      setDoneCount((n) => n - 1);
      setLastGrade(null);
      advanced();
      setNotice("Last grade undone.");
    } catch (err: unknown) {
      console.error(err);
      setPhase({ mode: resume });
      setFailure({ message: "Undo failed. Check your connection.", retry: { kind: "undo" } });
    } finally {
      busy.current = false;
    }
  }, [lastGrade, phase, advanced]);

  const openOverlay = useCallback((overlay: "flag" | "help") => {
    setPhase((p) => (p.mode === "prompt" || p.mode === "revealed" ? { mode: "overlay", overlay, resume: p.mode } : p));
  }, []);

  const closeOverlay = useCallback(() => {
    setPhase((p) => (p.mode === "overlay" ? { mode: p.resume } : p));
  }, []);

  const submitFlag = useCallback(
    async (reason: FlagReason, note: string) => {
      if (busy.current || !current) return;
      busy.current = true;
      const id = current.card.id;
      const resume = faceOf(phase);
      setFailure(null);
      setPhase({ mode: "pending", resume });
      try {
        await flagCard(id, reason, note);
        setFlaggedIds((prev) => new Set(prev).add(id));
        if (reason === "wrong") {
          // A card declared wrong must not be graded: drop it (and any re-queued copy) and move on.
          setQueue((q) => q.filter((c) => c.card.id !== id));
          advanced();
          setNotice("Flagged as wrong: removed from rotation and skipped without grading.");
        } else {
          setPhase({ mode: resume });
          setNotice("Flagged for curation.");
        }
      } catch (err: unknown) {
        console.error(err);
        setPhase({ mode: resume });
        setFailure({ message: "Flagging failed. Check your connection.", retry: { kind: "flag", reason, note } });
      } finally {
        busy.current = false;
      }
    },
    [current, phase, advanced],
  );

  const continueNow = useCallback(() => {
    if (!current) return;
    setReleasedId(current.card.id);
    shownAt.current = Date.now();
  }, [current]);

  const retry = useCallback(() => {
    if (!failure) return;
    const r = failure.retry;
    if (r.kind === "grade") void grade(r.rating, { retry: true });
    else if (r.kind === "flag") void submitFlag(r.reason, r.note);
    else void undo();
  }, [failure, grade, submitFlag, undo]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // Learning-step gate: tick once a second until the front card is due, then continue on our own.
  // Background tabs throttle timers, so the clock is also re-read when the tab becomes visible.
  const waitUntil = waiting ? frontDueMs : null;
  useEffect(() => {
    if (waitUntil === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setNowMs(now);
      if (waitUntil > now) timer = setTimeout(tick, Math.min(waitUntil - now, 1000));
      else shownAt.current = now;
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [waitUntil]);

  // Keep keyboard and screen-reader users in place: focus moves to the card (or the wait panel) on
  // every advance and reveal, because the control they used has just unmounted or been hidden. On a
  // cloze prompt the answer box takes focus itself (autoFocus on a fresh mount, see `key` below).
  useEffect(() => {
    if (waiting) {
      waitRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!current) return;
    lockInput(lockedUntil); // also covers the wait gate releasing a card on its own
    if (face === "prompt" && current.card.type === "cloze") return;
    cardRef.current?.focus({ preventScroll: true });
    // Only on a new card, a reveal, or leaving the wait gate; not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardKey, face, waiting]);

  const onKey = (e: KeyboardEvent) => {
    // Auto-repeat and IME composition never act; neither do browser/OS shortcuts.
    if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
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
    // Space/Enter on a focused button or link activate it natively; do not also reveal the card.
    if ((key === " " || key === "enter") && isActivatable(e.target)) return;

    if (key === "?") {
      e.preventDefault();
      openOverlay("help");
    } else if (key === "z") {
      e.preventDefault();
      void undo();
    } else if (!current || waiting) {
      return;
    } else if (key === "f") {
      e.preventDefault();
      if (!flaggedIds.has(current.card.id)) openOverlay("flag");
    } else if (phase.mode === "prompt") {
      if (current.card.type === "mcq" && key in MCQ_KEYS) {
        e.preventDefault();
        if (MCQ_KEYS[key] < (current.card.payload.choices?.length ?? 0)) selectChoice(MCQ_KEYS[key]);
      } else if (key === " " || key === "enter") {
        e.preventDefault();
        reveal();
      }
    } else if (key.length === 1 && key >= "1" && key <= "4") {
      e.preventDefault();
      void grade(Number(key) as Rating);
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

  // Polite live region: notices win; otherwise the MCQ verdict on reveal, or which card is showing.
  const total = doneCount + queue.length;
  const announcement = notice
    ? notice
    : !current
      ? "Session complete."
      : waiting
        ? "The next card is still in a learning step; the session continues when it is due."
        : revealed && current.card.type === "mcq"
          ? mcqResult(current.card, selected, shuffleSeed)
          : revealed
            ? "Answer revealed. Grade with 1 to 4."
            : `Card ${doneCount + 1} of ${total}: ${TYPE_LABEL[current.card.type]}.`;
  const liveRegion = (
    <div aria-live="polite" role="status" className="sr-only">
      {announcement}
    </div>
  );

  if (!current) {
    return (
      <div className="space-y-4">
        {liveRegion}
        {errorBar}
        <SessionComplete summary={summary} moreHref={moreHref} canUndo={lastGrade !== null} pending={pending} onUndo={() => void undo()} />
        {help}
      </div>
    );
  }

  const isFlagged = flaggedIds.has(current.card.id);
  const newLeft = queue.filter((c) => c.state.state === 0 && !c.requeued).length;
  const header = (
    <SessionHeader
      done={doneCount}
      total={total}
      dueLeft={queue.length - newLeft - learningLeft}
      newLeft={newLeft}
      learningLeft={learningLeft}
      scopeLabel={scopeLabel}
      breadcrumb={waiting ? undefined : `${current.trackTitle} › ${current.moduleTitle} › ${current.lessonTitle}`}
      onHelp={() => openOverlay("help")}
    />
  );
  const footer = (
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
      {/* Announced through the live region above; shown here for sighted users. */}
      {notice ? (
        <span className="text-zinc-300" aria-hidden="true">
          {notice}
        </span>
      ) : null}
    </div>
  );

  if (waiting) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {liveRegion}
        {header}
        <LearningWait ref={waitRef} msLeft={waitMs} learningLeft={learningLeft} onContinueNow={continueNow} disabled={pending} />
        {errorBar}
        {footer}
        {help}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {liveRegion}
      {header}

      <div
        ref={cardRef}
        tabIndex={-1}
        aria-label={`${TYPE_LABEL[current.card.type]} card`}
        className="relative rounded-lg border border-zinc-800 bg-zinc-900 p-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span className="rounded bg-zinc-800 px-1.5 py-0.5">{TYPE_LABEL[current.card.type]}</span>
            <span>difficulty {current.card.difficulty}</span>
            {current.state.state === 0 ? <span className="text-sky-400">new</span> : null}
            {current.requeued ? <span className="text-amber-400">learning</span> : null}
          </div>
          <div className="relative">
            <button
              ref={flagButtonRef}
              type="button"
              onClick={() => (phase.mode === "overlay" ? closeOverlay() : openOverlay("flag"))}
              disabled={isFlagged || pending}
              aria-haspopup="dialog"
              aria-expanded={phase.mode === "overlay" && phase.overlay === "flag"}
              className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
            >
              {isFlagged ? "Flagged" : "Flag (f)"}
            </button>
            {phase.mode === "overlay" && phase.overlay === "flag" ? (
              <FlagPopover
                onSubmit={(r, n) => void submitFlag(r, n)}
                onClose={closeOverlay}
                returnFocus={flagButtonRef}
                fallbackFocus={cardRef}
              />
            ) : null}
          </div>
        </div>

        <CardBody
          key={cardKey}
          card={current.card}
          revealed={revealed}
          selected={selected}
          onSelect={selectChoice}
          typed={typed}
          onType={setTyped}
          onReveal={reveal}
          shuffleSeed={shuffleSeed}
        />
      </div>

      {errorBar}

      {/*
        Fixed-height action area (sticky on small screens so grading never needs a scroll). Reveal and
        the grade bar sit in separate rows that always reserve their space, so a double click can never
        land on the other control after the swap.
      */}
      <div className="sticky bottom-0 z-10 -mx-4 space-y-2 border-t border-zinc-800 bg-zinc-950/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <div className="flex h-11 items-center">
          {revealed ? (
            <p className="w-full text-center text-xs text-zinc-500">How well did you recall it? Keys 1–4.</p>
          ) : (
            <button
              type="button"
              onClick={reveal}
              disabled={pending}
              className="h-full w-full rounded-md border border-zinc-700 bg-zinc-900 text-sm text-zinc-300 hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
            >
              Reveal <kbd className="ml-1 rounded bg-zinc-800 px-1 text-xs text-zinc-500">Space</kbd>
            </button>
          )}
        </div>
        <div className={revealed ? undefined : "invisible"} aria-hidden={!revealed}>
          <GradeBar labels={current.previewLabels} disabled={pending || !revealed} onGrade={(r) => void grade(r)} />
        </div>
      </div>

      {footer}
      {help}
    </div>
  );
}
