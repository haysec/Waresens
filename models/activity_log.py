from datetime import datetime
from typing import Optional, Any
from sqlmodel import Field, SQLModel, Relationship, Column
from sqlalchemy import JSON


class ActivityLog(SQLModel, table=True):
    """Audit log of all significant actions in the platform.

    Retention: 12 months (enforced by a scheduled cleanup job).
    """

    __tablename__ = "activity_logs"

    id: Optional[int] = Field(default=None, primary_key=True)
    # None only for actions by a SUPERADMIN (no Organization) or before migration backfill.
    organization_id: Optional[int] = Field(default=None, foreign_key="organizations.id", index=True)
    user_id: Optional[int] = Field(
        default=None, foreign_key="users.id", index=True
    )  # None = system action
    action: str = Field(max_length=100, index=True)
    # e.g. user.login | user.logout | course.create | quiz.attempt | admin.import_csv
    target_type: Optional[str] = Field(
        default=None, max_length=50
    )  # user | course | module | quiz_question ...
    target_id: Optional[int] = Field(default=None)
    details: Optional[Any] = Field(
        default=None, sa_column=Column(JSON)
    )  # extra context as JSON
    ip_address: Optional[str] = Field(default=None, max_length=45)
    created_at: datetime = Field(default_factory=datetime.utcnow, index=True)

    # Relationships
    user: Optional["User"] = Relationship(back_populates="activity_logs")


# Circular import fix
from models.user import User  # noqa: E402
