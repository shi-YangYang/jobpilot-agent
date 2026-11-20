from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.history import displayed_bodies, plan_summary
from app.agent.requests import requested_kind, supplies_search_detail
from app.agent.schemas import Decision, GoalRead, SearchScope
from app.agent.search_scope import SearchDetails
from app.automation import service as automation
from app.core.config import Settings
from app.core.errors import AppError
from app.evaluation.ownership import goal_evaluation_allowed
from app.evaluation.service import profile_snapshot
from app.models import (
    AgentGoal,
    AgentMessage,
    AgentOperation,
    AutomationAction,
    AutomationLLMUsage,
    AutomationRun,
    CalendarEvent,
    Conversation,
    EvaluationJob,
    EvaluationResult,
    Position,
    SearchTask,
    UserProfile,
)
from app.providers.base import Usage


def read_goal(goal: AgentGoal, settings: Settings) -> GoalRead:
    result = GoalRead.model_validate(goal)
    if result.status == "awaiting_confirmation":
        result.status, result.waiting_reason, result.summary = "waiting_user", None, ""
    result.summary = plan_summary(result.summary, result.plan)
    result.mode = "demo" if settings.llm_provider == "fake" else "real"
    return result


async def get_goal(session: AsyncSession, goal_id: UUID) -> AgentGoal:
    goal = await session.scalar(select(AgentGoal).where(AgentGoal.id == goal_id).with_for_update())
    if goal is None:
        raise AppError(404, "goal_not_found", "未找到求职目标。")
    return goal


async def activate(session: AsyncSession, goal: AgentGoal) -> None:
    # Singleton business lock serializes activation on both database dialects.
    await automation.get_or_create_settings(session)
    await automation.lock_automation_settings(session)
    other = await session.scalar(
        select(AgentGoal).where(AgentGoal.active_slot == "local", AgentGoal.id != goal.id)
    )
    if other is not None:
        raise AppError(409, "goal_already_active", "请先暂停当前目标。")
    await automation.require_unknown_results_reviewed(session)
    if goal.status == "unknown":
        raise AppError(409, "goal_result_unknown", "结果不确定，请先在消息中核对外部结果。")
    goal.active_slot = "local"


async def invalidate(session: AsyncSession, goal: AgentGoal) -> None:
    goal.version += 1
    goal.rounds = 0
    goal.observations = []
    goal.pending_ref = None
    # A changed context cannot execute old queued operations. In-flight actions
    # retain their existing completion/unknown settlement contract.
    runs = list(
        (
            await session.scalars(
                select(AutomationRun.id).where(AutomationRun.agent_goal_id == goal.id)
            )
        ).all()
    )
    if runs:
        await session.execute(
            update(AutomationAction)
            .where(AutomationAction.run_id.in_(runs), AutomationAction.status == "planned")
            .values(status="cancelled", result_code="goal_version_changed")
        )
        await session.execute(
            update(AutomationRun)
            .where(AutomationRun.id.in_(runs), AutomationRun.status.in_(["planned", "running"]))
            .values(status="stopped", stop_reason="goal_version_changed")
        )
    await session.execute(
        update(SearchTask).where(SearchTask.agent_goal_id == goal.id).values(enabled=False)
    )
    await session.execute(
        update(EvaluationJob)
        .where(EvaluationJob.agent_goal_id == goal.id, EvaluationJob.status == "queued")
        .values(
            status="failed",
            progress_stage="stopped",
            error_code="goal_invalidated",
            error_summary="目标已暂停或变化，本次评估未启动。",
            finished_at=datetime.now(UTC),
            estimated_cost_usd=0,
        )
    )


async def goal_run_allowed(session: AsyncSession, run: AutomationRun) -> bool:
    if run.agent_goal_id is None:
        return False
    goal = await session.get(AgentGoal, run.agent_goal_id)
    return bool(
        goal
        and goal.status in {"ready", "thinking", "waiting_tool"}
        and goal.search_authorized
        and goal.active_slot == "local"
        and run.budget_snapshot.get("goal_version") == goal.version
    )


