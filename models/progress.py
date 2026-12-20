from datetime import datetime, date
from typing import Optional
from sqlmodel import Field, SQLModel, Relationship


class Progress(SQLModel, table=True):
    """Tracks a user's advancement through a module."""

    __tablename__ = "progress"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    module_id: int = Field(foreign_key="modules.id", index=True)
    completion_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    last_accessed: datetime = Field(default_factory=datetime.utcnow)

    # Video/PDF position bookmarking (seconds for video, page for PDF)
    position: Optional[float] = Field(default=None)

    # Relationships
    user: Optional["User"] = Relationship(back_populates="progress_records")
    module: Optional["Module"] = Relationship(back_populates="progress_records")


class Assignment(SQLModel, table=True):
    """Links a course to a team with an optional deadline."""

    __tablename__ = "assignments"

    id: Optional[int] = Field(default=None, primary_key=True)
    course_id: int = Field(foreign_key="courses.id", index=True)
    team_id: int = Field(foreign_key="teams.id", index=True)
    is_mandatory: bool = Field(default=True)
    deadline: Optional[date] = Field(default=None)
    assigned_at: datetime = Field(default_factory=datetime.utcnow)

    # Relationships
    course: Optional["Course"] = Relationship(back_populates="assignments")
    team: Optional["Team"] = Relationship(back_populates="assignments")


# Circular import fix
from models.user import User, Team  # noqa: E402
from models.course import Module, Course  # noqa: E402
