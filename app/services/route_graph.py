"""NetworkX multi-stop delivery ordering built on top of pairwise route matrices."""

from typing import Optional

import networkx as nx

from app.schemas.routes import ResolvedLocation, SuggestedStopOrder


def _build_weighted_graph(
    distance_matrix_km: list[list[Optional[float]]],
    duration_matrix_min: list[list[Optional[float]]],
) -> nx.DiGraph:
    n = len(distance_matrix_km)
    g = nx.DiGraph()
    for i in range(n):
        g.add_node(i)
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            d = distance_matrix_km[i][j]
            t = duration_matrix_min[i][j]
            if d is None or t is None:
                continue
            g.add_edge(i, j, weight=t, distance_km=d, duration_min=t)
    return g


def _nearest_neighbor_order(
    g: nx.DiGraph,
    start_idx: int,
    fixed_end_idx: Optional[int] = None,
) -> list[int]:
    """Deterministic greedy nearest-neighbor traversal over the NetworkX graph."""
    unvisited = [n for n in g.nodes if n != start_idx and n != fixed_end_idx]
    order = [start_idx]
    current = start_idx

    while unvisited:
        candidates = [n for n in unvisited if g.has_edge(current, n)]
        if not candidates:
            # Fall back to remaining order if graph has missing edges
            order.extend(unvisited)
            break
        nxt = min(candidates, key=lambda n: g[current][n]["weight"])
        order.append(nxt)
        unvisited.remove(nxt)
        current = nxt

    if fixed_end_idx is not None and fixed_end_idx != start_idx:
        order.append(fixed_end_idx)
    return order


def _compute_order_totals(
    g: nx.DiGraph,
    order: list[int],
) -> tuple[float, float]:
    total_km = 0.0
    total_min = 0.0
    for i in range(len(order) - 1):
        u, v = order[i], order[i + 1]
        if g.has_edge(u, v):
            total_km += float(g[u][v]["distance_km"])
            total_min += float(g[u][v]["duration_min"])
    return round(total_km, 2), round(total_min, 1)


def compute_tsp_stop_order(
    locations: list[ResolvedLocation],
    distance_matrix_km: list[list[Optional[float]]],
    duration_matrix_min: list[list[Optional[float]]],
    fixed_end: bool = False,
) -> Optional[SuggestedStopOrder]:
    """
    Order stops starting at index 0 using NetworkX.

    - For 2 stops, returns [0, 1] directly.
    - For 3+ stops without fixed_end, uses NetworkX `traveling_salesman_problem` (greedy)
      rotated to begin at index 0 (open tour: drops the return leg back to depot).
    - For fixed_end (origin -> waypoints -> destination), uses nearest-neighbor over NetworkX edges.
    """
    n = len(locations)
    if n < 2 or len(distance_matrix_km) != n or len(duration_matrix_min) != n:
        return None

    g = _build_weighted_graph(distance_matrix_km, duration_matrix_min)
    if n == 2:
        order = [0, 1]
        algo = "direct"
    elif fixed_end:
        order = _nearest_neighbor_order(g, start_idx=0, fixed_end_idx=n - 1)
        algo = "networkx_nearest_neighbor"
    else:
        try:
            # Convert to undirected view for greedy TSP approximation when complete
            ug = g.to_undirected()
            cycle = nx.approximation.greedy_tsp(ug, weight="weight", source=0)
            # Remove trailing return-to-depot node for an open delivery sequence
            order = cycle[:-1] if len(cycle) > 1 and cycle[-1] == cycle[0] else cycle
            algo = "networkx_greedy_tsp"
        except Exception:
            order = _nearest_neighbor_order(g, start_idx=0)
            algo = "networkx_nearest_neighbor"

    total_km, total_min = _compute_order_totals(g, order)
    order_ids = [
        locations[i].id if locations[i].id else f"loc-{i}" for i in order
    ]
    return SuggestedStopOrder(
        order_indices=order,
        order_ids=order_ids,
        total_distance_km=total_km,
        total_duration_min=total_min,
        algorithm=algo,
    )
