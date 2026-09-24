"use client";

import { useState, useTransition } from "react";
import { updateCard, type UpdateCardInput } from "@/lib/actions/cards";
import { CLOZE_LANGUAGES } from "@/lib/cards/constants";
import type { SessionCard } from "@/lib/session";

type Language = (typeof CLOZE_LANGUAGES)[number];

const field = "w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100 outline-none focus:border-emerald-500";
const labelText = "text-xs uppercase tracking-wide text-zinc-500";

function isLanguage(value: string | undefined): value is Language {
  return (CLOZE_LANGUAGES as readonly string[]).includes(value ?? "");
}

export function CardEditor({ card }: { card: SessionCard["card"] }) {
  const [prompt, setPrompt] = useState(card.prompt);
  const [answer, setAnswer] = useState(card.answer);
  const [explanation, setExplanation] = useState(card.explanation);
  const [choices, setChoices] = useState<string[]>(() => {
    const c = card.payload.choices ?? [];
    return [0, 1, 2, 3].map((i) => c[i] ?? "");
  });
  const [answerIndex, setAnswerIndex] = useState(card.payload.answerIndex ?? 0);
  const [code, setCode] = useState(card.payload.code ?? "");
  const [language, setLanguage] = useState<Language>(isLanguage(card.payload.language) ? card.payload.language : "ts");
  const [tags, setTags] = useState(card.tags.join(", "));
  const [difficulty, setDifficulty] = useState(card.difficulty);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    const input: UpdateCardInput = {
      cardId: card.id,
      prompt,
      explanation,
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      difficulty,
    };
    if (card.type === "basic") input.answer = answer;
    if (card.type === "mcq") {
      input.choices = choices;
      input.answerIndex = answerIndex;
    }
    if (card.type === "cloze") {
      input.answer = answer;
      input.code = code;
      input.language = language;
    }
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await updateCard(input);
        setMessage(result.ok ? { ok: true, text: "Saved." } : { ok: false, text: result.error });
      } catch (err) {
        console.error(err);
        setMessage({ ok: false, text: "Saving failed. Check your connection and try again." });
      }
    });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="space-y-4"
    >
      <label className="block space-y-1">
        <span className={labelText}>Prompt</span>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} className={field} />
      </label>

      {card.type === "mcq" ? (
        <fieldset className="space-y-2">
          <legend className={labelText}>Choices (select the correct one)</legend>
          {choices.map((choice, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="radio"
                name="answerIndex"
                checked={answerIndex === i}
                onChange={() => setAnswerIndex(i)}
                aria-label={`Choice ${"ABCD"[i]} is correct`}
                className="accent-emerald-500"
              />
              <span className="w-4 text-xs text-zinc-500">{"ABCD"[i]}</span>
              <input
                value={choice}
                onChange={(e) => setChoices((prev) => prev.map((c, j) => (j === i ? e.target.value : c)))}
                className={field}
              />
            </div>
          ))}
        </fieldset>
      ) : null}

      {card.type === "cloze" ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <label className="block space-y-1">
            <span className={labelText}>Code (use ____ for each blank)</span>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={6}
              spellCheck={false}
              className={`${field} font-mono`}
            />
          </label>
          <label className="block space-y-1">
            <span className={labelText}>Language</span>
            <select value={language} onChange={(e) => isLanguage(e.target.value) && setLanguage(e.target.value)} className={field}>
              {CLOZE_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {card.type !== "mcq" ? (
        <label className="block space-y-1">
          <span className={labelText}>Answer{card.type === "cloze" ? " (one per blank, separated by ' | ')" : ""}</span>
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            rows={card.type === "cloze" ? 2 : 3}
            spellCheck={card.type !== "cloze"}
            className={`${field} ${card.type === "cloze" ? "font-mono" : ""}`}
          />
        </label>
      ) : null}

      <label className="block space-y-1">
        <span className={labelText}>Explanation</span>
        <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={3} className={field} />
      </label>

      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="block space-y-1">
          <span className={labelText}>Tags (comma separated)</span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} className={field} />
        </label>
        <label className="block space-y-1">
          <span className={labelText}>Difficulty</span>
          <select value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value))} className={field}>
            {[1, 2, 3].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
        >
          {pending ? "Saving…" : "Save changes"}
        </button>
        <span className="text-xs text-zinc-500">Scheduling and review history are kept.</span>
        {message ? (
          <span role="status" className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
            {message.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}
