from datetime import datetime
from typing import Optional, List
from sqlmodel import Field, SQLModel, Relationship
from sqlalchemy import Column, Integer, ForeignKey


class FormationProfile(SQLModel, table=True):
    """Formation profile defining difficulty level (IT, HR, Direction...)."""

    __tablename__ = "formation_profiles"

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    name: str = Field(max_length=100, index=True)
    level: int = Field(default=1, ge=1, le=3)  # 1=basic, 2=intermediate, 3=advanced

    # Relationships
    teams: List["Team"] = Relationship(back_populates="formation_profile")


class Team(SQLModel, table=True):
    """Team of collaborators (User.team_id) with a training level; supervised by the managers listed
    in platform_team_managers, who are not collaborators of the teams they supervise."""

    __tablename__ = "teams"

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    name: str = Field(max_length=150, index=True)
    # 1 = Essential, 2 = Reinforced, 3 = Advanced (api.platform.LEVELS). Cumulative: a team receives
    # every published course whose level is <= its own.
    level: int = Field(default=1, ge=1, le=3)
    # Legacy columns kept for rollback only; nothing reads them any more. Managers now live solely in
    # platform_team_managers and levels in `level` (scripts/migrate-team-levels.py copied both).
    manager_id: Optional[int] = Field(
        default=None,
        # use_alter: teams and users reference each other; this lets SQLAlchemy order the tables without
        # warnings (the constraint is added after both tables; SQLite keeps it inline). Same name as
        # PostgreSQL's default, so existing databases match.
        sa_column=Column(Integer, ForeignKey("users.id", use_alter=True, name="teams_manager_id_fkey"), nullable=True),
    )
    formation_profile_id: Optional[int] = Field(
        default=None, foreign_key="formation_profiles.id"
    )

    # Relationships
    formation_profile: Optional[FormationProfile] = Relationship(back_populates="teams")

    # Team members — explicit FK to resolve ambiguity with manager_id
    members: List["User"] = Relationship(
        back_populates="team",
        sa_relationship_kwargs={
            "primaryjoin": "Team.id == User.team_id",
            "foreign_keys": "[User.team_id]",
        },
    )
    assignments: List["Assignment"] = Relationship(back_populates="team")


class User(SQLModel, table=True):
    """Application user with role-based access (user, manager, admin, superadmin)."""

    __tablename__ = "users"

    id: Optional[int] = Field(default=None, primary_key=True)
    # None only for SUPERADMIN, the sole role not scoped to a single Organization.
    organization_id: Optional[int] = Field(default=None, foreign_key="organizations.id", index=True)
    email: str = Field(max_length=255, unique=True, index=True)
    name: str = Field(max_length=150)
    hashed_password: str = Field(max_length=255)
    role: str = Field(default="user", max_length=20)  # user | manager | admin | superadmin
    team_id: Optional[int] = Field(default=None, foreign_key="teams.id")
    # Interface language (api/languages.py UI_LANGUAGES): the SaaS, emails, notifications.
    ui_lang: str = Field(default="fr", max_length=10)
    # Course content language; None means "same as the interface" (see api/languages.content_chain).
    course_lang: Optional[str] = Field(default=None, max_length=10)
    appearance: str = Field(default="light", max_length=5)  # light | dark
    is_active: bool = Field(default=True)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    last_login: Optional[datetime] = Field(default=None)

    # "all" (7d/1d/overdue reminders), "urgent_only" (1d/overdue only), "none" (no reminder emails).
    # Transactional emails (invitation, password reset) are never affected by this preference.
    email_notification_frequency: str = Field(default="all", max_length=20)

    @property
    def lang(self) -> str:
        """Backward-compatible alias of ui_lang for call sites written before the split."""
        return self.ui_lang

    # Password reset
    reset_token: Optional[str] = Field(default=None, max_length=255)
    reset_token_expires: Optional[datetime] = Field(default=None)

    # Relationships
    team: Optional[Team] = Relationship(
        back_populates="members",
        sa_relationship_kwargs={
            "primaryjoin": "User.team_id == Team.id",
            "foreign_keys": "[User.team_id]",
        },
    )
    progress_records: List["Progress"] = Relationship(back_populates="user")
    quiz_attempts: List["QuizAttempt"] = Relationship(back_populates="user")
    activity_logs: List["ActivityLog"] = Relationship(back_populates="user")


# Circular import fix — imported at bottom of module
from models.progress import Progress, Assignment  # noqa: E402
from models.quiz import QuizAttempt  # noqa: E402
from models.activity_log import ActivityLog  # noqa: E402