async def reserve_model(
    session: AsyncSession, goal: AgentGoal, settings: Settings
) -> tuple[AgentOperation, Usage]:
    config = await automation.get_or_create_settings(session)
    await automation.lock_automation_settings(session)
    if config.emergency_stopped:
        raise AppError(409, "emergency_stopped", "助手已停止，请在设置中解除停止后继续。")
    await automation.require_unknown_results_reviewed(session)
    usage = await automation.daily_evaluation_budget_usage(session, config)
    requests, input_tokens, output_tokens = automation.evaluation_job_budgets(
        usage, config, settings
    )
    if requests <= 0 or min(input_tokens, output_tokens) <= 0:
        raise AppError(409, "goal_budget_exhausted", "今日模型预算已用完，请调整预算或改日继续。")
    goal.sequence += 1
    goal.rounds += 1
    op = AgentOperation(goal_id=goal.id, version=goal.version, sequence=goal.sequence)
    session.add(op)
    await session.flush()
    reserved = Usage(input_tokens=input_tokens, output_tokens=output_tokens, requests=requests)
    session.add(
        AutomationLLMUsage(
            purpose="goal_decision",
            source_ref=str(op.id),
            status="reserved",
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            provider_requests=requests,
            estimated_cost_usd=automation.provider_usage_cost(settings, reserved),
        )
    )
    goal.status = "thinking"
    await session.commit()
    return op, reserved


async def context(session: AsyncSession, goal: AgentGoal) -> dict[str, Any]:
    # Only effective history and feedback enter inference. Archived goals and
    # invalidated model-derived plans/observations cannot restore forgotten conditions.
    history = (
        await session.scalars(
            select(AgentMessage)
            .where(AgentMessage.goal_id == goal.id, AgentMessage.context_valid.is_(True))
            .order_by(AgentMessage.sequence.desc())
            .limit(40)
        )
    ).all()
    displayed = await displayed_bodies(session, history)
    return {
        "conversation": [
            {
                "role": m.role,
                "text": displayed.get(m.id, m.body),
                "intent": m.intent,
                "position_id": str(m.position_id) if m.position_id else None,
            }
            for m in reversed(history)
        ],
        "chat_enabled": goal.chat_enabled,
        "turn_version": goal.version,
        "goal": goal.text,
        "plan": goal.plan,
        "pending_request": goal.plan.get("pending_request"),
        "feedback": [item for item in goal.feedback if item.get("context_valid", True)],
        "observations": goal.observations[-12:],
        "position_ids": goal.position_ids,
        "mode": goal.status,
    }


