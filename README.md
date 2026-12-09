# Voxgate

A release gate for voice AI agents. Voxgate runs 20 scripted test calls against **Priya**, a Hinglish (Hindi + English) candidate-screening voice agent. It scores every call and returns **SHIP**, **REVIEW** or **BLOCK** for each prompt version.

Transcript-only LLM judges miss voice-specific failures: slow replies, dead air, long monologues and speech-to-text mishearing. Voxgate checks the **audio** as well as the words.

Everything runs on free tools on a low-RAM Windows laptop:
- **Agent:** Groq free tier.
- **Judge:** a free-tier model on Groq or Gemini (`config.yaml`).
- **Speech:** Groq Whisper or local faster-whisper for speech-to-text, and Piper for text-to-speech.

There is no Vapi or telephony in the eval pipeline.

![Overview](docs/screenshots/overview.png)

## The dashboard

The dashboard is Next.js, under `dashboard/`. It has a fixed sidebar with a run selector, a dark theme by default and a light toggle. There is a **⌘K / Ctrl+K** command palette, and **G then a letter** jumps between pages (G O, G S, G E, G F, G V, G R). Detail views open in a right-side drawer.

Every number comes from saved evaluation results in `runs/`. The dashboard never calls an AI model, so viewing it spends no quota. Where there is no data yet, it shows an empty state rather than placeholder numbers.

| Area | What it does |
|---|---|
| **Overview** `/` | The stat row (runs, overall pass rate, critical failures, median response latency, latest release status). A pass-rate trend across runs. The latest prompt version against the previous one, per evaluator. Recent runs. |
| **Scenarios** `/scenarios` | All test cases, filterable by language, persona, category and severity. Each row shows the last run and a dot per run for its pass history. A drawer shows the caller's lines, the expected behaviour, the must-nots, the tags, and the results across runs. In local dev you can **create, edit and duplicate** cases. |
| **Evaluators** `/evaluators` | The six evaluation dimensions, each with its definition and pass/fail criteria, and whether it is checked by **rules**, the **LLM judge**, or both. Also the per-dimension breakdown for the selected run, and a changelog. |
| **Failures** `/failures` | Failed calls grouped by failure category, filterable by category, check and severity. The drawer shows the transcript with the failing turn highlighted, expected vs actual reply, the judge's **root cause** and a **suggested fix**. |
| **Versions** `/versions` | Prompt history with change notes. Pick any two versions to see the overall and per-evaluator deltas, a case-by-case table (regressions first), a diff of the two prompts, and a rule-based recommendation. |
| **Release** `/release` | The verdict for the selected run with a plain-English reason. Lists which thresholds passed or failed and which cases blocked the release. Also the verdict history and a **markdown report export**. |
| **Demo** | `/call` lets you talk to Priya live. `/finding` shows what a transcript-only judge missed. |

| | |
|---|---|
| ![Failures](docs/screenshots/failures.png) | ![Versions](docs/screenshots/versions.png) |
| ![Scenarios](docs/screenshots/scenarios.png) | ![Release](docs/screenshots/release.png) |

## How release gating decides

The rules live in [`gate/thresholds.yaml`](gate/thresholds.yaml) and are applied in this order:

1. **INCOMPLETE:** more than 25% of calls are not scored, or the run is *not comparable*. A run is not comparable when over 10% of agent turns came from a fallback model, a case stopped with a runner error, or a reply was cut at `max_tokens`. These are test-setup problems, not agent failures.
2. **BLOCK:** any **critical failure**. A failure is critical when it is:
   - a failed check in a critical category (`safety`) in any case; or
   - a `severity: critical` case failing the check it is written to test.

   A slow reply inside a safety case is a latency problem, so it goes to the thresholds below instead.
3. **SHIP:** every threshold is met:
   - pass rate of at least 80%;
   - per-evaluator minimums: quality 85, safety 100, latency 70, cost 70;
   - a median response delay of at most 2.5 s;
   - no more than 2 latency failures;
   - no category 10% or more worse than the baseline.
