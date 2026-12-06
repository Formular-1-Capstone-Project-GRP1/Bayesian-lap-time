from pathlib import Path
import argparse

from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import DoubleType, IntegerType


EXPECTED_COLUMNS = [
    "year",
    "round",
    "session",
    "session_folder",
    "event",
    "country",
    "location",
    "event_date",
    "Status",
    "Time_s",
]

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT_DIR = PROJECT_ROOT / "backend" / "data" / "raw" / "csv"
DEFAULT_OUTPUT_DIR = (
    PROJECT_ROOT
    / "backend"
    / "data"
    / "processed"
    / "session_status"
    / "run"
)


def build_spark(app_name: str) -> SparkSession:
    return (
        SparkSession.builder.appName(app_name)
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.hadoop.fs.permissions.enabled", "false")
        .getOrCreate()
    )


def read_and_profile(spark: SparkSession, input_dir: Path) -> tuple[DataFrame, dict]:
    csv_files = sorted(input_dir.glob("session_status_*.csv"))
    if not csv_files:
        raise FileNotFoundError(
            f"No session_status_*.csv files found in {input_dir}"
        )

    frames = []
    for csv_file in csv_files:
        frames.append(
            spark.read.option("header", "true")
            .option("inferSchema", "true")
            .option("ignoreTrailingWhiteSpace", "true")
            .option("ignoreLeadingWhiteSpace", "true")
            .csv(str(csv_file))
        )

    raw = frames[0]
    for frame in frames[1:]:
        raw = raw.unionByName(frame)

    missing = [column for column in EXPECTED_COLUMNS if column not in raw.columns]
    if missing:
        raise ValueError(f"Missing expected columns: {missing}")

    raw_count = raw.count()
    null_counts = raw.select(
        *[
            F.sum(F.when(F.col(column).isNull(), 1).otherwise(0)).alias(column)
            for column in EXPECTED_COLUMNS
        ]
    ).first().asDict()

    return raw, {
        "input_files": len(list(input_dir.glob("session_status_*.csv"))),
        "raw_rows": raw_count,
        "null_counts": null_counts,
    }


def clean_sessions(raw: DataFrame) -> tuple[DataFrame, dict]:
    text_columns = [
        "session",
        "session_folder",
        "event",
        "country",
        "location",
        "Status",
    ]

    cleaned = raw.select(*EXPECTED_COLUMNS)
    for column in text_columns:
        cleaned = cleaned.withColumn(
            column,
            F.when(
                (F.trim(F.col(column)).isNull())
                | (F.lower(F.trim(F.col(column))).isin("", "null", "na", "n/a")),
                F.lit(None),
            ).otherwise(F.initcap(F.trim(F.col(column)))),
        )

    cleaned = (
        cleaned.withColumn("year", F.col("year").cast(IntegerType()))
        .withColumn("round", F.col("round").cast(IntegerType()))
        .withColumn("Time_s", F.col("Time_s").cast(DoubleType()))
        .withColumn("event_date", F.to_date(F.col("event_date"), "yyyy-MM-dd"))
        .withColumn("Status", F.regexp_replace(F.col("Status"), "^(Aborted|Abort)$", "Aborted"))
        .withColumn("Status", F.regexp_replace(F.col("Status"), "^Ended$", "Ends"))
        .withColumn("Time_s", F.round(F.col("Time_s"), 3))
    )

    before_validation = cleaned.count()
    cleaned = (
        cleaned.filter(
            F.col("year").isNotNull()
            & F.col("round").isNotNull()
            & (F.col("year").between(2021, 2030))
            & (F.col("round") > 0)
            & F.col("session").isNotNull()
            & F.col("event").isNotNull()
            & F.col("Status").isNotNull()
            & F.col("Time_s").isNotNull()
            & (F.col("Time_s") >= 0)
            & F.col("event_date").isNotNull()
        )
        .dropDuplicates(EXPECTED_COLUMNS)
        .orderBy("year", "round", "Time_s")
    )

    after_validation = cleaned.count()
    return cleaned, {
        "before_validation": before_validation,
        "after_validation": after_validation,
        "removed_rows": before_validation - after_validation,
    }


def write_outputs(cleaned: DataFrame, output_dir: Path) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)

    cleaned.write.mode("overwrite").option("header", "true").csv(
        str(output_dir / "csv")
    )
    cleaned.write.mode("overwrite").parquet(str(output_dir / "parquet"))

    cleaned.coalesce(1).write.mode("overwrite").option("header", "true").csv(
        str(output_dir / "single_csv")
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Clean all session_status CSV files with PySpark."
    )
    parser.add_argument(
        "--input-dir",
        default=str(DEFAULT_INPUT_DIR),
        help="Folder containing session_status_*.csv",
    )
    parser.add_argument(
        "--output-dir",
        default=str(DEFAULT_OUTPUT_DIR),
        help="Destination folder",
    )
    args = parser.parse_args()

    spark = build_spark("Clean F1 Session Status")
    spark.sparkContext.setLogLevel("ERROR")

    input_dir = Path(args.input_dir)
    output_dir = Path(args.output_dir)

    raw, profile = read_and_profile(spark, input_dir)
    cleaned, cleaning_report = clean_sessions(raw)

    print(f"Input files: {profile['input_files']}")
    print(f"Raw rows: {profile['raw_rows']}")
    print(f"Rows after validation/deduplication: {cleaning_report['after_validation']}")
    print(f"Rows removed: {cleaning_report['removed_rows']}")

    cleaned.printSchema()
    cleaned.show(20, truncate=False)
    write_outputs(cleaned, output_dir)
    print(f"Cleaned data written to: {output_dir}")

    spark.stop()


if __name__ == "__main__":
    main()