async def execute_tool(
    session: AsyncSession,
    settings: Settings,
    goal: AgentGoal,
    op: AgentOperation,
    decision: Decision,
) -> None:
    action = decision.action
    request_text = goal.feedback[-1]["text"] if goal.feedback else goal.text
    request = requested_kind(request_text)
    position_request = None
    if goal.chat_enabled:
        turn = [o for o in goal.observations if o.get("version") == goal.version]
        latest = await session.scalar(
            select(AgentMessage)
            .where(
                AgentMessage.goal_id == goal.id,
                AgentMessage.role == "user",
                AgentMessage.context_valid.is_(True),
            )
            .order_by(AgentMessage.sequence.desc())
            .limit(1)
        )
        # Explicit UI intent is a business boundary. A model classification can
        # narrow a natural-language turn, but cannot upgrade a read-only turn.
        request_text = latest.body if latest else ""
        request = requested_kind(request_text, latest.intent if latest else None)
        position_request = str(latest.position_id) if latest and latest.position_id else None
        if (
            request is None
            and goal.plan.get("pending_request") == "search"
            and decision.scope
            and supplies_search_detail(request_text, decision.scope.city, decision.scope.keywords)
        ):
            request = "search"
        readonly = request == "progress" or (
            decision.turn_intent == "results"
            or action in {"read_progress", "read_activity"}
            or any(
                o.get("turn_intent") == "results"
                or o.get("action") in {"read_progress", "read_activity"}
                for o in turn
            )
        )
        if readonly and (
            action
            not in {
                "answer",
                "read_progress",
                "read_activity",
                "read_profile",
                "find_positions",
                "wait",
            }
            or decision.turn_intent == "change"
        ):
            raise AppError(
                409, "chat_readonly_turn", "本轮仅查看已有信息，不会修改计划或执行新任务。"
            )
        if request == "discuss" and goal.plan.get("pending_request"):
            goal.plan = {}
        if decision.turn_intent == "change" or request == "conditions":
            goal.plan, goal.search_authorized = {}, False
        if action in {"search", "evaluate"} and decision.turn_intent != "execute":
            raise AppError(409, "chat_execution_not_requested", "请说明本次要执行的操作。")
    requested_tool = (
        "analyze"
        if action == "evaluate" or (action == "propose_plan" and decision.position_id)
        else "search"
    )
    if action in {"propose_plan", "search", "evaluate"} and request != requested_tool:
        raise AppError(409, "action_not_requested", "请说明要查找的岗位，或指定要分析的岗位。")
    if action in {"search", "propose_plan"} and decision.scope:
        # Only current user-supplied constraints may determine a tool request.
        user_inputs = [
            goal.text,
            *(item["text"] for item in goal.feedback if item.get("context_valid", True)),
        ]
        if goal.chat_enabled:
            user_inputs.extend(
                (
                    await session.scalars(
                        select(AgentMessage.body)
                        .where(
                            AgentMessage.goal_id == goal.id,
                            AgentMessage.role == "user",
                            AgentMessage.context_valid.is_(True),
                        )
                        .order_by(AgentMessage.sequence)
                    )
                ).all()
            )
        details = SearchDetails.from_inputs(user_inputs, decision.scope)
        if (
            details.city != decision.scope.city
            and decision.scope.city not in details.excluded_terms
        ):
            raise AppError(409, "scope_city_missing", "你希望在哪个城市找岗位？")
        decision = decision.model_copy(update={"scope": details.scope(decision.scope.keywords)})
    signature = hashlib.sha256(decision.model_dump_json(exclude={"summary"}).encode()).hexdigest()
    repeated = await session.scalar(
        select(AgentOperation.id).where(
            AgentOperation.goal_id == goal.id,
            AgentOperation.version == goal.version,
            AgentOperation.signature == signature,
            AgentOperation.status == "done",
        )
    )
    if repeated:
        goal.status, goal.waiting_reason = "waiting_user", "没有新的信息，请补充反馈后继续。"
        op.action, op.signature, op.status = action, signature, "stopped"
        await session.commit()
        return
    op.action, op.signature = action, signature
    op.request = decision.model_dump(mode="json", exclude={"summary", "question"})
    observation: dict[str, Any] = {
        "action": action,
        "source": "business",
        "version": goal.version,
        "turn_intent": decision.turn_intent,
    }
    goal.summary = decision.summary
    goal.waiting_reason = None
    goal.status = "ready"
    if action == "answer":
        goal.status = "waiting_user"
        if request == "search":
            goal.plan = {**goal.plan, "pending_request": "search"}
        goal.active_slot = None
    elif action == "read_progress":
        positions = (
            await session.scalars(
                select(Position).where(Position.id.in_([UUID(p) for p in goal.position_ids]))
            )
        ).all()
        observation["positions"] = [
            {
                "id": str(p.id),
                "title": p.title,
                "company": p.company,
                "location": p.location,
                "application_status": p.application_status,
            }
            for p in positions
        ]
        evaluations: list[dict[str, Any]] = []
        observation["evaluations"] = evaluations
        for position in positions:
            if position.latest_succeeded_job_id:
                result = await session.get(EvaluationResult, position.latest_succeeded_job_id)
                if result:
                    evaluations.append(
                        {
                            "position_id": str(position.id),
                            "score": float(result.total_score),
                            "recommendation": result.recommendation,
                            "reasons": result.reasons,
                            "evidence_items": result.evidence_items,
                            "unknown": result.requested_information,
                        }
                    )
        observation["conversation_count"] = len(
            (await session.scalars(select(Conversation.id))).all()
        )
        observation["calendar_event_count"] = len(
            (await session.scalars(select(CalendarEvent.id))).all()
        )
    elif action == "read_profile":
        profile = await session.scalar(select(UserProfile))
        # Do not duplicate the profile in durable observations; context hydration
        # happens only for the next model request.
        observation["available"] = profile is not None
    elif action == "propose_plan":
        # Older providers may stage the scope first; the next tool runs automatically.
        if decision.position_id and str(decision.position_id) in goal.position_ids:
            goal.plan = {"position_id": str(decision.position_id), "version": goal.version}
        elif decision.scope:
            goal.plan = {"scope": decision.scope.model_dump(), "version": goal.version}
        else:
            goal.plan = {"pending_request": request}
            goal.status = "waiting_user"
            goal.waiting_reason = decision.question or "请补充目标岗位和城市。"
    elif action == "find_positions":
        positions = (
            await session.scalars(select(Position).order_by(Position.created_at.desc()).limit(30))
        ).all()
        goal.position_ids = list(
            dict.fromkeys([*goal.position_ids, *(str(p.id) for p in positions)])
        )[:100]
        observation["positions"] = [
            {"id": str(p.id), "title": p.title, "company": p.company, "location": p.location}
            for p in positions
        ]
    elif action == "search":
        scope = decision.scope
        if scope is None:
            if not goal.plan.get("scope") or goal.plan.get("version") != goal.version:
                raise AppError(422, "scope_missing", "请补充目标岗位和城市。")
            scope = SearchScope.model_validate(goal.plan["scope"])
        previous = goal.plan.get("scope")
        if (
            previous
            and goal.plan.get("version") == goal.version
            and scope.model_dump(exclude={"keywords"})
            != SearchScope.model_validate(previous).model_dump(exclude={"keywords"})
        ):
            raise AppError(409, "scope_changed", "本次搜索条件发生了变化，请说明新的搜索范围。")
        goal.plan = {"scope": scope.model_dump(), "version": goal.version}
        goal.search_authorized = True
        config = await automation.get_or_create_settings(session)
        if config.emergency_stopped or not goal_window_allowed(config):
            raise AppError(409, "outside_allowed_window", "当前不在允许时段内，请检查助手设置。")
        await automation.require_unknown_results_reviewed(session)
        task = SearchTask(
            name="目标搜索", agent_goal_id=goal.id, enabled=True, **scope.model_dump()
        )
        session.add(task)
        await session.flush()
        run = AutomationRun(
            kind="goal",
            agent_goal_id=goal.id,
            search_task_id=task.id,
            date_bucket=automation.local_day_bounds(config.timezone)[2],
            status="planned",
            counts={"discovered": 0, "evaluated": 0, "contacted": 0, "accepted_by_position": {}},
            budget_snapshot={
                **automation.budget_snapshot(config),
                "goal_version": goal.version,
            },
        )
        session.add(run)
        await session.flush()
        command = await automation.queue_search_action(session, settings, config, task, run)
        op.reference = str(command.id)
        goal.pending_ref = f"search:{command.id}"
        goal.status = "waiting_tool"
        goal.waiting_reason = "等待桌面完成后台搜索；首次使用请先登录 BOSS。"
        observation.update(
            {"status": "requested", "scope": scope.model_dump(), "run_id": str(run.id)}
        )
    elif action in {
        "evaluate",
        "read_activity",
        "suggest_contact",
        "suggest_reply",
        "suggest_followup",
    }:
        if decision.position_id is None or str(decision.position_id) not in goal.position_ids:
            raise AppError(422, "position_outside_goal", "只能引用本目标已发现的岗位。")
        position = await session.get(Position, decision.position_id)
        if position is None:
            raise AppError(404, "position_not_found", "岗位已删除。")
        observation["position_id"] = str(position.id)
        if action == "evaluate":
            target = str(decision.position_id)
            if position_request:
                identified = position_request == target
            else:
                identified = (
                    target in request_text
                    or bool(position.title and position.title in request_text)
                    or (
                        goal.position_ids == [target]
                        and any(word in request_text for word in ("这", "该", "它"))
                    )
                )
            if not identified:
                raise AppError(409, "position_unspecified", "请指定要分析的岗位。")
            goal.plan = {"position_id": target, "version": goal.version}
            goal.search_authorized = True
            profile = await session.scalar(select(UserProfile))
            if profile is None:
                goal.search_authorized = False
                goal.status, goal.waiting_reason = (
                    "waiting_user",
                    "评估需要个人资料，请先补充资料。",
                )
            else:
                config = await automation.get_or_create_settings(session)
                usage = await automation.daily_evaluation_budget_usage(session, config)
                if automation.daily_evaluation_budget_reason(usage, config):
                    raise AppError(409, "goal_budget_exhausted", "今日评估预算已用完。")
                requests, inputs, outputs = automation.evaluation_job_budgets(
                    usage, config, settings
                )
                if requests <= 0 or min(inputs, outputs) <= 0:
                    raise AppError(409, "goal_budget_exhausted", "今日模型预算已用完。")
                job_id = uuid4()
                job = EvaluationJob(
                    id=job_id,
                    position_id=position.id,
                    agent_goal_id=goal.id,
                    idempotency_key=f"goal:{op.id}",
                    status="queued",
                    profile_snapshot=profile_snapshot(profile),
                    input_corrections=[],
                    workflow_thread_id=str(job_id),
                    progress_stage="queued",
                    prompt_version=settings.prompt_version,
                    scoring_version=settings.scoring_version,
                    provider=settings.llm_provider,
                    model=settings.llm_model,
                    provider_request_budget=requests,
                    input_token_budget=inputs,
                    output_token_budget=outputs,
                    estimated_cost_usd=automation.provider_usage_cost(
                        settings, Usage(input_tokens=inputs, output_tokens=outputs)
                    ),
                )
                session.add(job)
                op.reference = str(job_id)
                goal.pending_ref, goal.status = f"evaluation:{job_id}", "waiting_tool"
                goal.waiting_reason = "等待岗位评估。"
                observation["status"] = "requested"
        elif action == "read_activity":
            conversations = (
                await session.scalars(
                    select(Conversation).where(Conversation.position_id == position.id)
                )
            ).all()
            events = (
                await session.scalars(
                    select(CalendarEvent).where(CalendarEvent.position_id == position.id)
                )
            ).all()
            observation.update(
                {
                    "conversations": [str(c.id) for c in conversations],
                    "calendar_events": [str(e.id) for e in events],
                }
            )
        else:
            # Suggestions cannot supply a message, target address, approval flag
            # or external permission. Review is linked to the existing business UI.
            item = await automation.create_approval(
                session,
                kind="goal_suggestion",
                source="goal_agent",
                summary=decision.summary,
                payload={
                    "goal_id": str(goal.id),
                    "position_id": str(position.id),
                    "suggestion": action,
                    "target_url": f"/positions/{position.id}",
                },
                position_id=position.id,
            )
            await session.flush()
            observation.update({"approval_id": str(item.id), "status": "awaiting_user"})
            goal.status, goal.waiting_reason = (
                "waiting_user",
                "建议已加入待确认事项；发送仍需在消息中单独确认。",
            )
    elif action == "wait":
        goal.status, goal.waiting_reason = "waiting_user", decision.question or decision.summary
        if request == "search":
            goal.plan = {**goal.plan, "pending_request": "search"}
    elif action == "complete":
        goal.status, goal.active_slot = "completed", None
    if goal.chat_enabled:
        from app.agent.chat import append_message

        body = decision.reply or decision.question or decision.summary
        await append_message(session, goal, key=f"operation:{op.id}", role="assistant", body=body)
    op.status = "done"
    goal.observations = [*goal.observations[-19:], observation]
    await session.commit()


