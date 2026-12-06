# Data Inventory and Audit

Generated: 2026-12-01T08:11:45.072610+00:00

The audit includes 1 supported file(s) discovered recursively under `combined/`; exact duplicates are registered for provenance and are not copied into integrated data. The audit also covers supported files under `backend/data/raw/`, `processed/`, `external/`, `synthetic/`, and `metadata/`.

Raw files are never modified. The pipeline retains missing and suspicious values, reports exact duplicates, and creates separate standardized copies.

## Classification summary

| Classification | Meaning |
| --- | --- |
| Cleaned and ready for integration | Required canonical fields exist and the processed file has no missing or duplicate cells. |
| Partially cleaned | Schema is recognizable, but quality issues still need review. |
| Raw or uncleaned | Structured source data without a verified cleaning history. |
| Incomplete or unsuitable for immediate use | File cannot load, is empty, or lacks required schema fields. |
| Duplicate or overlapping dataset | Same entity, seasons, and row count are present in another format; values are not assumed identical. |

## Dataset use and follow-up

| Dataset type | Contents and use | Application module | Follow-up |
| --- | --- | --- | --- |
| `ingestion_log` | Per-round row-count metadata from a previous data collection process. Coverage checks and traceability only; not race facts. | Ingestion diagnostics only | Document generation source and reconcile counts with data files. |
| `laps` | Lap timing, driver, tyre, and pit-in/out markers. Lap replay, tyre analysis, and strategy. | Lap-time and strategy data | Resolve suspicious lap times and missing timing/tyre fields; validate driver identity. |
| `race_control` | Timestamped race-control messages, flags, and driver references. Race events and future neutralization analysis. | Race events; future SC/VSC reconstruction | Review duplicate messages and sparse optional fields; validate timestamps. |
| `results` | Race classification, driver/team details, and starting grid. Race results, driver/constructor lookups, and grid positions. | Results, drivers, constructors, starting grid | Verify missing qualifying/race times and stable IDs; only Race sessions are present. |
| `session_status` | Timestamped race-session state changes. Session timeline and race-duration context. | Session timeline | Confirm source provenance and whether non-race sessions are required. |
| `track_status` | Timestamped track-status codes and messages. Track-condition timelines and future SC/VSC reconstruction. | Track-state timeline | Document status-code meanings and review exact duplicate rows. |
| `unknown` | A supported-format file whose table shape is not recognized. None until its schema and meaning are reviewed. | No module until mapped | Provide a schema or mapping before integration. |
| `weather` | Session weather and track measurements. Weather joins for lap-time and strategy analysis. | Weather/track-condition joins | Validate units, measurement ranges, and source provenance. |

## Files discovered

