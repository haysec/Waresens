from datetime import datetime
from typing import Optional
from sqlmodel import Field, SQLModel


class Organization(SQLModel, table=True):
    """A tenant of the platform. Every user (except SUPERADMIN) belongs to exactly one."""

    __tablename__ = "organizations"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(max_length=150)
    slug: str = Field(max_length=80, unique=True, index=True)
    is_active: bool = Field(default=True)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    # None = unlimited. Enforced when an org's own admin creates a user/course.
    max_users: Optional[int] = Field(default=None, ge=1)
    max_courses: Optional[int] = Field(default=None, ge=1)
    # Whether the organisation's members receive the catalogue's simulations (courses are not affected).
    simulations_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
