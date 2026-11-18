"""Explicit deterministic demonstration; never a substitute for a real provider."""

from typing import Any

from app.agent.schemas import Decision, SearchScope


def demo_decision(payload: dict[str, Any]) -> Decision:
    if payload.get("chat_enabled"):
        return demo_chat(payload)
    observations = payload.get("observations", [])
    actions = {o["action"] for o in observations}
    if "read_profile" not in actions:
        return Decision(action="read_profile", summary="演示：读取已有资料与目标反馈。")
    if not payload.get("confirmed"):
        return Decision(
            action="propose_plan",
            summary="演示计划：请核对岗位与城市，再开始只读找岗。",
            scope=SearchScope(keywords=["Python"], city="上海"),
        )
    if "search_result" in actions:
        evaluated = {
            o.get("position_id") for o in observations if o["action"] == "evaluation_result"
        }
        candidates = [p for p in payload.get("position_ids", []) if p not in evaluated]
        if candidates:
            return Decision(
                action="evaluate", position_id=candidates[0], summary="演示：评估搜索结果。"
            )
        return Decision(action="complete", summary="演示搜索已完成，可查看岗位并补充反馈。")
    scope = SearchScope.model_validate(payload["plan"]["scope"])
    if payload.get("feedback"):
        # A visible demo fixture, never represented as natural-language understanding.
        scope.keywords = ["Python 后端"]
    return Decision(
        action="search",
        scope=scope,
        summary="演示：按已确认范围搜索；有反馈时使用示例关键词 Python 后端。",
    )


def demo_chat(payload: dict[str, Any]) -> Decision:
    """Visible demo fixture only; production intent selection belongs to the provider."""
    history: list[dict[str, Any]] = payload.get("conversation", [])
    user: dict[str, Any] = next(
        (m for m in reversed(history) if m["role"] == "user"), dict[str, Any]()
    )
    text = user.get("text", "")
    intent = user.get("intent")
    turn = [
        o
        for o in payload.get("observations", [])
        if o.get("version") == payload.get("turn_version")
    ]
    if intent == "progress" or any(w in text for w in ["进展", "哪些", "为什么", "结果"]):
        progress = next((o for o in reversed(turn) if o["action"] == "read_progress"), None)
        if progress is None:
            return Decision(
                action="read_progress", turn_intent="results", summary="演示：查看当前记录。"
            )
        return Decision(
            action="answer",
            turn_intent="results",
            summary="演示：已读取当前进展。",
            reply=(
                f"当前会话关联 **{len(progress['positions'])}** 个岗位，"
                f"已有 {progress['conversation_count']} 段招聘者沟通、"
                f"{progress['calendar_event_count']} 项日程。\n\n"
                "是否适合仍需结合岗位证据与个人资料判断。"
            ),
        )
    if intent == "analyze" or "分析" in text:
        pid = user.get("position_id")
        if not pid:
            return Decision(action="answer", summary="请选择已有岗位，或先到岗位页添加岗位。")
        if payload.get("confirmed") and payload.get("plan", {}).get("position_id") == pid:
            if any(o["action"] == "evaluation_result" for o in payload.get("observations", [])):
                return Decision(
                    action="answer",
                    summary="评估已完成，请打开岗位查看匹配、缺失、冲突和未知的证据。",
                )
            return Decision(
                action="evaluate",
                turn_intent="execute",
                position_id=pid,
                summary="演示：评估所选岗位。",
            )
        return Decision(
            action="propose_plan", position_id=pid, summary="仅评估选定岗位，不搜索或发送消息。"
        )
    joined = " ".join(m["text"] for m in history if m["role"] == "user")
    city = next((c for c in ["北京", "上海", "深圳", "杭州", "广州"] if c in text), None)
    city = city or next((c for c in ["北京", "上海", "深圳", "杭州", "广州"] if c in joined), None)
    if not city:
        return Decision(action="answer", summary="你希望在哪个城市找岗位？也可以先聊聊求职条件。")
    if (
        payload.get("confirmed")
        and city == payload.get("plan", {}).get("scope", {}).get("city")
        and intent != "conditions"
    ):
        if any(o["action"] == "search_result" for o in payload.get("observations", [])):
            return Decision(
                action="answer", summary="搜索已返回，请查看下方岗位；也可以追问结果或调整条件。"
            )
        return Decision(
            action="search",
            turn_intent="execute",
            scope=SearchScope.model_validate(payload["plan"]["scope"]),
            summary="演示：按确认范围找岗位。",
        )
    keyword = "前端" if "前端" in joined else "Python"
    return Decision(
        action="propose_plan",
        turn_intent="change",
        scope=SearchScope(keywords=[keyword], city=city),
        summary=f"演示计划：在{city}寻找{keyword}岗位，请确认范围。",
    )
