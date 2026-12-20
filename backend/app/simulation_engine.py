"""
SIG-ARIC — Moteur de simulation déterministe & évaluation de résilience (Python / NetworkX).
Architecture cible Phase 3–6 alignée sur le schéma PostgreSQL/PostGIS (Phase 2).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List
import networkx as nx


@dataclass
class ServiceNode:
    id: str
    code: str
    sector_code: str
    essentiality_tier: int
    vital_threshold: float
    autonomy_hours: float


@dataclass
class DependencyEdge:
    id: str
    upstream_id: str
    downstream_id: str
    intensity: float
    threshold: float
    temporal_lag_min: int
    autonomy_hours: float
    substitutability: float


def build_multilayer_graph(services: List[ServiceNode], edges: List[DependencyEdge]) -> nx.DiGraph:
    g = nx.DiGraph()
    for s in services:
        g.add_node(
            s.id,
            code=s.code,
            sector=s.sector_code,
            tier=s.essentiality_tier,
            vital_threshold=s.vital_threshold,
            autonomy_hours=s.autonomy_hours,
        )
    for e in edges:
        if e.upstream_id == e.downstream_id:
            continue
        g.add_edge(
            e.upstream_id,
            e.downstream_id,
            id=e.id,
            intensity=max(0.0, min(1.0, e.intensity)),
            threshold=max(0.0, min(1.0, e.threshold)),
            lag_min=max(0, e.temporal_lag_min),
            autonomy_hours=max(0.0, e.autonomy_hours),
            substitutability=max(0.0, min(1.0, e.substitutability)),
        )
    return g


def compute_feedback_cycles(graph: nx.DiGraph) -> List[List[str]]:
    return [cycle for cycle in nx.simple_cycles(graph) if len(cycle) >= 2]


def run_discrete_simulation(
    graph: nx.DiGraph,
    faults: Dict[str, float],
    horizon_hours: int = 48,
    step_min: int = 30,
    enable_backups: bool = True,
) -> dict:
    """Propagation déterministe bornée prenant en compte seuils, latences et tampons d'autonomie."""
    steps = int((horizon_hours * 60) / step_min)
    buffers = {
        (u, v): (data["autonomy_hours"] * 60.0 if enable_backups else 0.0)
        for u, v, data in graph.edges(data=True)
    }
    history: List[Dict[str, float]] = []

    for step in range(steps + 1):
        elapsed = step * step_min
        current: Dict[str, float] = {}
        for node_id in graph.nodes:
            cap = 1.0 - max(0.0, min(1.0, faults.get(node_id, 0.0))) if elapsed < horizon_hours * 60 * 0.5 else 1.0
            dep_min = 1.0
            for u, _, data in graph.in_edges(node_id, data=True):
                lag_steps = max(1, round(data["lag_min"] / step_min))
                up_q = history[step - lag_steps][u] if step >= lag_steps else 1.0
                if up_q < data["threshold"]:
                    deficit = (data["threshold"] - up_q) / max(data["threshold"], 1e-3)
                    rem = buffers[(u, node_id)]
                    if rem > 0:
                        buffers[(u, node_id)] = max(0.0, rem - step_min)
                        deficit *= 0.12
                    loss = deficit * data["intensity"] * (1.0 - data["substitutability"] * 0.55)
                    dep_min = min(dep_min, max(0.0, 1.0 - loss))
            current[node_id] = round(min(cap, dep_min), 3)
        history.append(current)

    critical_breaches = [
        node_id
        for node_id, attrs in graph.nodes(data=True)
        if attrs["tier"] == 1 and min(h[node_id] for h in history) < attrs["vital_threshold"]
    ]
    return {
        "steps": steps,
        "has_critical_failure": len(critical_breaches) > 0,
        "critical_breaches": critical_breaches,
        "final_state": history[-1],
    }
