"""Per-Organization application configuration — one row per Organization."""

from datetime import datetime
from typing import Optional
from sqlmodel import Field, SQLModel


class GlobalConfig(SQLModel, table=True):
    """One configuration row per Organization. Look up by organization_id, never by a fixed id."""

    __tablename__ = "global_config"

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", unique=True, index=True)
    company_name: str = Field(default="HayAware", max_length=255)
    logo_url: Optional[str] = Field(default=None, max_length=500)  # shown on a light background
    logo_url_dark: Optional[str] = Field(default=None, max_length=500)  # shown on a dark background
    default_lang: str = Field(default="fr", max_length=10)
    min_pass_score: int = Field(default=70, ge=0, le=100)
    session_duration: int = Field(default=8, ge=1, le=720)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
