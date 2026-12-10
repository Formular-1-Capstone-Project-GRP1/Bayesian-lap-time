"""Model-based race strategy simulator.

For a recorded race, each tyre plan is driven lap by lap:

* The lap-time model predicts every green-flag lap for the chosen driver from
  the lap number, tyre compound and tyre age, scaled by the field's recorded
  pace in that race (the same reference the model was trained with).
* The Safety Car and VSC models give a deployment probability for each lap.
  Many races are simulated with random neutralisations drawn from those
  probabilities. Every plan sees the same random neutralisations in each
  simulated race, so differences come from the plans and not from luck.
* A pit stop costs the user's pit-loss figure, less under a Safety Car or VSC.
  Optionally, a stop due within a few laps moves forward to pit under the
  neutralisation, as teams usually do.

The result is a win probability and a range of total race times per plan.
It is a what-if for a race that already happened, not a forecast.
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass

import numpy as np
import pandas as pd

SC_LAPS = 4                 # typical Safety Car period, laps
VSC_LAPS = 2                # typical VSC period, laps
SC_LAP_FACTOR = 1.40        # lap time under Safety Car vs racing
VSC_LAP_FACTOR = 1.30       # lap time under VSC vs racing
SC_PIT_FACTOR = 0.50        # share of the normal pit loss under a Safety Car
VSC_PIT_FACTOR = 0.65       # share of the normal pit loss under a VSC
REACT_WINDOW = 8            # move a stop due within this many laps to the neutralisation
MIN_STINT = 5               # never make a stint shorter than this by moving a stop
DRY_COMPOUNDS = {"SOFT", "MEDIUM", "HARD"}

ASSUMPTIONS = (
    "Green-flag lap times come from the lap-time model for the selected driver, "
    "scaled by the field's recorded pace lap by lap in this race.",
    "Safety Car and VSC periods are drawn at random from the Safety Car and VSC "
    "models' per-lap probabilities; every plan faces the same draws.",
    f"A Safety Car lasts {SC_LAPS} laps and a VSC {VSC_LAPS} laps. Laps under them are "
    f"{SC_LAP_FACTOR - 1:.0%} and {VSC_LAP_FACTOR - 1:.0%} slower, and a stop under them costs "
    f"{SC_PIT_FACTOR:.0%} and {VSC_PIT_FACTOR:.0%} of the normal pit loss.",
    "Traffic, overtaking difficulty, tyre cliffs beyond the recorded data, weather "
    "changes and car damage are not modelled.",
)


class StrategyInputError(ValueError):
    """The request cannot be simulated (bad plan or missing race data)."""


@dataclass(frozen=True)
class Plan:
    name: str
    compounds: tuple[str, ...]
    stops: tuple[int, ...]


# Small cache of lap-time grids: predicting a full race for one compound is the
# slow step, and users usually re-run the same race with different pit laps.
_GRID_CACHE: "OrderedDict[tuple, np.ndarray]" = OrderedDict()
_GRID_CACHE_SIZE = 48


def _lap_time_grid(lap_model, context: dict, driver: dict, compound: str) -> np.ndarray:
    """grid[lap, age] = predicted green-flag lap time (s); NaN where age > lap."""
    key = (id(lap_model), context["year"], context["round"], driver["driver"], compound)
    if key in _GRID_CACHE:
        _GRID_CACHE.move_to_end(key)
        return _GRID_CACHE[key]
    laps = int(context["total_laps"])
    reference = np.asarray(context["lap_reference"], dtype=float)
    lap_index, age_index = np.tril_indices(laps)  # age <= lap, both 0-based
    lap = lap_index + 1
    age = age_index + 1
    weather = context.get("weather", {})
    rows = pd.DataFrame({
        "Driver": driver["driver"],
        "Team": driver["team"],
        "circuit": context["circuit"],
        "Compound": compound,
        "year": context["year"],
        "LapNumber": lap,
        "laps_remaining": laps - lap,
        "race_progress": lap / laps,
        "TyreLife": age,
        "FreshTyre": 1,
        "AirTemp": weather.get("AirTemp", 25.0),
        "TrackTemp": weather.get("TrackTemp", 35.0),
        "Humidity": weather.get("Humidity", 50.0),
        "Pressure": weather.get("Pressure", 1010.0),
        "WindSpeed": weather.get("WindSpeed", 1.5),
        "WindDirection": weather.get("WindDirection", 180.0),
        "Rainfall": 0,
        "gap_ahead_s": 10.0,
        "min_since_neutral": 45.0,
        "grid_pos": driver["grid_pos"],
        "team_grid_mean": driver["team_grid_mean"],
        "drs_enabled": (lap > 2).astype(int),
        "slippery_recent": 0,
        "rain_risk_pct": 0.0,
    })
    ratios = lap_model.predict_ratio_frame(rows)
    grid = np.full((laps + 1, laps + 1), np.nan)
    grid[lap, age] = ratios * reference[lap]
    _GRID_CACHE[key] = grid
    while len(_GRID_CACHE) > _GRID_CACHE_SIZE:
        _GRID_CACHE.popitem(last=False)
    return grid


def _plan_lap_times(grids: dict[str, np.ndarray], plan: Plan, stops: tuple[int, ...], laps: int) -> np.ndarray:
    """Green-flag time of every lap (index 1..laps) for a plan with these stops."""
    lap = np.arange(1, laps + 1)
    stint = np.searchsorted(np.asarray(stops), lap, side="left")  # stops before this lap
    last_stop = np.concatenate([[0], stops])[stint]
    age = lap - last_stop
    times = np.empty(laps)
    for index, compound in enumerate(plan.compounds):
        mask = stint == index
        times[mask] = grids[compound][lap[mask], age[mask]]
    return times


def _react(stops: tuple[int, ...], starts: list[int], laps: int) -> tuple[tuple[int, ...], bool]:
    """Move the next stop due within REACT_WINDOW laps of a neutralisation onto it."""
    moved = False
    current = list(stops)
    for start in starts:
        if start < 2 or start >= laps:
            continue
        for index, stop in enumerate(current):
            if stop < start:
                continue
            previous = current[index - 1] if index else 0
            if 0 < stop - start <= REACT_WINDOW and start - previous >= MIN_STINT:
                current[index] = start
                moved = True
            break
    return tuple(current), moved


def simulate(
    *,
    lap_model,
    safety_car_model,
    vsc_model,
    context: dict,
    driver_code: str | None,
    plans: list[Plan],
    pit_loss_seconds: float,
    simulations: int = 500,
    react_to_neutralisations: bool = True,
    seed: int = 2026,
) -> dict:
    laps = int(context["total_laps"])
    drivers = context.get("drivers") or []
    if not drivers:
        raise StrategyInputError("This race has no recorded drivers to simulate.")
    driver = next((item for item in drivers if item["driver"] == driver_code), None) if driver_code else drivers[0]
    if driver is None:
        raise StrategyInputError(f"Driver '{driver_code}' did not take part in this race.")
    allowed = set(getattr(lap_model, "input_categories", {}).get("Compound", ())) or DRY_COMPOUNDS
    warnings: dict[str, list[str]] = {}
    for plan in plans:
        if len(plan.compounds) != len(plan.stops) + 1:
            raise StrategyInputError(f"Plan '{plan.name}' needs one compound per stint.")
        unknown = [compound for compound in plan.compounds if compound not in allowed]
        if unknown:
            raise StrategyInputError(f"Plan '{plan.name}': unknown compound {unknown[0]}.")
        if any(stop < 1 or stop >= laps for stop in plan.stops) or list(plan.stops) != sorted(set(plan.stops)):
            raise StrategyInputError(
                f"Plan '{plan.name}': pit laps must be different, in order, and between 1 and {laps - 1}."
            )
        notes = []
        dry = {compound for compound in plan.compounds if compound in DRY_COMPOUNDS}
        if dry and dry == set(plan.compounds) and len(dry) < 2:
            notes.append("Uses only one dry compound; the rules require two in a dry race.")
        warnings[plan.name] = notes

    grids = {
        compound: _lap_time_grid(lap_model, context, driver, compound)
        for compound in sorted({c for plan in plans for c in plan.compounds})
    }

    # Per-lap neutralisation probabilities. Previous-lap flags are green: a new
    # period is only drawn while racing. Field tyre age is approximated by the
    # average age across the plans being compared.
    lap = np.arange(1, laps + 1)
    green_ages = np.mean(
        [lap - np.concatenate([[0], plan.stops])[np.searchsorted(np.asarray(plan.stops), lap, side="left")]
         for plan in plans],
        axis=0,
    )
    event_rows = pd.DataFrame({
        "LapNumber": lap,
        "PrevLap_Avg_TyreLife": np.concatenate([[1.0], green_ages[:-1]]),
        "Prev_Yellow_Flag": 0, "Prev_Safety_Car": 0, "Prev_Red_Flag": 0,
        "Prev_VSC": 0, "Prev_VSC_Ending": 0, "Prev_VSC_Cooldown": 0,
    })
    p_sc = np.clip(safety_car_model.predict_proba_frame(event_rows), 0, 1)
    p_vsc = np.clip(vsc_model.predict_proba_frame(event_rows), 0, 1)

    rng = np.random.default_rng(seed)
    totals = np.zeros((simulations, len(plans)))
    moved_counts = np.zeros(len(plans))
    sc_counts = np.zeros(simulations)
    vsc_counts = np.zeros(simulations)
    for sim in range(simulations):
        state = np.zeros(laps + 2, dtype=np.int8)  # 0 racing, 1 SC, 2 VSC (index = lap)
        starts: list[int] = []
        draws = rng.random((laps + 1, 2))
        current = 1
        while current <= laps:
            if draws[current, 0] < p_sc[current - 1]:
                state[current:current + SC_LAPS] = 1
                starts.append(current)
                sc_counts[sim] += 1
                current += SC_LAPS
            elif draws[current, 1] < p_vsc[current - 1]:
                state[current:current + VSC_LAPS] = 2
                starts.append(current)
                vsc_counts[sim] += 1
                current += VSC_LAPS
            else:
                current += 1
        factor = np.where(state[1:laps + 1] == 1, SC_LAP_FACTOR, np.where(state[1:laps + 1] == 2, VSC_LAP_FACTOR, 1.0))
        for index, plan in enumerate(plans):
            stops, moved = _react(plan.stops, starts, laps) if react_to_neutralisations else (plan.stops, False)
            moved_counts[index] += moved
            race_time = float(np.sum(_plan_lap_times(grids, plan, stops, laps) * factor))
            for stop in stops:
                share = SC_PIT_FACTOR if state[stop] == 1 else VSC_PIT_FACTOR if state[stop] == 2 else 1.0
                race_time += pit_loss_seconds * share
            totals[sim, index] = race_time

    best = totals.min(axis=1, keepdims=True)
    winners = np.argmin(totals, axis=1)
    results = []
    for index, plan in enumerate(plans):
        green_times = _plan_lap_times(grids, plan, plan.stops, laps)
        bounds = [0, *plan.stops, laps]
        stints = []
        for stint_index, compound in enumerate(plan.compounds):
            start, end = bounds[stint_index] + 1, bounds[stint_index + 1]
            stint_times = green_times[start - 1:end]
            stints.append({
                "compound": compound,
                "start_lap": start,
                "end_lap": end,
                "lap_count": end - start + 1,
                "first_lap_seconds": round(float(stint_times[0]), 3),
                "last_lap_seconds": round(float(stint_times[-1]), 3),
                "average_lap_seconds": round(float(stint_times.mean()), 3),
            })
        column = totals[:, index]
        results.append({
            "name": plan.name,
            "compounds": list(plan.compounds),
            "pit_stop_laps": list(plan.stops),
            "pit_stop_count": len(plan.stops),
            "race_laps": laps,
            "win_probability": round(float(np.mean(winners == index)), 4),
            "median_total_seconds": round(float(np.median(column)), 3),
            "p10_total_seconds": round(float(np.percentile(column, 10)), 3),
            "p90_total_seconds": round(float(np.percentile(column, 90)), 3),
            "median_gap_to_best_seconds": round(float(np.median(column - best[:, 0])), 3),
            "no_neutralisation_total_seconds": round(float(green_times.sum() + pit_loss_seconds * len(plan.stops)), 3),
            "stop_moved_share": round(float(moved_counts[index] / simulations), 4),
            "lap_times_seconds": [round(float(value), 3) for value in green_times],
            "stints": stints,
            "warnings": warnings[plan.name],
        })
    results.sort(key=lambda item: (-item["win_probability"], item["median_total_seconds"]))
    return {
        "available": True,
        "type": "model_based_monte_carlo",
        "season": context["year"],
        "round": context["round"],
        "circuit": context["circuit"],
        "event_name": context.get("event_name"),
        "race_laps": laps,
        "driver": driver["driver"],
        "team": driver["team"],
        "simulations": simulations,
        "pit_loss_seconds": pit_loss_seconds,
        "react_to_neutralisations": react_to_neutralisations,
        "neutralisations": {
            "races_with_safety_car_share": round(float(np.mean(sc_counts > 0)), 4),
            "races_with_vsc_share": round(float(np.mean(vsc_counts > 0)), 4),
            "mean_safety_cars": round(float(sc_counts.mean()), 3),
            "mean_vscs": round(float(vsc_counts.mean()), 3),
        },
        "assumptions": list(ASSUMPTIONS),
        "data": results,
    }
