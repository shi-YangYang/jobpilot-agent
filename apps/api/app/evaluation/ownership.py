from sqlalchemy import exists, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AgentGoal, AgentOperation, EvaluationJob


async def goal_evaluation_allowed(session: AsyncSession, job: EvaluationJob) -> bool:
    """Lock the durable owner until commit; never adopt an orphan as a manual job.

    The operation stores the version and job reference in the same transaction
    as enqueueing. A missing operation, deleted goal or older version fails
    closed, including for jobs created before these execution guards existed.
    """
    if job.agent_goal_id is None:
        return True
    operation = exists(
        select(AgentOperation.id).where(
            AgentOperation.goal_id == AgentGoal.id,
            AgentOperation.version == AgentGoal.version,
            AgentOperation.action == "evaluate",
            AgentOperation.reference == str(job.id),
            AgentOperation.status == "done",
        )
    )
    result = await session.execute(
        update(AgentGoal)
        .where(
            AgentGoal.id == job.agent_goal_id,
            AgentGoal.status.in_(["ready", "thinking", "waiting_tool"]),
            AgentGoal.active_slot == "local",
            AgentGoal.search_authorized.is_(True),
            operation,
        )
        .values(version=AgentGoal.version)
        .returning(AgentGoal.id)
        .execution_options(synchronize_session=False)
    )
    return result.scalar_one_or_none() is not None
