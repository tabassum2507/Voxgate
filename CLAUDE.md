# Voxgate AI
Voxgate is a release gate for voice AI agents. It runs a set of test calls against a Hinglish (Hindi + English) candidate-screening voice agent, scores each call on 4 categories (quality, safety, latency, cost), and returns SHIP, REVIEW or BLOCK.

Key idea: transcript-only LLM judges miss voice-specific failures (reply delays, dead air, long monologues, speech-to-text mishearing). Voxgate checks the audio as well as the words.

Rules:
- 100% free: Gemini API free tier (default) or Ollama (fallback), faster-whisper for STT, Piper for TTS. No paid APIs, no Vapi, no Twilio.
- Python 3.11, type hints, small functions, one module per file.
- All settings in config.yaml; secrets only in .env (never commit .env).
- Every LLM call goes through agent/llm.py so the model can be switched in one place.
- Respect free-tier rate limits: retry with backoff, and a delay between calls set in config.
- Write a short pytest test for each module.
- Keep it simple: this is a v0 portfolio project, not production software.

Stages: 1 Subject (agent + 20 cases), 2 Instrument (runner + evaluators), 3 Verdict (gate, dashboard, CI).
