from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class QualityIssueSchema(BaseModel):
    code: str
    severity: Literal["warning", "error"]
    message: str
    recommendation: str


class JobSchema(BaseModel):
    id: str
    item_id: str
    stage: str
    progress: int
    queue_position: int
    stage_label: str
    glb_url: str | None = None
    issues: list[QualityIssueSchema] = Field(default_factory=list)
    error_message: str | None = None
    updated_at: str


class JobSubmitResponse(BaseModel):
    item_id: str
    job: JobSchema


class ItemSchema(BaseModel):
    id: str
    title: str
    note: str
    accent_hex: str
    source: str
    status: str
    glb_url: str | None = None
    cover_url: str | None = None
    job_id: str | None = None
    quality_issues: list[QualityIssueSchema] = Field(default_factory=list)
    created_at: str
    updated_at: str


class ItemPatchRequest(BaseModel):
    title: str | None = None
    note: str | None = None
    accent_hex: str | None = None


class SupportTicketCreateRequest(BaseModel):
    subject: str = Field(min_length=1, max_length=200)
    category: Literal["capture_quality", "reconstruction_error", "viewer_vr", "other"]
    message: str = Field(min_length=1, max_length=4000)
    item_id: str | None = None
    item_title: str | None = None


class SupportTicketPatchRequest(BaseModel):
    status: Literal["open", "in_progress", "resolved"] | None = None
    response: str | None = None


class SupportTicketSchema(BaseModel):
    id: str
    subject: str
    category: str
    message: str
    item_id: str | None = None
    item_title: str | None = None
    status: str
    response: str | None = None
    created_at: str
    updated_at: str


class HealthResponse(BaseModel):
    status: str
    single_worker: bool
    queue_length: int
    active_job_id: str | None
    pipeline_mode: str
    gpu_available: bool
