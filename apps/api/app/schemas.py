from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class SourceKind(StrEnum):
    USER = "user"
    JD = "jd"
    CORRECTION = "correction"


class ProfileRole(APIModel):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    source: SourceKind = SourceKind.USER


class ProfileSkill(APIModel):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    status: Literal["possessed", "not_possessed"] = "possessed"
    years: Decimal | None = Field(default=None, ge=0, le=80)
    proficiency: Literal["beginner", "intermediate", "advanced", "expert"] | None = None
    evidence: str | None = Field(default=None, max_length=500)
    source: SourceKind = SourceKind.USER


class ProfileProject(APIModel):
    name: Annotated[str, Field(min_length=1, max_length=200)]
    description: str = Field(default="", max_length=2000)
    technologies: list[str] = Field(default_factory=list, max_length=50)
    source: SourceKind = SourceKind.USER


class ProfileEducation(APIModel):
    school: str = Field(default="", max_length=200)
    degree: str = Field(default="", max_length=100)
    major: str = Field(default="", max_length=200)
    source: SourceKind = SourceKind.USER


class PreferenceValue(APIModel):
    value: str | list[str] | Decimal | None = None
    strength: Literal["soft", "hard"] = "soft"
    source: SourceKind = SourceKind.USER


class ProfilePreferences(APIModel):
    locations: PreferenceValue | None = None
    salary_min: PreferenceValue | None = None
    work_mode: PreferenceValue | None = None
    role_preferences: PreferenceValue | None = None


class ProfileWrite(APIModel):
    target_roles: list[ProfileRole] = Field(
        default_factory=lambda: list[ProfileRole](), max_length=30
    )
    skills: list[ProfileSkill] = Field(default_factory=lambda: list[ProfileSkill](), max_length=200)
    total_years: Decimal | None = Field(default=None, ge=0, le=80)
    projects: list[ProfileProject] = Field(
        default_factory=lambda: list[ProfileProject](), max_length=100
    )
    education: list[ProfileEducation] = Field(
        default_factory=lambda: list[ProfileEducation](), max_length=20
    )
    preferences: ProfilePreferences = Field(default_factory=ProfilePreferences)
    field_sources: dict[str, str] = Field(default_factory=dict)


class ProfileRead(ProfileWrite):
    id: UUID
    version: int
    created_at: datetime
    updated_at: datetime


class EvidenceReference(APIModel):
    source_type: Literal["jd", "profile", "correction"]
    source_path: str = Field(max_length=300)
    quote: str = Field(max_length=500)


class ExtractedField(APIModel):
    value: Any | None = None
    status: Literal["extracted", "unknown"]
    evidence: list[EvidenceReference] = Field(default_factory=lambda: list[EvidenceReference]())

    @model_validator(mode="after")
    def evidence_matches_status(self) -> ExtractedField:
        if self.status == "unknown" and self.evidence:
            raise ValueError("unknown 字段不得伪造证据")
        if self.status == "extracted" and not self.evidence:
            raise ValueError("extracted 字段必须包含 JD 证据")
        return self


class ParsedJob(APIModel):
    title: ExtractedField
    company: ExtractedField
    location: ExtractedField
    salary: ExtractedField
    responsibilities: ExtractedField
    required_skills: ExtractedField
    preferred_skills: ExtractedField
    experience_requirement: ExtractedField
    education_requirement: ExtractedField
    risk_signals: ExtractedField


Dimension = Literal[
    "core_skills",
    "responsibility_direction",
    "experience_depth",
    "project_relevance",
    "preferences",
    "other_conditions",
]
EvidenceStatus = Literal["matched", "missing", "conflict", "unknown"]


class EvidenceItem(APIModel):
    requirement: str = Field(min_length=1, max_length=500)
    dimension: Dimension
    requirement_type: Literal["required", "preferred"]
    importance: Literal[1, 2]
    status: EvidenceStatus
    jd_evidence: EvidenceReference
    profile_evidence: EvidenceReference | None = None
    ambiguous: bool = False
    hard_preference: bool = False

    @model_validator(mode="after")
    def validate_support(self) -> EvidenceItem:
        if self.status == "matched" and self.profile_evidence is None:
            raise ValueError("matched 必须包含用户画像证据")
        if self.status in {"missing", "conflict"} and self.profile_evidence is None:
            raise ValueError(f"{self.status} 必须包含用户明确证据")
        return self


