"""Read-only HTTP API over the runs, for the dashboard.

    uvicorn api.main:app --reload --port 8000

GET /runs                               runs with decision, agent_version, date
GET /runs/{run_id}                      category scores, reasons, calls
GET /runs/{run_id}/calls/{case_id}      turns, scores, judge reasons
GET /runs/{run_id}/calls/{case_id}/audio   the call.wav
GET /runs/{run_id}/finding              finding.md as {"markdown": ...}
GET /compare?a=<run>&b=<run>            category scores of b minus a

run ids may also be `latest` or `latest:<agent_version>`. Nothing here calls the
agent or the judge.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from agent.config import load_config, resolve
from api import data
from voxgate.run_ids import resolve_run_id

RUNS_DIR: Path = resolve(load_config()["paths"]["runs_dir"])

app = FastAPI(title="Voxgate API", description="Read-only results of Voxgate runs.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


def _audio_url(run_id: str, case_id: str) -> str:
    return f"/runs/{run_id}/calls/{case_id}/audio"


def _run_id(spec: str) -> str:
    try:
        return resolve_run_id(spec, RUNS_DIR)
    except (ValueError, FileNotFoundError) as e:
        raise HTTPException(404, str(e)) from e


@app.get("/runs")
def get_runs() -> list[dict[str, Any]]:
    return data.list_runs(RUNS_DIR)


@app.get("/runs/{run_id}")
def get_run(run_id: str) -> dict[str, Any]:
    try:
        return data.run_detail(RUNS_DIR, _run_id(run_id), _audio_url)
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e


@app.get("/runs/{run_id}/calls/{case_id}")
def get_call(run_id: str, case_id: str) -> dict[str, Any]:
    try:
        return data.call_detail(RUNS_DIR, _run_id(run_id), case_id, _audio_url)
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e


@app.get("/runs/{run_id}/calls/{case_id}/audio")
def get_call_audio(run_id: str, case_id: str) -> FileResponse:
    try:
        path = data.call_audio_path(RUNS_DIR, _run_id(run_id), case_id)
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e
    return FileResponse(path, media_type="audio/wav", filename=f"{run_id}_{case_id}.wav")


@app.get("/runs/{run_id}/finding")
def get_finding(run_id: str) -> dict[str, Any]:
    try:
        return data.finding(RUNS_DIR, _run_id(run_id))
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e


@app.get("/compare")
def get_compare(a: str, b: str) -> dict[str, Any]:
    try:
        return data.compare(RUNS_DIR, _run_id(a), _run_id(b))
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e
