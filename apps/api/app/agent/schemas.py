from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

SearchText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchScope(StrictModel):
    keywords: list[SearchText] = Field(min_length=1, max_length=5)
    city: SearchText
    salary_min: int | None = Field(default=None, ge=0)
    salary_max: int | None = Field(default=None, ge=0)
    excluded_companies: list[SearchText] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def salary_range(self) -> SearchScope:
        if (
            self.salary_min is not None
            and self.salary_max is not None
            and self.salary_min > self.salary_max
        ):
            raise ValueError("最低薪资不能高于最高薪资")
        return self


class Decision(StrictModel):
    action: Literal[
        "answer",
        "read_progress",
        "read_profile",
        "find_positions",
        "search",
        "evaluate",
        "read_activity",
        "suggest_contact",
        "suggest_reply",
        "suggest_followup",
        "propose_plan",
        "wait",
        "complete",
    ]
    summary: str = Field(min_length=1, max_length=500)
    turn_intent: Literal["discuss", "results", "change", "execute"] = "discuss"
    reply: str | None = Field(default=None, max_length=12000)
    scope: SearchScope | None = None
    position_id: UUID | None = None
    question: str | None = Field(default=None, max_length=500)


class GoalWrite(StrictModel):
    text: str = Field(min_length=2, max_length=4000)


class FeedbackWrite(StrictModel):
    text: str = Field(min_length=1, max_length=1000)
    position_id: UUID | None = None


class ConfirmPlan(StrictModel):
    version: int
    search_authorized: bool
    risk_acknowledged: bool


class GoalCommand(StrictModel):
    command: Literal["pause", "resume", "complete"]


class GoalRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    text: str
    title: str = ""
    chat_enabled: bool = False
    status: str
    version: int
    plan: dict[str, Any]
    feedback: list[dict[str, Any]]
    observations: list[dict[str, Any]]
    position_ids: list[str]
    summary: str
    waiting_reason: str | None
    search_authorized: bool
    mode: str = "demo"


class ChatWrite(StrictModel):
    request_id: UUID
    text: str = Field(min_length=1, max_length=4000)
    intent: Literal["search", "analyze", "progress", "conditions"] | None = None
    position_id: UUID | None = None


class ChatRename(StrictModel):
    title: str = Field(min_length=1, max_length=80)


class ChatMessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    sequence: int
    role: str
    body: str
    intent: str | None
    position_id: UUID | None
    context_valid: bool
    created_at: datetime
