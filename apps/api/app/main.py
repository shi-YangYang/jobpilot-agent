from __future__ import annotations

import logging
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import APIRouter, FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response

from app.agent import chat  # noqa: F401
from app.agent.router import router as agent_router
from app.agent.workflow import GoalWorker
from app.automation.router import companion_router
from app.automation.router import router as automation_router
from app.automation.service import recover_expired_actions, validate_desktop_encryption_key
from app.core.config import get_settings
from app.core.database import database_ready, engine
from app.core.errors import AppError, ErrorResponse, FieldError, app_error_handler
from app.evaluation.router import router as evaluation_router
from app.evaluation.worker import EvaluationWorker
from app.position.router import router as position_router
from app.profile.router import router as profile_router
from app.providers.factory import create_provider
from app.schemas import HealthRead, ProviderConfigRead
from app.standalone.model_settings import router as model_settings_router

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("jobpilot")
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    if settings.desktop_runtime_managed:
        from app.core.database import SessionFactory

        async with SessionFactory() as session:
            await validate_desktop_encryption_key(session, settings)
    provider = create_provider(settings)
    worker = EvaluationWorker(settings, provider)
    app.state.worker = worker
    await worker.start()
    goal_worker = GoalWorker(provider, settings, worker.checkpointer)
    app.state.goal_worker = goal_worker
    await goal_worker.start()
    if settings.automation_available:
        from app.core.database import SessionFactory

        async with SessionFactory() as session:
            await recover_expired_actions(session, settings)
    try:
        yield
    finally:
        await goal_worker.stop()
        await worker.stop()
        await engine.dispose()


app = FastAPI(
    title="JobPilot-Agent API",
    version="0.3.0",
    description="本地单用户岗位评估与受控求职自动化 API",
    lifespan=lifespan,
)


@app.middleware("http")
async def request_context(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    request_id = request.headers.get("X-Request-ID", str(uuid4()))[:100]
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    return response


@app.exception_handler(AppError)
async def handle_app_error(request: Request, error: AppError) -> JSONResponse:
    return await app_error_handler(request, error)


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, error: RequestValidationError) -> JSONResponse:
    fields = [
        FieldError(
            field=".".join(str(part) for part in issue["loc"] if part not in {"body", "header"}),
            message=str(issue["msg"]),
        )
        for issue in error.errors()
    ]
    body = ErrorResponse(
        code="validation_error",
        message="提交的数据格式不正确，请检查后重试。",
        field_errors=fields,
        retryable=False,
        request_id=request.state.request_id,
    )
    return JSONResponse(status_code=422, content=body.model_dump(mode="json"))


api = APIRouter(prefix="/api")


@api.get("/health/live", response_model=HealthRead, tags=["health"])
async def live() -> HealthRead:
    return HealthRead(status="ok", automation_available=settings.automation_available)


@api.get(
    "/health/ready",
    response_model=HealthRead,
    responses={status.HTTP_503_SERVICE_UNAVAILABLE: {"model": HealthRead}},
    tags=["health"],
)
async def ready(request: Request) -> HealthRead | JSONResponse:
    worker = getattr(request.app.state, "worker", None)
    is_ready = await database_ready() and isinstance(worker, EvaluationWorker) and worker.ready
    if not is_ready:
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "automation_available": settings.automation_available,
                "automation_reason": (
                    None if settings.automation_available else "automation_master_key_missing"
                ),
            },
        )
    return HealthRead(
        status="ok",
        automation_available=settings.automation_available,
        automation_reason=None
        if settings.automation_available
        else "automation_master_key_missing",
    )


@api.get("/config/provider", response_model=ProviderConfigRead, tags=["config"])
async def provider_config() -> ProviderConfigRead:
    using_fake = settings.llm_provider == "fake"
    return ProviderConfigRead(
        provider=settings.llm_provider,
        model="jobpilot-fake-v0.1" if using_fake else settings.llm_model,
        configured=using_fake or bool(settings.llm_api_key),
        using_fake=using_fake,
    )


api.include_router(model_settings_router)
api.include_router(agent_router)
api.include_router(profile_router)
api.include_router(evaluation_router)
api.include_router(position_router)
api.include_router(automation_router)
api.include_router(companion_router)
app.include_router(api)
