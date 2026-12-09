"""Celery worker: background processing with Redis as broker.

Run with:  celery -A app.worker worker --loglevel=info --concurrency=2
"""
from __future__ import annotations

import time

from celery import Celery
from celery.signals import worker_ready

from . import db, state
from .config import REDIS_URL

celery_app = Celery("clipforge", broker=REDIS_URL)
celery_app.conf.update(
    task_acks_late=False,
    worker_prefetch_multiplier=1,
    task_ignore_result=True,
    broker_connection_retry_on_startup=True,
    worker_hijack_root_logger=False,
)

STALE_AFTER = 180  # seconds without a heartbeat before a "running" job is considered dead


def reap_stale_jobs() -> int:
    """Mark jobs as failed if their worker died mid-run (no heartbeat)."""
    n = 0
    for j in db.all_("SELECT id, started_at FROM jobs WHERE status = 'running'"):
        hb = state.get_state(j["id"]).get("heartbeat") or j["started_at"] or 0
        if time.time() - hb > STALE_AFTER:
            msg = "Processing stopped unexpectedly (worker restarted). Please start it again."
            db.update("jobs", j["id"], {"status": "failed", "error": msg, "finished_at": db.now()})
            db.release_regen_clips(j["id"])
            state.set_state(j["id"], status="failed", error=msg)
            state.log(j["id"], msg, "error")
            n += 1
    return n


@worker_ready.connect
def _on_ready(**_):
    db.init()
    reap_stale_jobs()


@celery_app.task(name="clipforge.run_job")
def run_job(job_id: str) -> None:
    from .services import pipeline

    db.init()
    pipeline.run(job_id)