def _document_read_summary(code: str) -> str | None:
    parts = code.split(":")
    if len(parts) != 4 or parts[0] not in {"public_docs_partial", "public_docs_unavailable"}:
        return None
    good, missing = parts[1:3]
    if not all(value.isascii() and value.isdecimal() and len(value) <= 3 for value in (good, missing)):
        return None
    obtained, skipped = int(good), int(missing)
    if not 1 <= skipped <= 50 or obtained + skipped > 50 or (obtained == 0) != (parts[0] == "public_docs_unavailable"):
        return None
    reason = {
        "missing": "页面没有提供正文",
        "ambiguous": "正文无法唯一确定",
        "empty": "正文为空",
        "short": "正文过短，无法确认完整",
        "truncated": "页面只提供了部分正文",
        "placeholder": "页面只提供了提示文字",
        "oversize": "正文超出可处理的长度",
        "invalid": "内容未通过职位描述校验",
        "identity": "该详情页与搜索结果的岗位或公司无法核对",
    }.get(parts[3])
    if reason is None:
        return None
    label = "原因" if skipped == 1 else "首个原因"
    return f"已核实 {obtained} 份完整职位描述，另有 {skipped} 份未采用。{label}：{reason}。"


async def refresh_wait(session: AsyncSession, goal: AgentGoal) -> None:
    if not goal.pending_ref:
        return
    kind, reference = goal.pending_ref.split(":", 1)
    if kind == "search":
        command = await session.get(AutomationAction, UUID(reference))
        if command is None or command.status in {"planned", "executing"}:
            return
        run = await session.get(AutomationRun, command.run_id) if command.run_id else None
        counts = run.counts if run and run.agent_goal_id == goal.id else {}
        ids = list(counts.get("accepted_by_position", {}))
        goal.position_ids = list(dict.fromkeys([*goal.position_ids, *ids]))[:100]
        read = counts.get("search_read")
        goal.observations = [
            *goal.observations[-19:],
            {
                "action": "search_result",
                "source": "external",
                "run_id": str(run.id) if run else None,
                "search_read": read,
                "position_ids": ids,
            },
        ]
        lines = []
        if read is not None:
            lines.append(f"页面显示 {read['visible_job_count']} 个岗位。")
            if skipped := read.get("anonymous_skipped_count", 0):
                lines.append(f"其中 {skipped} 个岗位未公开公司，已跳过，未打开详情。")
            if read["protocol_job_count"] is None:
                lines.append("本次没有取得可核对的接口列表。")
            else:
                lines.append(
                    f"接口列表有 {read['protocol_job_count']} 条，"
                    f"其中 {read['indexed_job_count']} 条与本页岗位身份一致。"
                )
        if ids:
            lines.append(f"本次找到 {len(ids)} 个符合条件的岗位。")
        elif counts.get("discovered", 0) and "accepted_by_position" in counts:
            lines.append(f"已核对的 {counts['discovered']} 条岗位详情均未通过本次筛选。")
        else:
            lines.append("本次没有取得可展示的岗位详情，不能据此判断是否有匹配岗位。")
        if command.status == "unknown":
            goal.status, goal.waiting_reason = (
                "unknown",
                "搜索结果不确定，请人工核对，不会自动重试。",
            )
        elif command.status != "succeeded":
            city_not_verified = command.result_code in {
                "connector_fail_closed:city_code_unresolved",
                "connector_fail_closed:city_code_ambiguous",
            }
            goal.status = "waiting_user"
            code = command.result_code or ""
            if city_not_verified:
                goal.waiting_reason = "请先在 BOSS 搜索页选择目标城市，再继续搜索。"
            elif code == "connector_fail_closed:headless_browser_missing":
                goal.waiting_reason = "未找到后台浏览器，请安装 Chrome 或 Edge 后重试。"
            elif code in {"connector_fail_closed:manual_login_required", "connector_fail_closed:login_required"}:
                goal.waiting_reason = "BOSS 登录已失效，请打开 BOSS 工作区登录，关闭后可继续后台搜索。"
            elif code in {"connector_fail_closed:captcha_visible", "connector_fail_closed:risk_control_visible", "connector_fail_closed:page_blocked"}:
                goal.waiting_reason = "BOSS 要求安全验证，后台搜索已停止；请打开 BOSS 工作区处理后再继续。"
            elif document_result := _document_read_summary(code):
                goal.waiting_reason = document_result
            elif code.startswith("connector_fail_closed:detail_missing:company:"):
                goal.waiting_reason = "未能核实详情中的公司，未采用该岗位。"
            elif code.startswith("connector_fail_closed:detail_missing:"):
                labels = {"title": "岗位名称", "company": "公司", "city": "地点", "exp": "经验", "edu": "学历"}
                fields = [labels[k] for k in code.rsplit(":", 1)[-1].split(".") if k in labels]
                suffix = f"（{'、'.join(fields)}）" if fields else ""
                goal.waiting_reason = f"岗位详情资料不足{suffix}，未采用该岗位。"
            elif code == "connector_fail_closed:detail_metadata_incomplete":
                goal.waiting_reason = "岗位详情资料不足，未采用该岗位。"
            else:
                goal.waiting_reason = "搜索未完成，请在 BOSS 工作区查看当前状态后继续。"
        else:
            goal.status, goal.active_slot, goal.waiting_reason = "completed", None, None
        if goal.waiting_reason:
            lines.append(goal.waiting_reason)
        goal.summary = "".join(lines)
        if goal.chat_enabled:
            from app.agent.chat import append_message

            await append_message(
                session,
                goal,
                key=f"search-result:{reference}",
                role="assistant",
                body=goal.summary,
            )
    else:
        job = await session.get(EvaluationJob, UUID(reference))
        if job is None or job.status in {"queued", "running"}:
            return
        if job.agent_goal_id != goal.id or not await goal_evaluation_allowed(session, job):
            goal.pending_ref = None
            goal.status, goal.waiting_reason = "waiting_user", "目标已变化，请查看当前计划后继续。"
            await session.commit()
            return
        result = await session.get(EvaluationResult, job.id)
        goal.observations = [
            *goal.observations[-19:],
            {
                "action": "evaluation_result",
                "source": "business",
                "position_id": str(job.position_id),
                "status": job.status,
                "recommendation": result.recommendation if result else None,
                "score": float(result.total_score) if result else None,
            },
        ]
        goal.status = "completed" if job.status == "succeeded" else "waiting_user"
        goal.active_slot = None
        if job.status == "succeeded":
            goal.waiting_reason = None
            goal.summary = "岗位分析已完成。"
            if goal.chat_enabled:
                from app.agent.chat import append_message

                await append_message(
                    session,
                    goal,
                    key=f"analysis-result:{reference}",
                    role="assistant",
                    body=f"[查看岗位分析](/positions/{job.position_id})",
                )
        if job.status != "succeeded":
            goal.waiting_reason = "岗位评估未完成，请查看岗位中的失败原因。"
    goal.pending_ref = None
    await session.commit()


def goal_window_allowed(config: Any) -> bool:
    return (not config.window_start and not config.window_end) or automation.within_window(config)