class JobAnalysisOutput(APIModel):
    parsed_job: ParsedJob
    evidence_items: list[EvidenceItem] = Field(min_length=1, max_length=100)
    reasons: list[str] = Field(default_factory=list, max_length=20)


class InterviewQuestion(APIModel):
    group: Literal["岗位理解", "技术能力", "项目经历", "差距准备"]
    question: str = Field(min_length=1, max_length=1000)
    requirement: str = Field(min_length=1, max_length=500)
    answer_guidance: str = Field(min_length=1, max_length=1500)
    evidence_available: bool


class InterviewPreparationOutput(APIModel):
    questions: list[InterviewQuestion] = Field(min_length=1, max_length=30)


class DimensionScore(APIModel):
    dimension: Dimension
    weight: int
    score: Decimal
    known_weight: int
    matched_weight: int


class EvaluationResultRead(APIModel):
    parsed_job: ParsedJob
    evidence_items: list[EvidenceItem]
    dimension_scores: list[DimensionScore]
    total_score: Decimal
    evidence_coverage: Decimal
    confidence: Decimal
    recommendation: Literal["recommend", "caution", "skip"]
    reasons: list[str]
    hard_conflicts: list[str]
    gaps: list[str]
    requested_information: list[str]
    interview_prep: list[InterviewQuestion]
    generated_at: datetime
    scoring_version: str = "match-v0.1"


class EvaluationCreate(APIModel):
    jd_text: str

    @field_validator("jd_text")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        return value.strip()


class EvaluationAccepted(APIModel):
    job_id: UUID
    position_id: UUID
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    deduplicated: bool = False


class EvaluationJobRead(APIModel):
    id: UUID
    position_id: UUID
    previous_job_id: UUID | None
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    progress_stage: str
    queued_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    queue_ms: int | None
    execution_ms: int | None
    retry_ms: int
    error_code: str | None
    error_summary: str | None
    prompt_version: str
    scoring_version: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    provider_requests: int
    estimated_cost_usd: Decimal | None
    result: EvaluationResultRead | None = None


class TrackingPatch(APIModel):
    application_status: (
        Literal[
            "saved",
            "planned",
            "applied",
            "chatting",
            "interviewing",
            "offered",
            "rejected",
            "withdrawn",
            "closed",
        ]
        | None
    ) = None
    interview_stage: str | None = Field(default=None, max_length=200)
    last_contact_at: datetime | None = None
    follow_up_at: datetime | None = None
    next_action: str | None = Field(default=None, max_length=2000)


class ArchiveRequest(APIModel):
    restore_to: Literal["saved", "applied", "interviewing", "offered", "rejected"] | None = None


class CorrectionCreate(APIModel):
    source_job_id: UUID
    target_path: str = Field(min_length=1, max_length=300)
    original_value: Any | None = None
    corrected_value: Any | None = None


class CorrectionRead(CorrectionCreate):
    id: UUID
    created_at: datetime


class PositionSummary(APIModel):
    list_scope: str = "unknown"
    application_stage: str | None = None
    archived_from_status: str | None = None
    latest_score: float | None = None
    recommendation: str | None = None
    id: UUID
    title: str | None
    company: str | None
    location: str | None
    application_status: str
    interview_stage: str | None
    follow_up_at: datetime | None
    next_action: str | None
    latest_succeeded_job_id: UUID | None
    created_at: datetime
    updated_at: datetime


class PositionList(APIModel):
    items: list[PositionSummary]
    total: int
    page: int
    page_size: int


class PositionDetail(PositionSummary):
    jd_text: str
    last_contact_at: datetime | None
    jobs: list[EvaluationJobRead]
    corrections: list[CorrectionRead]


class ProviderConfigRead(APIModel):
    provider: str
    model: str
    configured: bool
    using_fake: bool


class HealthRead(APIModel):
    status: Literal["ok", "not_ready"]
    automation_available: bool | None = None
    automation_reason: str | None = None
