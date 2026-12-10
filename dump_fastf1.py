import os, time, traceback
import pandas as pd
import fastf1
from fastf1.exceptions import RateLimitExceededError

os.makedirs("f1_cache", exist_ok=True)
fastf1.Cache.enable_cache("f1_cache")
OUT = "f1_data/fastf1"

def save(df, path):
    if df is not None and len(df) > 0:
        df.to_parquet(path, index=False)

def dump_session(year, rnd, name):
    folder = f"{OUT}/{year}/{rnd:02d}_{name.replace(' ', '_')}"
    if os.path.exists(f"{folder}/DONE"):
        return
    os.makedirs(folder, exist_ok=True)

    s = fastf1.get_session(year, rnd, name)
    s.load(laps=True, telemetry=True, weather=True, messages=True)

    save(s.results, f"{folder}/results.parquet")
    save(s.laps, f"{folder}/laps.parquet")
    save(s.weather_data, f"{folder}/weather.parquet")
    save(s.race_control_messages, f"{folder}/race_control.parquet")
    save(s.track_status, f"{folder}/track_status.parquet")
    save(s.session_status, f"{folder}/session_status.parquet")

    car = [df.assign(DriverNumber=num) for num, df in s.car_data.items()]
    pos = [df.assign(DriverNumber=num) for num, df in s.pos_data.items()]
    if car: save(pd.concat(car, ignore_index=True), f"{folder}/car_data.parquet")
    if pos: save(pd.concat(pos, ignore_index=True), f"{folder}/pos_data.parquet")

    open(f"{folder}/DONE", "w").close()

def with_retry(fn, label):
    # If the hourly limit is hit, wait and try again instead of failing.
    while True:
        try:
            return fn()
        except RateLimitExceededError:
            print(f"[{time.strftime('%H:%M:%S')}] Rate limit hit during {label}. "
                  f"Waiting 5 minutes...", flush=True)
            time.sleep(300)

now = pd.Timestamp.now("UTC").tz_localize(None)

for year in range(2018, 2027):
    schedule = with_retry(
        lambda: fastf1.get_event_schedule(year, include_testing=False),
        f"schedule {year}")
    os.makedirs(OUT, exist_ok=True)
    save(schedule, f"{OUT}/schedule_{year}.parquet")

    for _, event in schedule.iterrows():
        rnd = int(event["RoundNumber"])
        for i in range(1, 6):
            name = event.get(f"Session{i}")
            if not name or pd.isna(name):
                continue
            date = event.get(f"Session{i}DateUtc")
            if pd.notna(date) and date > now:
                continue  # session hasn't happened yet
            try:
                with_retry(lambda: dump_session(year, rnd, name),
                           f"{year} R{rnd} {name}")
                print("done", year, rnd, name, flush=True)
            except Exception:
                print("FAILED", year, rnd, name, flush=True)
                traceback.print_exc()

print("ALL FINISHED")