"""
SIG-ARIC — API REST FastAPI (cible production PostgreSQL/PostGIS).
Toutes les requêtes SQL sont strictement paramétrées (psycopg).
"""

from __future__ import annotations

<<<<<<< HEAD
import hmac
=======
>>>>>>> aac4461a9bf867f33bdc92ff0ac03dc87426b3ce
import os
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

app = FastAPI(
    title="SIG-ARIC API",
    version="1.0.0",
    description="Système d'Information Géographique Intelligent pour l'Analyse de la Résilience des Infrastructures Critiques.",
)

ALLOWED_ROLES = {"ADMIN_SEC", "ANALYST_GIS", "MODELER", "DECISION", "AUDITOR"}


def resolve_actor(
    x_sig_role: str = Header(default="AUDITOR"),
    x_sig_wilaya: Optional[str] = Header(default=None),
<<<<<<< HEAD
    x_internal_token: Optional[str] = Header(default=None),
) -> Dict[str, Optional[str]]:
    """Les en-têtes de rôle ne sont acceptés que d'une passerelle de confiance.

    Fail-closed : sans API_INTERNAL_TOKEN côté serveur, ou si le jeton fourni
    diffère, la requête est refusée (les en-têtes X-Sig-* seuls sont usurpables).
    """
    expected = os.environ.get("API_INTERNAL_TOKEN", "")
    if not expected or not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Jeton interne requis.")
=======
) -> Dict[str, Optional[str]]:
>>>>>>> aac4461a9bf867f33bdc92ff0ac03dc87426b3ce
    if x_sig_role not in ALLOWED_ROLES:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Rôle non reconnu.")
    return {"role": x_sig_role, "wilaya": x_sig_wilaya}


class SimulationFault(BaseModel):
    target_service_id: str
    degradation_ratio: float = Field(ge=0.0, le=1.0)
    duration_min: int = Field(gt=0, le=10080)


class SimulationPayload(BaseModel):
    scenario_name: str = Field(min_length=3, max_length=160)
    faults: List[SimulationFault] = Field(min_length=1)
    horizon_hours: int = Field(default=48, ge=6, le=168)
    time_step_min: int = Field(default=30, ge=15, le=120)
    enable_backups: bool = True


@app.get("/api/v1/health")
def health() -> dict:
    return {
        "status": "ok",
        "environment": os.getenv("SIGARIC_ENV", "DEMO"),
        "db_configured": bool(os.getenv("DB_DSN")),
    }


@app.get("/api/v1/infrastructures")
def list_infrastructures(actor: Dict[str, Optional[str]] = Depends(resolve_actor)) -> dict:
    return {
        "actor_role": actor["role"],
        "wilaya_scope": actor["wilaya"],
        "note": "Brancher ici la vue PostGIS inventory.vw_infrastructure_overview avec filtrage ABAC.",
        "items": [],
    }


@app.post("/api/v1/simulations/run")
def run_simulation(
    payload: SimulationPayload,
    actor: Dict[str, Optional[str]] = Depends(resolve_actor),
) -> dict:
    if actor["role"] not in {"ADMIN_SEC", "MODELER", "DECISION"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permission simulation:run requise.")
    return {
        "scenario_name": payload.scenario_name,
        "engine_version": "det-v1.0.0",
        "status": "READY_FOR_POSTGIS_BINDING",
    }
