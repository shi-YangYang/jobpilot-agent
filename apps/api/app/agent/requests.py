"""Bind tools to the current user's request, independently of a model's proposed action."""

import re
from typing import Literal

RequestKind = Literal["search", "analyze", "progress", "conditions", "discuss"]
# Explicit menu choices and ordinary imperative wording are equivalent. Negative
# commands and informational questions take precedence even after a menu selection.
SEARCH = (
    r"搜(?:索|一下|一搜)?|找(?:找|一下|一找|寻)?|查找|查询|寻找|筛选|推荐|物色"
    r"|(?:看看|列出|列举|给我.{0,4}列|提供|整理一[下份]|帮我看看).{0,50}(?:职位|岗位|工作|机会)"
)
ANALYZE = r"评估|分析|匹配(?:一下|度)|对比.{0,12}岗位"
CANCEL = (
    r"(?:不用|不必|别|不要|先不|暂不|取消|停止|无需|不想|不需要|不再|禁止|不)"
    r"\s*(?:再|帮我|给我|自动|继续|去|开始|进行|做)*\s*"
)
QUESTION = (
    r"怎么|如何|为什么|能否介绍|能做什么|什么是|可以做什么|教程"
    r"|(?:只想|想先)了解|如果.{0,6}(?:搜|找)"
)
PROGRESS = (
    r"进展|进度|现有结果|已有(?:结果|成果)|(?:刚才|上次).{0,9}(?:找|搜)"
    r"|(?:搜|找)(?:到过|到的|到[了哪]|过)|(?:目前|当前).{0,6}(?:成果|结果)"
)
PREFERENCE = (
    r"(?:改成|改为|调整|更新|修改|记住).{0,12}(?:条件|偏好|城市|方向)"
    r"|(?:先|只)(?:记录|保存)|^(?:改成|改为|换成)"
)


def supplies_search_detail(text: str, city: str | None, keywords: list[str]) -> bool:
    if (
        not text.strip()
        or re.search(CANCEL + "(?:" + SEARCH + ")", text)
        or text.endswith(("吗", "？", "?"))
    ):
        return False
    return bool(
        (city and city in text)
        or any(word and word.casefold() in text.casefold() for word in keywords)
    )


def requested_kind(text: str, intent: str | None = None) -> RequestKind | None:
    if intent == "progress":
        return "progress"
    # A retraction supersedes an earlier command, even in the same message.
    withdrawal = list(
        re.finditer(
            r"算了|作罢|取消(?:本次)?(?:任务|操作|搜索|找岗|评估|分析|执行)|"
            + CANCEL
            + r"(?:执行|开始|运行|继续)",
            text,
        )
    )
    if withdrawal:
        text = text[withdrawal[-1].end() :]
        intent = None
        if not re.search(SEARCH + "|" + ANALYZE, text):
            return "discuss"
    if re.search(PROGRESS, text):
        return "progress"
    if intent == "conditions":
        return "conditions"
    polite_request = re.search(
        r"(?:能否|可否|可以|能不能|能|麻烦|请)(?:你)?(?:帮我|给我|替我)", text
    )
    if re.search(QUESTION, text) or (
        re.search(r"(?:吗|呢|么)[？?。！!]*$|[？?]$", text.strip()) and not polite_request
    ):
        return "discuss"
    # Each action is controlled by its latest affirmative or negative mention.
    choices: dict[str, bool] = {}
    for kind, verb in (("search", SEARCH), ("analyze", ANALYZE)):
        for match in re.finditer(verb, text):
            choices[kind] = re.search(CANCEL + r"$", text[: match.start()]) is None
    if re.search(PREFERENCE, text) and not re.search(r"(?:然后|并|重新|再)(?:找|搜)", text):
        return "conditions"
    if choices.get("search", intent == "search"):
        return "search"
    if choices.get("analyze", intent == "analyze"):
        return "analyze"
    return "discuss" if choices else None
