"""Display legacy plan notices without changing the saved conversation."""
from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AgentMessage, AgentOperation


def plan_summary(text: str, plan: dict[str, Any]) -> str:
    if text == "请核对岗位和城市，确认后开始搜索。":
        return "已整理岗位和城市。"
    if text == "仅评估选定岗位，不搜索或发送消息。" and plan.get("position_id"):
        return "已选择待分析的岗位。"
    scope: dict[str, Any] = plan.get("scope") or {}
    city, keywords = scope.get("city"), scope.get("keywords")
    if city and keywords and len(keywords) == 1:
        label = f"在{city}寻找{keywords[0]}岗位"
        if text == f"{label}，请确认范围。":
            return f"{label}。"
    return text


async def displayed_bodies(session: AsyncSession, rows: Sequence[AgentMessage]) -> dict[UUID, str]:
    candidates: dict[UUID, AgentMessage] = {}
    for row in rows:
        if row.role != "assistant" or not row.request_id.startswith("operation:"):
            continue
        if not row.body.endswith(("请确认范围。", "确认后开始搜索。", "不搜索或发送消息。")):
            continue
        try:
            candidates[UUID(row.request_id.removeprefix("operation:"))] = row
        except ValueError:
            continue
    if not candidates:
        return {}
    operations = await session.scalars(
        select(AgentOperation).where(
            AgentOperation.id.in_(candidates), AgentOperation.action == "propose_plan"
        )
    )
    return {
        row.id: plan_summary(row.body, op.request or {})
        for op in operations
        if (row := candidates[op.id]).goal_id == op.goal_id
    }
