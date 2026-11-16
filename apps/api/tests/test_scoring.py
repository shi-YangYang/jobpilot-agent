from __future__ import annotations

from decimal import Decimal

import pytest

from app.evaluation.scoring import calculate_scores, validate_evidence
from app.schemas import EvidenceItem, EvidenceReference


def item(status: str, *, hard: bool = False, ambiguous: bool = False) -> EvidenceItem:
    profile = None
    if status != "unknown":
        profile = EvidenceReference(source_type="profile", source_path="skills", quote="Python")
    return EvidenceItem(
        requirement="Python",
        dimension="core_skills",
        requirement_type="required",
        importance=2,
        status=status,  # type: ignore[arg-type]
        jd_evidence=EvidenceReference(source_type="jd", source_path="skills", quote="Python"),
        profile_evidence=profile,
        hard_preference=hard,
        ambiguous=ambiguous,
    )


def test_unknown_is_neutral_but_reduces_coverage() -> None:
    result = calculate_scores([item("unknown")])
    assert result["dimension_scores"][0].score == Decimal("15.0")
    assert result["evidence_coverage"] == Decimal("0.00")
    assert result["confidence"] == Decimal("0.00")
    assert result["recommendation"] == "caution"


def test_hard_conflict_overrides_score() -> None:
    rows = [item("matched") for _ in range(4)]
    conflict = EvidenceItem(
        requirement="北京线下",
        dimension="preferences",
        requirement_type="required",
        importance=2,
        status="conflict",
        jd_evidence=EvidenceReference(source_type="jd", source_path="location", quote="北京线下"),
        profile_evidence=EvidenceReference(
            source_type="profile", source_path="preferences.locations", quote="上海"
        ),
        hard_preference=True,
    )
    result = calculate_scores([*rows, conflict])
    assert result["recommendation"] == "skip"
    assert result["hard_conflicts"] == ["北京线下"]


def test_nonnegotiable_conflict_overrides_low_coverage_guard() -> None:
    conflict = EvidenceItem(
        requirement="北京线下",
        dimension="preferences",
        requirement_type="required",
        importance=2,
        status="conflict",
        jd_evidence=EvidenceReference(source_type="jd", source_path="location", quote="北京线下"),
        profile_evidence=EvidenceReference(
            source_type="profile", source_path="preferences.locations", quote="上海"
        ),
        hard_preference=True,
    )

    result = calculate_scores([conflict, *[item("unknown") for _ in range(8)]])

    assert result["evidence_coverage"] < Decimal("0.35")
    assert result["recommendation"] == "skip"


def test_evidence_quotes_must_be_locatable() -> None:
    valid = item("matched")
    validate_evidence([valid], "岗位要求：Python", {"skills": ["Python"]}, [])
    invalid = valid.model_copy(
        update={
            "jd_evidence": EvidenceReference(
                source_type="jd", source_path="skills", quote="不存在的技能"
            )
        }
    )

    with pytest.raises(ValueError, match="无法在原输入"):
        validate_evidence([invalid], "岗位要求：Python", {"skills": ["Python"]}, [])
