from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class UserSchema(BaseModel):
    id: str
    email: str
    name: str
    role: Literal["user", "support"]
    consent_152fz: bool
    created_at: str


class RegisterRequest(BaseModel):
    email: str = Field(min_length=4, max_length=200)
    password: str = Field(min_length=6, max_length=128)
    name: str = Field(min_length=2, max_length=120)
    consent_152fz: bool
    support_code: str | None = None


class LoginRequest(BaseModel):
    email: str = Field(min_length=4, max_length=200)
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserSchema


class QualityIssueSchema(BaseModel):
    code: str
    severity: Literal["warning", "error"]
    message: str
    recommendation: str


class ViewFrameSchema(BaseModel):
    step_index: int
    short_label: str
    yaw_deg: int
    tilt_deg: int
    url: str


class JobSchema(BaseModel):
    id: str
    item_id: str
    stage: str
    progress: int
    queue_position: int
    stage_label: str
    quality_preset: str = "standard"
    glb_url: str | None = None
    cutout_urls: list[str] = Field(default_factory=list)
    issues: list[QualityIssueSchema] = Field(default_factory=list)
    error_message: str | None = None
    updated_at: str


class JobSubmitResponse(BaseModel):
    item_id: str
    job: JobSchema


class ItemSchema(BaseModel):
    id: str
    user_id: str | None = None
    title: str
    note: str
    accent_hex: str
    source: str
    status: str
    glb_url: str | None = None
    cover_url: str | None = None
    views: list[ViewFrameSchema] = Field(default_factory=list)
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
    user_id: str | None = None
    user_email: str | None = None
    user_name: str | None = None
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
    cutout_engine: str
    reconstruction_engine: str
