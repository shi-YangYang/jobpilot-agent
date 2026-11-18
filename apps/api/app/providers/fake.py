from __future__ import annotations

import json
import re
from decimal import Decimal
from typing import Any, cast

from pydantic import BaseModel

from app.automation.schemas import ClaimReference, InboundIntent, InterviewCandidate
from app.providers.base import ProviderFailure, ProviderResult, SchemaT, Usage
from app.schemas import (
    EvidenceItem,
    EvidenceReference,
    ExtractedField,
    InterviewPreparationOutput,
    InterviewQuestion,
    JobAnalysisOutput,
    ParsedJob,
)


def _unknown() -> ExtractedField:
    return ExtractedField(value=None, status="unknown", evidence=[])


def _extracted(value: Any, quote: str, path: str) -> ExtractedField:
    return ExtractedField(
        value=value,
        status="extracted",
        evidence=[EvidenceReference(source_type="jd", source_path=path, quote=quote)],
    )


class FakeProvider:
    """Deterministic provider used for demos and every automated test."""

    name = "fake"
    model = "jobpilot-fake-v0.1"

    def __init__(self) -> None:
        self._failed_once: set[str] = set()

    async def generate(
        self,
        *,
        schema: type[SchemaT],
        system_prompt: str,
        payload: dict[str, Any],
        remaining_input_tokens: int,
        remaining_output_tokens: int,
        remaining_requests: int,
    ) -> ProviderResult[SchemaT]:
        del system_prompt
        if remaining_requests <= 0:
            raise ProviderFailure("request_budget_exceeded", "模型请求次数超过预算")
        jd_text = str(payload.get("jd_text", ""))
        if "[FAKE_FAIL_ONCE]" in jd_text and jd_text not in self._failed_once:
            self._failed_once.add(jd_text)
            raise ProviderFailure(
                "provider_unavailable",
                "合成 Provider 暂时不可用，请重试。",
                retryable=True,
                usage=Usage(requests=1, request_id="fake-failed-request"),
            )
        if schema.__name__ == "Decision":
            from app.agent.demo import demo_decision
            value: BaseModel = demo_decision(payload)
        elif schema is JobAnalysisOutput:
            value = self._analyze(payload)
        elif schema is InterviewPreparationOutput:
            value = self._interview(payload)
        elif schema is InboundIntent:
            value = self._inbound_intent(payload)
        elif schema is InterviewCandidate:
            value = self._interview_candidate(payload)
        else:
            raise TypeError(f"FakeProvider 不支持 Schema: {schema.__name__}")
        serialized = json.dumps(payload, ensure_ascii=False)
        output = value.model_dump_json()
        usage = Usage(
            input_tokens=max(1, len(serialized) // 4),
            output_tokens=max(1, len(output) // 4),
            requests=1,
            request_id="fake-request",
        )
        if usage.input_tokens > remaining_input_tokens:
            raise ProviderFailure(
                "input_budget_exceeded", "模型输入 Token 超过预算", usage=Usage(requests=1)
            )
        if usage.output_tokens > remaining_output_tokens:
            raise ProviderFailure(
                "output_budget_exceeded", "模型输出 Token 超过预算", usage=Usage(requests=1)
            )
        return ProviderResult(value=cast(SchemaT, value), usage=usage)

    def _inbound_intent(self, payload: dict[str, Any]) -> InboundIntent:
        body = str(payload.get("body", ""))
        lowered = body.casefold()
        sensitive: list[str] = []
        for category, signals in {
            "salary": ("薪资", "工资", "package"),
            "personal_information": ("微信", "手机号", "电话", "住址", "身份证"),
            "attachment": ("简历", "作品集", "附件"),
            "offer": ("offer", "录用"),
            "rejection": ("拒绝", "不合适"),
            "onboarding": ("入职",),
            "departure_reason": ("离职原因",),
            "non_compete": ("竞业",),
            "scam": ("转账", "押金", "培训费"),
        }.items():
            if any(signal in lowered for signal in signals):
                sensitive.append(category)
        if any(signal in lowered for signal in ("面试", "改期", "取消面试")):
            intent = "interview"
        elif any(signal in lowered for signal in ("地点", "城市", "location")):
            intent = "location"
        elif "薪资" in lowered or "工资" in lowered:
            intent = "salary"
        elif any(signal in lowered for signal in ("技术栈", "技能")):
            intent = "tech_stack"
        elif any(signal in lowered for signal in ("完整 jd", "职位描述", "岗位描述")):
            intent = "request_jd"
        elif any(signal in lowered for signal in ("流程", "几轮")):
            intent = "recruiting_process"
        elif any(signal in lowered for signal in ("收到", "好的", "谢谢")):
            intent = "received"
        elif any(signal in lowered for signal in ("你好", "您好")):
            intent = "greeting"
        elif "简历" in lowered or "作品集" in lowered:
            intent = "attachment"
        else:
            return InboundIntent(intent="unknown", confidence=Decimal("0.2"))
        proposed_reply: str | None = None
        claims: list[ClaimReference] = []
        if intent == "location" and not sensitive:
            profile = cast(dict[str, Any], payload.get("profile", {}))
            preferences = cast(dict[str, Any], profile.get("preferences", {}))
            locations = cast(dict[str, Any], preferences.get("locations") or {})
            values = locations.get("value")
            if isinstance(values, list) and values and isinstance(values[0], str):
                proposed_reply = f"我的地点偏好是{values[0]}。"
                claims = [
                    ClaimReference(
                        text=values[0],
                        source_path="preferences.locations.value",
                    )
                ]
        return InboundIntent(
            intent=cast(Any, intent),
            confidence=Decimal("0.55") if "大概" in body else Decimal("0.96"),
            sensitive_categories=sensitive,
            proposed_reply=proposed_reply,
            claims=claims,
        )

    def _interview_candidate(self, payload: dict[str, Any]) -> InterviewCandidate:
        body = str(payload.get("body", ""))
        action = "cancel" if "取消" in body else "change" if "改期" in body else "create"
        candidates = re.findall(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})", body)
        link = re.search(r"https://[^\s]+", body)
        return InterviewCandidate(
            raw_time_expression=body[:500],
            utc_candidates=candidates,
            timezone="Asia/Shanghai" if candidates else None,
            timezone_certain=bool(candidates),
            meeting_link=link.group(0) if link else None,
            action=cast(Any, action),
        )

    def _analyze(self, payload: dict[str, Any]) -> JobAnalysisOutput:
        jd = str(payload["jd_text"])
        profile = cast(dict[str, Any], payload.get("profile", {}))
        lines = [line.strip() for line in jd.splitlines() if line.strip()]
        first = lines[0]

        def labeled(prefixes: tuple[str, ...]) -> tuple[str, str] | None:
            for line in lines:
                lowered = line.lower()
                for prefix in prefixes:
                    if lowered.startswith(prefix.lower()):
                        return line.split(":", 1)[-1].split("：", 1)[-1].strip(), line
            return None

        company_match = labeled(("公司:", "公司：", "company:"))
        location_match = labeled(("地点:", "地点：", "location:"))
        salary_match = labeled(("薪资:", "薪资：", "salary:"))
        title_match = labeled(("岗位:", "岗位：", "职位:", "职位：", "title:"))
        title = (
            _extracted(title_match[0], title_match[1], "jd.title")
            if title_match
            else _extracted(first, first, "jd.title")
        )
        company = (
            _extracted(company_match[0], company_match[1], "jd.company")
            if company_match
            else _unknown()
        )
        location = (
            _extracted(location_match[0], location_match[1], "jd.location")
            if location_match
            else _unknown()
        )
        salary = (
            _extracted(salary_match[0], salary_match[1], "jd.salary")
            if salary_match
            else _unknown()
        )

        known_skills = [
            "Python",
            "Java",
            "JavaScript",
            "TypeScript",
            "Vue",
            "React",
            "FastAPI",
            "Django",
            "Spring",
            "PostgreSQL",
            "MySQL",
            "Redis",
            "Docker",
            "Kubernetes",
            "LangGraph",
            "PyTorch",
            "TensorFlow",
            "LLM",
            "RAG",
            "Git",
        ]
        jd_skills = [skill for skill in known_skills if skill.casefold() in jd.casefold()]
        responsibilities_quote = next(
            (
                line
                for line in lines
                if any(key in line for key in ("负责", "职责", "开发", "建设"))
            ),
            first,
        )
        responsibilities = _extracted(
            [responsibilities_quote], responsibilities_quote, "jd.responsibilities"
        )
        required_skills = (
            _extracted(
                jd_skills,
                next(
                    line
                    for line in lines
                    if any(s.casefold() in line.casefold() for s in jd_skills)
                ),
                "jd.required_skills",
            )
            if jd_skills
            else _unknown()
        )
        preferred_lines = [line for line in lines if "加分" in line or "优先" in line]
        preferred_skills = (
            _extracted(preferred_lines, preferred_lines[0], "jd.preferred_skills")
            if preferred_lines
            else _unknown()
        )
        experience_line = next((line for line in lines if re.search(r"\d+\s*年", line)), None)
        education_line = next(
            (line for line in lines if any(key in line for key in ("本科", "硕士", "学历"))), None
        )
        risk_lines = [
            line for line in lines if any(key in line for key in ("加班", "大小周", "出差", "驻场"))
        ]

        evidence: list[EvidenceItem] = []
        profile_skills = cast(list[dict[str, Any]], profile.get("skills", []))
        for skill in jd_skills:
            jd_quote = next(line for line in lines if skill.casefold() in line.casefold())
            current = next(
                (
                    item
                    for item in profile_skills
                    if str(item.get("name", "")).casefold() == skill.casefold()
                ),
                None,
            )
            status = "unknown"
            profile_ref = None
            if current is not None:
                status = (
                    "matched" if current.get("status", "possessed") == "possessed" else "missing"
                )
                profile_ref = EvidenceReference(
                    source_type="profile", source_path="skills", quote=str(current["name"])
                )
            evidence.append(
                EvidenceItem(
                    requirement=skill,
                    dimension="core_skills",
                    requirement_type="preferred" if jd_quote in preferred_lines else "required",
                    importance=1 if jd_quote in preferred_lines else 2,
                    status=cast(Any, status),
                    jd_evidence=EvidenceReference(
                        source_type="jd", source_path="required_skills", quote=skill
                    ),
                    profile_evidence=profile_ref,
                )
            )

        total_years = profile.get("total_years")
        if experience_line:
            required_years_match = re.search(r"(\d+)\s*年", experience_line)
            required_years = int(required_years_match.group(1)) if required_years_match else 0
            if total_years is None:
                status = "unknown"
                profile_ref = None
            else:
                status = "matched" if float(total_years) >= required_years else "missing"
                profile_ref = EvidenceReference(
                    source_type="profile", source_path="total_years", quote=str(total_years)
                )
            evidence.append(
                EvidenceItem(
                    requirement=experience_line,
                    dimension="experience_depth",
                    requirement_type="required",
                    importance=2,
                    status=cast(Any, status),
                    jd_evidence=EvidenceReference(
                        source_type="jd",
                        source_path="experience_requirement",
                        quote=experience_line,
                    ),
                    profile_evidence=profile_ref,
                )
            )

        preferences = cast(dict[str, Any], profile.get("preferences", {}))
        location_pref = cast(dict[str, Any] | None, preferences.get("locations"))
        if location_match and location_pref and location_pref.get("value"):
            accepted = location_pref["value"]
            accepted_list = (
                [str(item) for item in cast(list[object], accepted)]
                if isinstance(accepted, list)
                else [str(cast(object, accepted))]
            )
            matches = any(item.casefold() in location_match[0].casefold() for item in accepted_list)
            hard = location_pref.get("strength") == "hard"
            evidence.append(
                EvidenceItem(
                    requirement=location_match[0],
                    dimension="preferences",
                    requirement_type="required",
                    importance=2,
                    status="matched" if matches else "conflict",
                    jd_evidence=EvidenceReference(
                        source_type="jd", source_path="location", quote=location_match[1]
                    ),
                    profile_evidence=EvidenceReference(
                        source_type="profile",
                        source_path="preferences.locations",
                        quote=str(accepted_list[0]),
                    ),
                    hard_preference=hard,
                )
            )

        if not evidence:
            evidence.append(
                EvidenceItem(
                    requirement=responsibilities_quote,
                    dimension="responsibility_direction",
                    requirement_type="required",
                    importance=2,
                    status="unknown",
                    jd_evidence=EvidenceReference(
                        source_type="jd",
                        source_path="responsibilities",
                        quote=responsibilities_quote,
                    ),
                )
            )

        parsed = ParsedJob(
            title=title,
            company=company,
            location=location,
            salary=salary,
            responsibilities=responsibilities,
            required_skills=required_skills,
            preferred_skills=preferred_skills,
            experience_requirement=_extracted(
                experience_line, experience_line, "jd.experience_requirement"
            )
            if experience_line
            else _unknown(),
            education_requirement=_extracted(
                education_line, education_line, "jd.education_requirement"
            )
            if education_line
            else _unknown(),
            risk_signals=_extracted(risk_lines, risk_lines[0], "jd.risk_signals")
            if risk_lines
            else _unknown(),
        )
        return JobAnalysisOutput(
            parsed_job=parsed, evidence_items=evidence, reasons=["Fake Provider 生成的可复现分析"]
        )

    def _interview(self, payload: dict[str, Any]) -> InterviewPreparationOutput:
        evidence = cast(list[dict[str, Any]], payload["evidence_items"])
        questions: list[InterviewQuestion] = []
        for item in evidence[:8]:
            available = item["status"] == "matched"
            guidance = (
                "结合画像中已有证据，用情境、行动和结果说明。"
                if available
                else "画像没有可引用经历；请先补充真实经历，或说明学习与准备计划，切勿虚构。"
            )
            questions.append(
                InterviewQuestion(
                    group="技术能力" if item["dimension"] == "core_skills" else "差距准备",
                    question=f"请说明你如何满足这项岗位要求：{item['requirement']}",
                    requirement=item["requirement"],
                    answer_guidance=guidance,
                    evidence_available=available,
                )
            )
        return InterviewPreparationOutput(questions=questions)