| File | Format | Rows × columns | Missing cells | Exact duplicates | Driver IDs by source column | Seasons | Circuits / events | Sessions | Classification |
| --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |
| `combined/combined/cleaned session/cleaned_session.csv` | csv | 606 × 10 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Duplicate or overlapping dataset |
| `metadata/combine_log.csv` | csv | 114 × 11 | 113 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 0 locations / 0 event names | Race | Incomplete or unsuitable for immediate use |
| `processed/analysis/race_level_summary.csv` | csv | 114 × 28 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 28 locations / 29 event names | none | Cleaned and ready for integration |
| `processed/analysis/results_clean.csv` | csv | 2278 × 41 | 3320 | 0 | driver_id: 35, driver_number: 38 | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/analysis/track_status_clean.csv` | csv | 1025 × 13 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 28 locations / 29 event names | none | Incomplete or unsuitable for immediate use |
| `processed/analysis/weather_clean.csv` | csv | 18432 × 15 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 28 locations / 29 event names | none | Cleaned and ready for integration |
| `processed/integrated/laps.csv` | csv | 125046 × 56 | 625713 | 0 | driver_number: 38, driver_code: 35, DriverNumber: 38, Driver: 35 | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/integrated/race_control.csv` | csv | 10191 × 31 | 68900 | 4 | driver_number: 36, RacingNumber: 36 | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/integrated/results.csv` | csv | 2278 × 46 | 8978 | 0 | driver_id: 35, driver_number: 38, driver_code: 35, DriverId: 35, DriverNumber: 38 | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/integrated/session_status.csv` | csv | 606 × 17 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Cleaned and ready for integration |
| `processed/integrated/track_status.csv` | csv | 1338 × 19 | 0 | 6 | none | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/integrated/weather.csv` | csv | 18432 × 29 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Cleaned and ready for integration |
| `processed/race_control/all_race_control_cleaned.csv` | csv | 10187 × 17 | 34435 | 0 | driver_number: 36, RacingNumber: 36 | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Partially cleaned |
| `processed/session_status/cleaned_session.csv` | csv | 606 × 10 | 0 | 0 | none | 2021, 2022, 2023, 2024, 2025 | 30 locations / 29 event names | Race | Cleaned and ready for integration |
| `raw/csv/laps_2021.csv` | csv | 23756 × 39 | 71875 | 0 | driver_number: 21, driver_code: 21, DriverNumber: 21, Driver: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/laps_2022.csv` | csv | 23577 × 39 | 73216 | 0 | driver_number: 22, driver_code: 22, DriverNumber: 22, Driver: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/laps_2023.csv` | csv | 24420 × 39 | 73826 | 0 | driver_number: 22, driver_code: 22, DriverNumber: 22, Driver: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/laps_2024.csv` | csv | 26604 × 39 | 80169 | 0 | driver_number: 25, driver_code: 24, DriverNumber: 25, Driver: 24 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/laps_2025.csv` | csv | 26689 × 39 | 82493 | 0 | driver_number: 21, driver_code: 21, DriverNumber: 21, Driver: 21 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/race_control_2021.csv` | csv | 2035 × 17 | 6022 | 0 | driver_number: 21, RacingNumber: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/race_control_2022.csv` | csv | 1998 × 17 | 6827 | 0 | driver_number: 22, RacingNumber: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/race_control_2023.csv` | csv | 1849 × 17 | 6773 | 2 | driver_number: 22, RacingNumber: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/race_control_2024.csv` | csv | 2131 × 17 | 7201 | 2 | driver_number: 22, RacingNumber: 22 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/race_control_2025.csv` | csv | 2178 × 17 | 7627 | 0 | driver_number: 20, RacingNumber: 20 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/results_2021.csv` | csv | 440 × 30 | 1990 | 0 | driver_id: 21, driver_number: 21, driver_code: 21, DriverId: 21, DriverNumber: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/results_2022.csv` | csv | 440 × 30 | 1512 | 0 | driver_id: 22, driver_number: 22, driver_code: 22, DriverId: 22, DriverNumber: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/results_2023.csv` | csv | 440 × 30 | 1402 | 0 | driver_id: 22, driver_number: 22, driver_code: 22, DriverId: 22, DriverNumber: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/results_2024.csv` | csv | 479 × 30 | 1511 | 0 | driver_id: 24, driver_number: 25, driver_code: 24, DriverId: 24, DriverNumber: 25 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/results_2025.csv` | csv | 479 × 30 | 1994 | 0 | driver_id: 21, driver_number: 21, driver_code: 21, DriverId: 21, DriverNumber: 21 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/session_status_2021.csv` | csv | 122 × 10 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/session_status_2022.csv` | csv | 116 × 10 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/session_status_2023.csv` | csv | 122 × 10 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/session_status_2024.csv` | csv | 126 × 10 | 0 | 0 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/session_status_2025.csv` | csv | 120 × 10 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/track_status_2021.csv` | csv | 246 × 11 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/track_status_2022.csv` | csv | 306 × 11 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/track_status_2023.csv` | csv | 263 × 11 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/track_status_2024.csv` | csv | 220 × 11 | 0 | 6 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/track_status_2025.csv` | csv | 303 × 11 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/weather_2021.csv` | csv | 3536 × 16 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/weather_2022.csv` | csv | 3806 × 16 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/weather_2023.csv` | csv | 3619 × 16 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/weather_2024.csv` | csv | 3690 × 16 | 0 | 0 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/csv/weather_2025.csv` | csv | 3781 × 16 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/laps_2021.parquet` | parquet | 23756 × 39 | 71875 | 0 | driver_number: 21, driver_code: 21, DriverNumber: 21, Driver: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/laps_2022.parquet` | parquet | 23577 × 39 | 72882 | 0 | driver_number: 22, driver_code: 22, DriverNumber: 22, Driver: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/laps_2023.parquet` | parquet | 24420 × 39 | 73791 | 0 | driver_number: 22, driver_code: 22, DriverNumber: 22, Driver: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/laps_2024.parquet` | parquet | 26604 × 39 | 80169 | 0 | driver_number: 25, driver_code: 24, DriverNumber: 25, Driver: 24 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/laps_2025.parquet` | parquet | 26689 × 39 | 82082 | 0 | driver_number: 21, driver_code: 21, DriverNumber: 21, Driver: 21 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/race_control_2021.parquet` | parquet | 2035 × 17 | 6022 | 0 | driver_number: 21, RacingNumber: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/race_control_2022.parquet` | parquet | 1998 × 17 | 6827 | 0 | driver_number: 22, RacingNumber: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/race_control_2023.parquet` | parquet | 1849 × 17 | 6773 | 2 | driver_number: 22, RacingNumber: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/race_control_2024.parquet` | parquet | 2131 × 17 | 7201 | 2 | driver_number: 22, RacingNumber: 22 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/race_control_2025.parquet` | parquet | 2178 × 17 | 7627 | 0 | driver_number: 20, RacingNumber: 20 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/results_2021.parquet` | parquet | 440 × 30 | 1985 | 0 | driver_id: 21, driver_number: 21, driver_code: 21, DriverId: 21, DriverNumber: 21 | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/results_2022.parquet` | parquet | 440 × 30 | 1483 | 0 | driver_id: 22, driver_number: 22, driver_code: 22, DriverId: 22, DriverNumber: 22 | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/results_2023.parquet` | parquet | 440 × 30 | 1386 | 0 | driver_id: 22, driver_number: 22, driver_code: 22, DriverId: 22, DriverNumber: 22 | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/results_2024.parquet` | parquet | 479 × 30 | 1492 | 0 | driver_id: 24, driver_number: 25, driver_code: 24, DriverId: 24, DriverNumber: 25 | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/results_2025.parquet` | parquet | 479 × 30 | 1976 | 0 | driver_id: 21, driver_number: 21, driver_code: 21, DriverId: 21, DriverNumber: 21 | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/session_status_2021.parquet` | parquet | 122 × 10 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/session_status_2022.parquet` | parquet | 116 × 10 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/session_status_2023.parquet` | parquet | 122 × 10 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/session_status_2024.parquet` | parquet | 126 × 10 | 0 | 0 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/session_status_2025.parquet` | parquet | 120 × 10 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/track_status_2021.parquet` | parquet | 246 × 11 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/track_status_2022.parquet` | parquet | 306 × 11 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/track_status_2023.parquet` | parquet | 263 × 11 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/track_status_2024.parquet` | parquet | 220 × 11 | 0 | 6 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/track_status_2025.parquet` | parquet | 303 × 11 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/weather_2021.parquet` | parquet | 3536 × 16 | 0 | 0 | none | 2021 | 21 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/weather_2022.parquet` | parquet | 3806 × 16 | 0 | 0 | none | 2022 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/weather_2023.parquet` | parquet | 3619 × 16 | 0 | 0 | none | 2023 | 22 locations / 22 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/weather_2024.parquet` | parquet | 3690 × 16 | 0 | 0 | none | 2024 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |
| `raw/parquet/weather_2025.parquet` | parquet | 3781 × 16 | 0 | 0 | none | 2025 | 24 locations / 24 event names | Race | Duplicate or overlapping dataset |

## Cross-dataset validation

Detailed computed checks are in `DATA_QUALITY_REPORT.json` under `cross_dataset_checks`. The registered integrated tables are the application/API sources; combined source files are audited separately.
- Race-key coverage against session status (114 reference keys): laps: 114 keys (0 missing, 0 extra), race_control: 114 keys (0 missing, 0 extra), results: 114 keys (0 missing, 0 extra), session_status: 114 keys (0 missing, 0 extra), track_status: 114 keys (0 missing, 0 extra), weather: 114 keys (0 missing, 0 extra).
- Event/circuit metadata checks against session status: laps.circuit_name: 0 mismatched / 0 unmatched, laps.event_name: 0 mismatched / 0 unmatched, race_control.circuit_name: 0 mismatched / 0 unmatched, race_control.event_name: 0 mismatched / 0 unmatched, results.circuit_name: 0 mismatched / 0 unmatched, results.event_name: 0 mismatched / 0 unmatched, track_status.circuit_name: 0 mismatched / 0 unmatched, track_status.event_name: 0 mismatched / 0 unmatched, weather.circuit_name: 0 mismatched / 0 unmatched, weather.event_name: 0 mismatched / 0 unmatched.
- Lap driver-code links: 0 unmatched of 2263 lap driver/race keys.
- Lap driver-number links: 0 unmatched of 2263 lap driver/race keys.
- Lap-to-constructor links: 0 unmatched or mismatched results of 2263 driver/team keys.
- Constructor IDs: 0 missing result rows; independent catalog available: False.
- Tyre observations are embedded in laps: 780 missing compounds and 989 missing tyre ages; standalone table available: False.
- Pit markers are embedded in laps: 8318 marker rows, 0 missing available race/driver/lap keys; standalone table available: False.
- Race-control lap references: 28 are beyond the final timed lap and are retained; they may be post-race messages.
- Combined session-status source: 606 matched rows, 0 source-only, 0 integrated-only; metadata differences (location: 25 case-only / 25 differing rows, session_folder: 606 case-only / 606 differing rows). No records were changed.

## Quality detail and source columns

`DATA_QUALITY_REPORT.json` contains the exact column names and detected data types for each file, nonzero missing counts by column, available driver/circuit/event/session values, validation issues, and overlap candidates. `dataset_registry.json` is the machine-readable current registry; the SQLite registry stores immutable content versions.

## Standard schemas compared with available data

Canonical contracts and column mappings live in `backend/app/data_ingestion/standard_schemas.json` and `backend/app/data_ingestion/column_mappings.json`. Available tables cover lap times, race results, embedded driver/constructor information, tyre use, grid positions, race-control events, session status, track status, and weather. Driver and constructor records are embedded in results rather than supplied as independent catalogs. Pit-in/out markers occur on lap rows, but a standalone pit-stop/duration table is not available. Race-control and track-status rows are not preassembled into Safety Car/VSC intervals.

## Data still needed from group members

- Stable driver and constructor catalogs with documented identifiers and seasons.
- Explicit pit-stop events with pit-lane entry/exit and stop duration.
- Circuit identifiers, layout metadata, coordinates, length, and turn count.
- Documented track-status code meanings and validated Safety Car/VSC interval boundaries.
- Practice and qualifying sessions if the product needs non-race session coverage.
- Provenance and licenses for current exports, plus quality-checked updates.
- Trained model files accompanied by version, feature schema, training data range, and evaluation metrics.

## Important limitations

The raw files cover Race sessions only. CSV and Parquet files with the same entity/year have matching row counts and are recorded as overlapping representations; their schemas and data types differ, so no format is discarded. Source provenance is not independently verified. Lap times outside 30–600 seconds are flagged for review only; no suspicious rows or exact duplicates are silently removed.
