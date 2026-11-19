"""Deterministic local provider for common job requests."""

from typing import Any

from app.agent.requests import requested_kind, supplies_search_detail
from app.agent.schemas import Decision, SearchScope
from app.agent.search_scope import SearchDetails


def demo_decision(payload: dict[str, Any]) -> Decision:
    history = [m for m in payload.get("conversation", []) if m["role"] == "user"]
    inputs = [
        payload.get("goal", ""),
        *(f["text"] for f in payload.get("feedback", [])),
        *(m["text"] for m in history),
    ]
    user: dict[str, Any] = history[-1] if history else {}
    text = inputs[-1]
    intent = requested_kind(text, user.get("intent"))
    turn = [
        o
        for o in payload.get("observations", [])
        if o.get("version") == payload.get("turn_version")
    ]
    if intent == "progress":
        progress = next((o for o in reversed(turn) if o["action"] == "read_progress"), None)
        if progress is None:
            return Decision(action="read_progress", turn_intent="results", summary="查看当前记录。")
        return Decision(
            action="answer",
            turn_intent="results",
            summary="已读取当前进展。",
            reply=(
                f"当前会话关联 **{len(progress['positions'])}** 个岗位，"
                f"已有 {progress['conversation_count']} 段招聘者沟通、"
                f"{progress['calendar_event_count']} 项日程。"
            ),
        )
    if intent == "conditions":
        return Decision(action="answer", turn_intent="change", summary="已记录本次要求。")
    if intent == "analyze":
        ids = payload.get("position_ids", [])
        pid = user.get("position_id") or next((p for p in ids if p in text), None)
        if not pid and len(ids) == 1 and any(w in text for w in ("这", "该", "它")):
            pid = ids[0]
        if not pid:
            listing = next((o for o in reversed(turn) if o["action"] == "find_positions"), None)
            if listing is None:
                return Decision(action="find_positions", summary="查找你提到的岗位。")
            named = [
                p for p in listing.get("positions", []) if p.get("title") and p["title"] in text
            ]
            if len(named) != 1:
                return Decision(action="answer", summary="你想分析哪个岗位？")
            pid = named[0]["id"]
        return Decision(
            action="evaluate", turn_intent="execute", position_id=pid, summary="正在分析所选岗位。"
        )
    details = SearchDetails.from_inputs(inputs)
    city, keyword = details.city, details.local_role()
    if intent != "search" and not (
        payload.get("pending_request") == "search"
        and supplies_search_detail(text, city, [keyword] if keyword else [])
    ):
        return Decision(action="answer", summary="你想了解什么岗位或求职进展？")
    if not city or not keyword:
        missing = (
            "岗位方向和城市" if not city and not keyword else "城市" if not city else "岗位方向"
        )
        return Decision(
            action="wait", question=f"你想找的{missing}是？", summary=f"需要{missing}。"
        )
    scope = SearchScope(city=city, keywords=[keyword])
    return Decision(
        action="search",
        turn_intent="execute",
        scope=scope,
        summary=f"正在查找{city}的{keyword}岗位。",
    )
