import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[3]
DATA_ROOT = PROJECT_ROOT / "backend" / "data"
REGISTRY_DB_PATH = Path(
    os.environ.get(
        "F1_REGISTRY_DB",
        str(DATA_ROOT / "dataset_registry.sqlite3"),
    )
)
QUALITY_REPORT_PATH = DATA_ROOT / "DATA_QUALITY_REPORT.json"
DATASET_REGISTRY_PATH = DATA_ROOT / "dataset_registry.json"
