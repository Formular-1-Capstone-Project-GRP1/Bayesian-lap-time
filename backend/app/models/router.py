from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend.app.models.registry import (
    FeatureValue,
    ModelInputError,
    ModelNotFoundError,
    ModelOutputError,
    ModelRegistry,
    ModelUnavailableError,
)


class PredictionRequest(BaseModel):
    features: dict[str, FeatureValue]


def create_model_router(registry: ModelRegistry) -> APIRouter:
    router = APIRouter(prefix="/api/models", tags=["models"])

    @router.get("")
    def list_models() -> dict[str, Any]:
        models = registry.list_models()
        return {
            "available": registry.available_count > 0,
            "available_count": registry.available_count,
            "count": len(models),
            "data": models,
        }

    @router.post("/{model_id}/predict")
    def predict(model_id: str, request: PredictionRequest) -> dict[str, object]:
        try:
            return registry.predict(model_id, request.features)
        except ModelNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ModelUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ModelInputError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except ModelOutputError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    return router
