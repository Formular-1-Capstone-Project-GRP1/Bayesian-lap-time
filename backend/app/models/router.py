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

    @router.get("/lap_time/reference")
    def lap_time_reference(season: int, circuit: str, lap: int) -> dict[str, object]:
        """Field-pace reference recorded for a lap, to fill in reference_lap_s."""
        predictor = registry.get_predictor("lap_time")
        lookup = getattr(predictor, "reference_for", None)
        result = lookup(season, circuit, lap) if lookup else None
        if result is None:
            raise HTTPException(
                status_code=404,
                detail=f"No recorded field pace for lap {lap} at {circuit} in {season}.",
            )
        return {
            **result,
            "source": (
                "Median clean lap of the field over the 3 green-flag laps before "
                f"lap {lap} of the {result['season']} {result['event_name']}."
            ),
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
