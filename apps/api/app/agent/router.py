from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.schemas import ConfirmPlan, FeedbackWrite, GoalCommand, GoalRead, GoalWrite
from app.agent.service import activate, get_goal, invalidate, read_goal
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.models import AgentGoal, AgentMessage, AgentOperation

router = APIRouter(prefix="/goals", tags=["goals"])


@router.get("", response_model=list[GoalRead])
async def goals(
    session: AsyncSession = Depends(get_session), settings: Settings = Depends(get_settings)
) -> list[GoalRead]:
    rows = (await session.scalars(select(AgentGoal).order_by(AgentGoal.created_at.desc()))).all()
    return [read_goal(g, settings) for g in rows]


@router.post("", response_model=GoalRead)
async def create(
    payload: GoalWrite,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = AgentGoal(id=uuid4(), text=payload.text)
    await activate(session, goal)
    session.add(goal)
    await session.commit()
    return read_goal(goal, settings)


@router.put("/{goal_id}", response_model=GoalRead)
async def edit(
    goal_id: UUID,
    payload: GoalWrite,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    paused = goal.status == "paused"
    if not paused:
        await activate(session, goal)
    await invalidate(session, goal)
    goal.text, goal.plan, goal.search_authorized, goal.status = (
        payload.text,
        {},
        False,
        "paused" if paused else "ready",
    )
    await session.commit()
    return read_goal(goal, settings)


@router.post("/{goal_id}/confirm", response_model=GoalRead)
async def confirm(
    goal_id: UUID,
    payload: ConfirmPlan,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    if goal.status != "awaiting_confirmation" or payload.version != goal.version:
        raise AppError(409, "plan_changed", "计划已经变化，请重新查看。")
    if not payload.search_authorized or not payload.risk_acknowledged:
        raise AppError(422, "search_permission_required", "请确认仅找岗授权和平台使用风险。")
    await activate(session, goal)
    goal.search_authorized, goal.status, goal.waiting_reason = True, "ready", None
    if goal.chat_enabled:
        goal.observations = [
            *goal.observations,
            {
                "action": "plan_confirmation",
                "version": goal.version,
                "source": "user",
                "turn_intent": "execute",
            },
        ]
    await session.commit()
    return read_goal(goal, settings)


@router.post("/{goal_id}/command", response_model=GoalRead)
async def command(
    goal_id: UUID,
    payload: GoalCommand,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    if payload.command == "resume":
        if goal.status == "thinking" or goal.pending_ref:
            raise AppError(409, "goal_in_flight", "当前仍在等待结果，请勿重复执行。")
        await activate(session, goal)
        goal.rounds, goal.status, goal.waiting_reason = 0, "ready", None
    else:
        await invalidate(session, goal)
        goal.status = "paused" if payload.command == "pause" else "completed"
        goal.active_slot = None
        goal.waiting_reason = "已暂停" if payload.command == "pause" else None
    await session.commit()
    return read_goal(goal, settings)


@router.post("/{goal_id}/feedback", response_model=GoalRead)
async def feedback(
    goal_id: UUID,
    payload: FeedbackWrite,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    if payload.position_id and str(payload.position_id) not in goal.position_ids:
        raise AppError(422, "position_outside_goal", "该岗位不属于此目标。")
    paused = goal.status == "paused"
    if not paused:
        await activate(session, goal)
    await invalidate(session, goal)
    goal.feedback = [
        *goal.feedback,
        {
            "id": str(uuid4()),
            "text": payload.text,
            "position_id": str(payload.position_id) if payload.position_id else None,
            "source": "user",
        },
    ]
    goal.status = "paused" if paused else "ready"
    await session.commit()
    return read_goal(goal, settings)


@router.delete("/{goal_id}/feedback/{feedback_id}", response_model=GoalRead)
async def delete_feedback(
    goal_id: UUID,
    feedback_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> GoalRead:
    goal = await get_goal(session, goal_id)
    await invalidate(session, goal)
    goal.feedback = [f for f in goal.feedback if f["id"] != str(feedback_id)]
    await session.execute(
        update(AgentMessage).where(AgentMessage.goal_id == goal.id).values(context_valid=False)
    )
    # Invalidate derived plans as well as observations; a deleted preference must
    # not survive through a previous search scope.
    await session.execute(
        update(AgentOperation).where(AgentOperation.goal_id == goal.id).values(request={})
    )
    goal.summary = "反馈已删除，计划需要重新整理。"
    goal.plan, goal.search_authorized = {}, False
    goal.status = "paused" if goal.active_slot is None else "ready"
    await session.commit()
    return read_goal(goal, settings)


@router.delete("/{goal_id}", status_code=204)
async def delete_goal(goal_id: UUID, session: AsyncSession = Depends(get_session)) -> Response:
    goal = await get_goal(session, goal_id)
    await invalidate(session, goal)
    await session.delete(goal)
    await session.commit()
    return Response(status_code=204)
