"""Read-only HTTP API over the runs, for the dashboard.

    uvicorn api.main:app --reload --port 8000

GET /runs                               runs with decision, agent_version, date
GET /runs/{run_id}                      category scores, reasons, calls
GET /runs/{run_id}/calls/{case_id}      turns, scores, judge reasons
GET /runs/{run_id}/calls/{case_id}/audio   the call.wav
GET /runs/{run_id}/finding              finding.md as {"markdown": ...}
GET /compare?a=<run>&b=<run>            category scores of b minus a
GET /catalog                            test cases, personas, dimensions, thresholds, prompt versions
POST /cases, PUT /cases/{case_id}       create / update a test case in cases/cases.yaml
                                        (local dev only: this API is never deployed; set
                                        VOXGATE_READONLY=1 to turn editing off)

run ids may also be `latest` or `latest:<agent_version>`. Nothing here calls the
agent or the judge.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from agent.config import load_config, resolve
from api import data
from cases.edit import save_case
from cases.schema import CaseError
from voxgate.run_ids import resolve_run_id

RUNS_DIR: Path = resolve(load_config()["paths"]["runs_dir"])
EDITS_ALLOWED = os.environ.get("VOXGATE_READONLY") != "1"

app = FastAPI(title="Voxgate API", description="Read-only results of Voxgate runs.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST", "PUT"],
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


@app.get("/runs/{run_id}/report.md")
def get_report(run_id: str) -> FileResponse:
    try:
        path = data.report_path(RUNS_DIR, _run_id(run_id))
    except data.NotFound as e:
        raise HTTPException(404, str(e)) from e
    return FileResponse(path, media_type="text/markdown", filename=f"voxgate-release-{run_id}.md")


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


@app.get("/catalog")
def get_catalog() -> dict[str, Any]:
    return data.catalog(edits_allowed=EDITS_ALLOWED)


@app.post("/cases")
def create_case(entry: dict[str, Any] = Body(...)) -> dict[str, Any]:
    return _save(entry, None)


@app.put("/cases/{case_id}")
def update_case(case_id: str, entry: dict[str, Any] = Body(...)) -> dict[str, Any]:
    return _save(entry, case_id)


def _save(entry: dict[str, Any], replace_id: str | None) -> dict[str, Any]:
    if not EDITS_ALLOWED:
        raise HTTPException(403, "Editing is off (VOXGATE_READONLY=1). Edit cases/cases.yaml locally.")
    try:
        case = save_case(entry, replace_id)
    except CaseError as e:
        raise HTTPException(422, str(e)) from e
    except KeyError as e:
        raise HTTPException(404, str(e)) from e
    return {"saved": case.id, "catalog": data.catalog(edits_allowed=True)}
