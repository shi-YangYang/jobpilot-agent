from __future__ import annotations

from decimal import Decimal
from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "JobPilot-Agent"
    database_url: str = "postgresql+asyncpg://jobpilot:jobpilot_local_only@db:5432/jobpilot"
    checkpoint_database_url: str = (
        "postgresql://jobpilot:jobpilot_local_only@db:5432/jobpilot?sslmode=disable"
    )
    llm_provider: str = "fake"
    llm_base_url: str = "https://api.deepseek.com"
    llm_model: str = "deepseek-v4-flash"
    llm_api_key: str = ""
    llm_timeout_seconds: float = 45.0
    llm_max_input_tokens: int = 30_000
    llm_max_output_tokens: int = 10_000
    llm_max_provider_requests: int = 9
    llm_input_cost_per_million_usd: Decimal = Field(default=Decimal("0"), ge=0)
    llm_output_cost_per_million_usd: Decimal = Field(default=Decimal("0"), ge=0)
    job_worker_concurrency: int = Field(default=1, ge=1, le=4)
    job_poll_interval_seconds: float = Field(default=0.25, ge=0.05, le=5)
    max_jd_characters: int = Field(default=30_000, ge=1_000, le=100_000)
    min_jd_characters: int = Field(default=40, ge=20, le=1_000)
    prompt_version: str = "job-analysis-v0.1"
    scoring_version: str = "match-v0.1"
    automation_master_key: str = ""
    companion_token_ttl_seconds: int = Field(default=900, ge=60, le=3600)
    companion_refresh_ttl_days: int = Field(default=30, ge=1, le=90)
    manual_pairing_enabled: bool = False
    desktop_runtime_managed: bool = False
    automation_max_evaluations: int = Field(default=50, ge=1, le=50)
    automation_max_contacts: int = Field(default=20, ge=1, le=20)
    boss_connector_compatible: bool = True

    @field_validator("llm_provider")
    @classmethod
    def validate_provider(cls, value: str) -> str:
        normalized = value.lower().strip()
        if normalized not in {"fake", "openai-compatible"}:
            raise ValueError("LLM_PROVIDER 必须为 fake 或 openai-compatible")
        return normalized

    @property
    def automation_available(self) -> bool:
        return bool(self.automation_master_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
