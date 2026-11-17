"""Single source of truth for product scopes and legacy application stages."""

from typing import Literal

from sqlalchemy import func
from sqlalchemy.sql.elements import ColumnElement

from app.models import Position

Scope = Literal["favorites", "applications", "archived", "unknown"]
Stage = Literal["applied", "interviewing", "offered", "rejected"]
STAGES = {
    "applied": ("applied", "chatting"),
    "interviewing": ("interviewing",),
    "offered": ("offered", "offer", "onboarding", "hired"),
    "rejected": ("rejected",),
}
FAVORITES = ("saved", "planned")
ARCHIVED = ("withdrawn", "closed")
APPLICATIONS = tuple(value for group in STAGES.values() for value in group)
KNOWN = FAVORITES + ARCHIVED + APPLICATIONS


def classification(value: str) -> tuple[str, str | None]:
    if value in FAVORITES:
        return "favorites", None
    if value in ARCHIVED:
        return "archived", None
    for stage, values in STAGES.items():
        if value in values:
            return "applications", stage
    return "unknown", None


def filters(scope: str | None, stage: str | None, query: str | None) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if scope == "favorites":
        conditions.append(Position.application_status.in_(FAVORITES))
    elif scope == "applications":
        conditions.append(Position.application_status.in_(APPLICATIONS))
    elif scope == "archived":
        conditions.append(Position.application_status.in_(ARCHIVED))
    elif scope == "unknown":
        conditions.append(Position.application_status.not_in(KNOWN))
    if stage:
        conditions.append(Position.application_status.in_(STAGES[stage]))
    if query and query.strip():
        pattern = "%" + query.strip().replace("%", "\\%").replace("_", "\\_") + "%"
        conditions.append(Position.title.ilike(pattern) | Position.company.ilike(pattern))
    return conditions


def historical_status():
    # Archiving must not erase a recorded application or offer.
    return func.coalesce(Position.archived_from_status, Position.application_status)