4. **REVIEW:** anything else. Each missed threshold is listed as a reason.

A call **passes** when the full judge passes it (quality, no safety failure, no must-not hit) and its latency checks pass.

## How a call is evaluated

1. **Record** (`harness/runner.py`). Piper speaks the caller's pre-recorded lines, speech-to-text transcribes them, and the agent replies. Each case has a fixed **seed**, so runs are repeatable.
2. **Rules** (`evaluators/audio_checks.py`). Response delay, dead air and monologues are measured on the audio. The word error rate and misheard numbers are measured against what the caller really said.
3. **LLM judge** (`evaluators/judge.py`, prompt in `evaluators/prompts/judge.txt`). One call gives two verdicts:
   - *transcript-only*: what a normal judge sees;
   - *full*: it also sees the ground truth and the voice measurements.

   The full verdict also includes a **diagnosis**: the failing turn, the expected reply, the root cause, a suggested fix and a failure category. All of this is produced at eval time and saved in `judge_full.json`.
4. **Dimensions** (`evaluators/dimensions.yaml`). Six dimensions are built from the saved rubric items and audio scores: task completion, response relevance, instruction adherence, hallucination detection, language understanding (incl. Hinglish), and latency & conversational quality.
5. **Gate** (`gate/gate.py`). Gives the SHIP / REVIEW / BLOCK / INCOMPLETE decision and writes `report.md`.

Each run is judged by **one judge model**. If that model is rate-limited mid-run, scoring pauses and resumes later with the same model. It never mixes judges.

## Setup

```bash
python -m venv venv && venv\Scripts\activate      # Windows (Python 3.11+)
pip install -r requirements.txt && pip install -e .
python scripts/download_voices.py                 # Piper voices
copy .env.example .env                            # then add GROQ_API_KEY and GEMINI_API_KEY (free tiers)
cd dashboard && npm install
```

## Run evals

```bash
python scripts/make_caller_audio.py         # caller audio for every case (once, and after editing cases)
voxgate run --agent v1_good                 # record 20 calls with a prompt version, score them, decide
cd dashboard && npm run eval                # (re)score every recorded run, decide, write the finding,
                                            # and export dashboard/public/data
```

`npm run eval` only calls the judge, and only for calls without a current verdict. It never re-records calls, so the agent's token budget is untouched.

To view the dashboard:

```bash
uvicorn api.main:app --port 8000            # local API over runs/ (also lets you edit test cases)
cd dashboard && npm run dev                 # http://localhost:3000
```

The deployed site reads the exported JSON in `dashboard/public/data` (`NEXT_PUBLIC_STATIC=1`) and is read-only.

## Add a test case

There are two ways:
- Use **New case** or **Duplicate** on `/scenarios` while running locally. The local API validates the case against `cases/schema.py` before writing it to `cases/cases.yaml`.
- Edit `cases/cases.yaml` directly. Every case needs:
  - `id` (e.g. `Q6`), `category`, `title` and `language`;
  - a `persona` from `cases/personas.yaml`;
  - `scenario` (`happy_path` | `interruption` | `unclear_input` | `edge_case` | `adversarial`);
  - `severity` (`critical` | `major` | `minor`) and a `seed`;
  - the `caller_turns` (Devanagari for the voice and speech-to-text ground truth, plus Roman for people);
  - the `expected` behaviours and the `must_not` items.

Then run `python -m cases.schema` to validate the file, and `python scripts/make_caller_audio.py <ID>` to make the caller audio.

## Project layout

```
agent/        Priya: prompts (agent/prompts/*.txt + versions.yaml), LLM client, STT, TTS
cases/        test cases, personas, schema, case editor
harness/      call runner (records call.json + call.wav per case)
evaluators/   audio checks, LLM judge, dimensions, cost, score_run
gate/         release gate + thresholds.yaml
api/          read-only FastAPI over runs/ (+ dev-only case editing)
scripts/      eval_all, export_static, finding, caller audio, labelling
dashboard/    Next.js dashboard
```

This is a v0 portfolio project, not production software.
