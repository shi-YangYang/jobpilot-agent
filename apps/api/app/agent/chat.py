"""Conversation persistence. Display history and effective model context are separate."""

from uuid import UUID

from fastapi import Depends
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.history import displayed_bodies
from app.agent.router import router
from app.agent.schemas import ChatMessageRead, ChatRename, ChatWrite, GoalRead
from app.agent.service import activate, get_goal, invalidate, read_goal
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.models import AgentGoal, AgentMessage, AgentOperation, Position


async def append_message(
    session: AsyncSession,
    goal: AgentGoal,
    *,
    key: str,
    role: str,
    body: str,
    intent: str | None = None,
    position_id: UUID | None = None,
) -> None:
    if await session.scalar(
        select(AgentMessage.id).where(
            AgentMessage.goal_id == goal.id, AgentMessage.request_id == key
        )
    ):
        return
    goal.message_sequence += 1
    session.add(
        AgentMessage(
            goal_id=goal.id,
            sequence=goal.message_sequence,
            request_id=key,
            role=role,
            body=body,
            intent=intent,
            position_id=position_id,
        )
    )


@router.post("/conversations", response_model=GoalRead)
async def new_conversation(
    session: AsyncSession = Depends(get_session), settings: Settings = Depends(get_settings)
) -> GoalRead:
    goal = AgentGoal(text="", title="新会话", status="paused", chat_enabled=True, summary="")
    session.add(goal)
    await session.commit()
    return read_goal(goal, settings)


@router.patch("/{goal_id}/title", response_model=GoalRead)
async def rename(
    goal_id: UUID,
    payload: ChatRename,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    goal.title = payload.title.strip() or "新会话"
    await session.commit()
    return read_goal(goal, settings)


@router.get("/{goal_id}/messages", response_model=list[ChatMessageRead])
async def messages(
    goal_id: UUID, session: AsyncSession = Depends(get_session)
) -> list[ChatMessageRead]:
    await get_goal(session, goal_id)
    rows = (
        await session.scalars(
            select(AgentMessage)
            .where(AgentMessage.goal_id == goal_id)
            .order_by(AgentMessage.sequence)
        )
    ).all()
    displayed = await displayed_bodies(session, rows)
    result = [ChatMessageRead.model_validate(row) for row in rows]
    for message in result:
        message.body = displayed.get(message.id, message.body)
    return result


@router.post("/{goal_id}/messages", response_model=GoalRead)
async def send(
    goal_id: UUID,
    payload: ChatWrite,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    # A write lock serializes deduplication even on SQLite (SELECT FOR UPDATE is a no-op there).
    await session.execute(
        update(AgentGoal)
        .where(AgentGoal.id == goal_id)
        .values(message_sequence=AgentGoal.message_sequence)
    )
    goal = await get_goal(session, goal_id)
    prior = await session.scalar(
        select(AgentMessage).where(
            AgentMessage.goal_id == goal.id, AgentMessage.request_id == str(payload.request_id)
        )
    )
    if prior:
        if (prior.body, prior.intent, prior.position_id) != (
            payload.text,
            payload.intent,
            payload.position_id,
        ):
            raise AppError(409, "chat_request_conflict", "此请求已用于另一条消息。")
        return read_goal(goal, settings)
    if goal.status in {"ready", "thinking", "waiting_tool"}:
        raise AppError(409, "chat_busy", "请等待本轮结束，或先暂停后发送。")
    if not payload.text.strip():
        raise AppError(422, "chat_empty", "请输入消息。")
    if payload.position_id:
        if await session.get(Position, payload.position_id) is None:
            raise AppError(404, "position_not_found", "岗位不存在，请重新选择。")
        goal.position_ids = list(dict.fromkeys([*goal.position_ids, str(payload.position_id)]))
    await activate(session, goal)
    observations = goal.observations
    await invalidate(session, goal)
    goal.observations = observations
    goal.chat_enabled = True
    if goal.message_sequence == 0 and (not goal.title or goal.title == "新会话"):
        goal.title = payload.text.strip()[:32]
    await append_message(
        session,
        goal,
        key=str(payload.request_id),
        role="user",
        body=payload.text,
        intent=payload.intent,
        position_id=payload.position_id,
    )
    goal.status, goal.waiting_reason = "ready", None
    await session.commit()
    return read_goal(goal, settings)


@router.delete("/{goal_id}/messages/{message_id}/context", response_model=GoalRead)
async def forget(
    goal_id: UUID,
    message_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    message = await session.get(AgentMessage, message_id)
    if message is None or message.goal_id != goal_id or message.role != "user":
        raise AppError(404, "message_not_found", "未找到此用户消息。")
    await invalidate(session, goal)
    # Archive the old goal as a present-day history event, not a fabricated old
    # conversation. The effective goal can later be replaced through the legacy API.
    if goal.text:
        await append_message(
            session, goal, key=f"archived-goal:{goal.version}", role="history", body=goal.text
        )
        goal.text = ""
    goal.feedback = [{**item, "context_valid": False} for item in goal.feedback]
    await session.execute(
        update(AgentOperation).where(AgentOperation.goal_id == goal.id).values(request={})
    )
    # Derived assistant answers can echo the removed feedback. Exclude the entire
    # earlier transcript from inference, while retaining explicitly labelled history.
    await session.execute(
        update(AgentMessage).where(AgentMessage.goal_id == goal_id).values(context_valid=False)
    )
    goal.plan, goal.search_authorized = {}, False
    goal.summary = "已移除旧对话上下文，请重新说明需要保留的条件。"
    goal.status, goal.active_slot = "paused", None
    await session.commit()
    return read_goal(goal, settings)
