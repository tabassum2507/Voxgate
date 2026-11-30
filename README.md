# Voxgate

A release gate for voice AI agents. Voxgate runs test calls against a Hinglish candidate-screening voice agent, scores each call on quality, safety, latency and cost, and returns **SHIP**, **REVIEW** or **BLOCK**.

Unlike transcript-only judges, Voxgate also checks the audio: reply delays, dead air, long monologues and speech-to-text mishearing.

Built entirely on free tools: Gemini free tier (or Ollama), faster-whisper and Piper.

> Work in progress (v0). Setup and usage instructions coming soon.
