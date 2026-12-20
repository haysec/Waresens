from typing import Optional
from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel


class EmailTemplate(SQLModel, table=True):
    """Bilingual email templates for automated notifications, one set per Organization."""

    __tablename__ = "email_templates"
    __table_args__ = (UniqueConstraint("organization_id", "type"),)

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    # Types: invitation | reminder_7d | reminder_1d | reminder_overdue
    #        manager_nudge | certificate
    type: str = Field(max_length=50, index=True)

    subject_fr: str = Field(max_length=255)
    subject_en: str = Field(max_length=255)

    # Template bodies support placeholders: {{user_name}}, {{course_title}},
    # {{deadline}}, {{score}}, {{login_url}}, etc.
    body_fr: str
    body_en: str
