import { renderInline } from "@/lib/inline-code";

export function Prompt({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap text-lg font-medium leading-relaxed">{renderInline(text)}</p>;
}

export function Explanation({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 text-sm text-zinc-300">
      <span className="mr-1 text-xs uppercase tracking-wide text-zinc-500">Why</span>
      <span className="whitespace-pre-wrap">{renderInline(text)}</span>
    </div>
  );
}
