"""Resolve search parameters from the user's effective instructions before queueing a search."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal

from app.agent.schemas import SearchScope
from app.core.errors import AppError

CITIES = [
    "上海",
    "北京",
    "深圳",
    "杭州",
    "广州",
    "成都",
    "武汉",
    "南京",
    "苏州",
    "西安",
    "天津",
    "重庆",
    "合肥",
    "长沙",
    "郑州",
    "宁波",
    "青岛",
    "厦门",
    "福州",
    "东莞",
    "佛山",
    "珠海",
    "无锡",
    "济南",
    "大连",
    "沈阳",
    "长春",
    "哈尔滨",
    "昆明",
    "南宁",
    "南昌",
    "贵阳",
    "海口",
    "太原",
    "石家庄",
]
ROLES = [
    "SRE",
    "Python",
    "Java",
    "C++",
    "Golang",
    "前端",
    "后端",
    "全栈",
    "平台工程",
    "基础架构",
    "产品经理",
    "设计师",
    "数据分析",
    "算法",
    "测试",
    "运维",
    "销售",
    "运营",
    "开发",
]


# Split a correction into separate clauses so a superseded or negated location
# cannot be mistaken for the requested city simply because it appeared last.
CLAUSE = re.compile(r"[，,。；;！？!?\n]|(?:但(?:是)?|而是|这次|现在|改为|换成|改找|只找|只考虑)")
EXCLUDE = re.compile(r"(?:不(?:再)?(?:去|要|找|看|选|想去|考虑|接受)|排除|避开)")
MINUS = r"[-‐‑‒–—－~～至到]"
AMOUNT = r"(\d+(?:\.\d+)?)\s*([kK千万元]?)"
RANGE = re.compile(AMOUNT + r"\s*" + MINUS + r"\s*" + AMOUNT)
LOW = re.compile(r"(?:至少|不低于|最低|起薪)\s*" + AMOUNT)
HIGH = re.compile(r"(?:至多|不超过|最高|上限)\s*" + AMOUNT)
MIN_SUFFIX = re.compile(AMOUNT + r"\s*(?:起|及以上|以上)")
MAX_SUFFIX = re.compile(AMOUNT + r"\s*(?:以内|及以下|以下)")
UNITS = {"K": 1000, "千": 1000, "万": 10000}


def yuan(number: str, unit: str) -> int:
    return int(Decimal(number) * UNITS.get(unit.upper(), 1))


@dataclass
class SearchDetails:
    city: str | None = None
    positive: list[str] = field(default_factory=list[str])
    excluded_terms: set[str] = field(default_factory=set[str])
    excluded_companies: list[str] = field(default_factory=list[str])
    minimum: int | None = None
    maximum: int | None = None

    @classmethod
    def from_inputs(cls, inputs: list[str], proposed: SearchScope | None = None) -> SearchDetails:
        details = cls()
        cities = set(CITIES)
        if proposed:
            cities.add(proposed.city)
        for text in inputs:
            for clause in CLAUSE.split(text):
                clause = clause.strip()
                if not clause:
                    continue
                details.read_pay(clause)
                exclusion = EXCLUDE.search(clause)
                positive = clause[: exclusion.start()] if exclusion else clause
                negative = clause[exclusion.end() :] if exclusion else ""
                # In “北京不考虑” the object precedes the negation.
                if exclusion and not negative.strip():
                    negative, positive = positive, ""
                if positive:
                    details.positive.append(positive.casefold())
                mentions = [(positive.rindex(c), c) for c in cities if c in positive]
                if mentions:
                    details.city = max(mentions)[1]
                for term in re.split(r"[、/]|以及|或者", negative):
                    term = term.strip(" 的")
                    if not term:
                        continue
                    details.excluded_terms.add(term.casefold())
                    if details.city and details.city in term:
                        details.city = None
                    if term in cities or term in ROLES:
                        continue
                    company = (
                        (exclusion and exclusion.group() in {"排除", "避开", "不考虑", "不接受"})
                        or re.search(r"公司|外包|派遣", term)
                        or (proposed and term in proposed.excluded_companies)
                    )
                    if company and term not in details.excluded_companies:
                        details.excluded_companies.append(term)
        return details

    def read_pay(self, clause: str) -> None:
        if re.search(r"(?:月薪|薪资|工资|待遇)(?:范围)?(?:不限|不限制|无要求)", clause):
            self.minimum = self.maximum = None
            return
        span = RANGE.search(clause)
        if span and (span[2] or span[4] or re.search(r"薪|工资|待遇", clause)):
            self.minimum = yuan(span[1], span[2] or span[4])
            self.maximum = yuan(span[3], span[4] or span[2])
            return
        low = LOW.search(clause) or MIN_SUFFIX.search(clause)
        high = HIGH.search(clause) or MAX_SUFFIX.search(clause)
        if low and (low[2] or re.search(r"薪|工资|待遇", clause)):
            self.minimum = yuan(low[1], low[2])
        if high and (high[2] or re.search(r"薪|工资|待遇", clause)):
            self.maximum = yuan(high[1], high[2])

    def local_role(self) -> str | None:
        for text in reversed(self.positive):
            roles = [
                role
                for role in ROLES
                if role.casefold() in text and role.casefold() not in self.excluded_terms
            ]
            if roles:
                specific = [role for role in roles if role != "开发"]
                return max(specific or roles, key=lambda r: (text.rindex(r.casefold()), len(r)))
            match = re.search(r"(?:找|搜|列出|推荐|看看|做)(.{1,24}?)(?:的)?(?:岗位|职位)", text)
            if match:
                candidate = match[1].removeprefix(self.city or "").strip("的在 ")
                if candidate and candidate not in self.excluded_terms and len(candidate) <= 12:
                    return candidate
        return None

    def scope(self, keywords: list[str]) -> SearchScope:
        if not self.city:
            raise AppError(409, "scope_city_missing", "你希望在哪个城市找岗位？")
        words = [
            word.casefold()
            for keyword in keywords
            for word in re.split(r"[\s、,，/|]+", keyword)
            if word
        ]
        if not words or any(
            word in self.excluded_terms or not any(word in text for text in self.positive)
            for word in words
        ):
            raise AppError(409, "scope_role_missing", "你想找哪个方向的岗位？")
        # A later role request supersedes an earlier role. Different keywords
        # are alternatives in the connector, so each must match the current direction.
        for text in reversed(self.positive):
            if any(role.casefold() in text for role in (*ROLES, *words)):
                if any(
                    not any(part.casefold() in text for part in keyword.split())
                    for keyword in keywords
                ):
                    raise AppError(409, "scope_role_changed", "你想找哪个方向的岗位？")
                break
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise AppError(422, "scope_salary_range", "你希望的月薪范围是多少？")
        return SearchScope(
            keywords=keywords,
            city=self.city,
            salary_min=self.minimum,
            salary_max=self.maximum,
            excluded_companies=self.excluded_companies,
        )
