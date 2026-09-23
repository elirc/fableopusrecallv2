# Content authoring rules

Single source of truth for anyone (human or agent) writing seed cards. The Zod schema in `src/lib/cards/schema.ts` enforces the structural rules; `pnpm test` fails on any invalid file.

## File
- Path: `content/seed/<trackSortOrder>-<track-slug>__<module-slug>__<lesson-slug>.json`, one lesson per file.
- Shape: `{ track{slug,title,description,sortOrder}, module{slug,title,sortOrder}, lesson{slug,title,sortOrder}, cards[] }`.
- Track metadata must match the other files of that track byte for byte (copy it from an existing file).

## Card
- `type` ∈ `basic | mcq | cloze`. `prompt` and `explanation` non-empty. `answer` non-empty for basic/cloze and **omitted** for mcq.
- `tags`: lowercase, ≤ 8, 2–5 is typical. `difficulty`: 1 definitional, 2 applied, 3 subtle/edge case.
- **mcq**: exactly 4 `choices`, all distinct, `answerIndex` 0–3. Distractors must be plausible to someone who half-knows the topic. Spread the correct index across 0–3 within a lesson.
- **cloze**: `code` contains one or more `____` (exactly four underscores). `answer` lists blank values in order separated by ` | `. `language` ∈ `js ts sql bash http json jsx tsx`. `prompt` is the instruction ("Fill the blank so…").
- Explanation: 1–3 sentences that teach the *why*, not a restatement of the answer. Cite a file path when the card is about this codebase.
- Factually correct as of 2026: Node 22+, TS 5.x, React 19, Next 15, Postgres 16/17, MySQL 8.x, Redis 7, Express 5, Fastify 5, pnpm 9/10, Git 2.4x, Docker 27+.
- One defensible answer. No trick questions, no "all of the above", no opinions presented as facts.
- Where a card asserts runtime behaviour (what gets logged, in what order), execute the snippet under Node 24 before committing the card.

## Lesson
- 12–14 cards. Mix ≈ 50% basic / 30% mcq / 20% cloze. Difficulty ≈ 40% / 40% / 20%.
- Cover the concept from definition → application → edge case. Avoid overlap with sibling lessons (read them first).

## Validate before reporting
```bash
node -e '
const fs=require("fs");const pre=process.argv[1]||"";let total=0,bad=0;
for(const f of fs.readdirSync("content/seed")){if(!f.startsWith(pre))continue;const j=JSON.parse(fs.readFileSync("content/seed/"+f,"utf8"));
for(const c of j.cards){total++;
 if(c.type==="mcq"&&(c.choices.length!==4||new Set(c.choices.map(s=>s.trim())).size!==4||c.answerIndex<0||c.answerIndex>3||c.answer)){bad++;console.log("MCQ bad",f,c.prompt)}
 if(c.type==="cloze"){const n=(c.code.match(/____/g)||[]).length;const m=c.answer.split(" | ").length;if(n===0||n!==m||!["js","ts","sql","bash","http","json","jsx","tsx"].includes(c.language)){bad++;console.log("CLOZE bad",f,n,m,c.language,c.prompt)}}
 if(![1,2,3].includes(c.difficulty)||!c.prompt||!c.explanation||(c.type!=="mcq"&&!c.answer)){bad++;console.log("FIELD bad",f,c.prompt)}
 if(!Array.isArray(c.tags)||c.tags.some(t=>t!==t.toLowerCase())||c.tags.length>8){bad++;console.log("TAG bad",f,c.prompt)}}}
console.log("total",total,"bad",bad);' <file-prefix>
```
Then `pnpm test` (runs the real Zod schema over every file).
