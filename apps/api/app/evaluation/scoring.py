from __future__ import annotations

import json
import unicodedata
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from app.schemas import DimensionScore, EvidenceItem

WEIGHTS: dict[str, int] = {
    "core_skills": 30,
    "responsibility_direction": 20,
    "experience_depth": 20,
    "project_relevance": 15,
    "preferences": 10,
    "other_conditions": 5,
}


class EvidenceValidationError(ValueError):
    def __init__(self, feedback: str) -> None:
        super().__init__("证据引用无法在原输入或修正中定位")
        self.feedback = feedback


def _normalize(value: str) -> str:
    return "".join(unicodedata.normalize("NFKC", value).split()).casefold()


def validate_evidence(
    items: list[EvidenceItem],
    jd_text: str,
    profile: dict[str, Any],
    corrections: list[dict[str, Any]],
) -> None:
    sources = {
        "jd": _normalize(jd_text),
        "profile": _normalize(json.dumps(profile, ensure_ascii=False, default=str)),
        "correction": _normalize(json.dumps(corrections, ensure_ascii=False, default=str)),
    }
    failures: list[str] = []
    for item_index, item in enumerate(items):
        references = [item.jd_evidence]
        if item.profile_evidence is not None:
            references.append(item.profile_evidence)
        for reference in references:
            if _normalize(reference.quote) not in sources[reference.source_type]:
                failures.append(
                    f"evidence_items.{item_index}: source_type={reference.source_type}, "
                    f"source_path={reference.source_path}, quote={reference.quote!r}"
                )
    if failures:
        raise EvidenceValidationError(
            "以下非 unknown 证据引用无法定位，请仅使用输入中可逐字定位的短引用："
            + "; ".join(failures[:10])
        )


def calculate_scores(items: list[EvidenceItem]) -> dict[str, Any]:
    dimension_scores: list[DimensionScore] = []
    all_importance = sum(item.importance for item in items)
    known_importance = sum(item.importance for item in items if item.status != "unknown")
    reliability = sum(
        item.importance * (Decimal("0.5") if item.ambiguous else Decimal("1"))
        for item in items
        if item.status != "unknown"
    )
    for dimension, weight in WEIGHTS.items():
        dimension_items = [item for item in items if item.dimension == dimension]
        known = sum(item.importance for item in dimension_items if item.status != "unknown")
        matched = sum(item.importance for item in dimension_items if item.status == "matched")
        ratio = Decimal(matched) / Decimal(known) if known else Decimal("0.5")
        score = (Decimal(weight) * ratio).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        dimension_scores.append(
            DimensionScore(
                dimension=dimension,  # type: ignore[arg-type]
                weight=weight,
                score=score,
                known_weight=known,
                matched_weight=matched,
            )
        )
    total = sum((row.score for row in dimension_scores), Decimal(0)).quantize(
        Decimal("0.1"), rounding=ROUND_HALF_UP
    )
    coverage = (
        Decimal(known_importance) / Decimal(all_importance) if all_importance else Decimal(0)
    ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    confidence = (reliability / Decimal(all_importance) if all_importance else Decimal(0)).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    recommendation = "recommend" if total >= 75 else "caution" if total >= 55 else "skip"
    if coverage < Decimal("0.50") and recommendation == "recommend":
        recommendation = "caution"
    if coverage < Decimal("0.35"):
        recommendation = "caution"
    hard_conflicts = [item.requirement for item in items if item.status == "conflict"]
    nonnegotiable = any(item.status == "conflict" and item.hard_preference for item in items)
    if nonnegotiable:
        recommendation = "skip"
    elif hard_conflicts and recommendation == "recommend":
        recommendation = "caution"
    return {
        "dimension_scores": dimension_scores,
        "total_score": total,
        "evidence_coverage": coverage,
        "confidence": confidence,
        "recommendation": recommendation,
        "hard_conflicts": hard_conflicts,
        "gaps": [item.requirement for item in items if item.status == "missing"],
        "requested_information": [item.requirement for item in items if item.status == "unknown"],
    }
