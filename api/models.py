"""Additive storage; legacy models remain unchanged."""
from datetime import datetime
from typing import Optional

from sqlalchemy import Column, JSON, UniqueConstraint
from sqlmodel import Field, SQLModel


class NativeProgress(SQLModel, table=True):
    __tablename__ = "native_progress"
    __table_args__ = (UniqueConstraint("user_id", "module_id"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    module_id: int = Field(foreign_key="modules.id", index=True)
    content_version: str
    position: int = 0
    completion_pct: float = 0
    revision: int = 0
    answers: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    last_result: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class NativeAttempt(SQLModel, table=True):
    __tablename__ = "native_attempts"
    __table_args__ = (UniqueConstraint("user_id", "module_id", "idempotency_key"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    module_id: int = Field(foreign_key="modules.id", index=True)
    content_version: str
    idempotency_key: str = Field(max_length=100)
    request_hash: str
    response: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=datetime.utcnow)
