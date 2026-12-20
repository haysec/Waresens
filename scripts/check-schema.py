"""Check an existing database without changing schema or rows."""
import os
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from sqlmodel import create_engine
import models
from models.config import GlobalConfig
from api.models import NativeAttempt, NativeProgress
from api.platform_models import PLATFORM_TABLES
from api.schema_check import assert_compatible_schema
url=os.environ.get("DATABASE_URL")
if not url:
    raise SystemExit("Set DATABASE_URL to the database copy to inspect.")
engine=create_engine(url)
assert_compatible_schema(engine)
engine.dispose()
print("All existing model tables have their required columns. Missing additive tables are created at startup.")

