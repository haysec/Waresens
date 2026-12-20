"""Additive tables for the standalone React platform."""
from datetime import date, datetime, timezone
from typing import Optional
from sqlalchemy import Column, JSON, UniqueConstraint
from sqlmodel import SQLModel, Field


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class TeamManager(SQLModel, table=True):
    __tablename__ = "platform_team_managers"
    team_id: int = Field(foreign_key="teams.id", primary_key=True)
    user_id: int = Field(foreign_key="users.id", primary_key=True)


class CourseException(SQLModel, table=True):
    """An exception to level-based attribution, for one team (team_id) or one user (user_id), never
    both. "include" adds a course, "exclude" removes it; neither changes the team's level. A user
    "include" also carries the personal deadline set when a manager assigns a course manually.
    Team-level inclusions with a deadline remain `Assignment` rows (the historical table)."""
    __tablename__ = "platform_course_exceptions"
    id: Optional[int] = Field(default=None, primary_key=True)
    course_id: int = Field(foreign_key="courses.id", index=True)
    team_id: Optional[int] = Field(default=None, foreign_key="teams.id", index=True)
    user_id: Optional[int] = Field(default=None, foreign_key="users.id", index=True)
    mode: str = Field(max_length=10)  # include | exclude
    is_mandatory: bool = True
    deadline: Optional[date] = None
    created_by: Optional[int] = Field(default=None, foreign_key="users.id")
    created_at: datetime = Field(default_factory=utcnow)


class ProfileCourse(SQLModel, table=True):
    """Legacy: explicit course lists of the retired formation profiles (see migrate-team-levels.py)."""
    __tablename__ = "platform_profile_courses"
    profile_id: int = Field(foreign_key="formation_profiles.id", primary_key=True)
    course_id: int = Field(foreign_key="courses.id", primary_key=True)


class Notification(SQLModel, table=True):
    __tablename__ = "platform_notifications"
    __table_args__ = (UniqueConstraint("user_id", "event_key"),)
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    event_key: str = Field(max_length=200)
    title: str
    body: str
    link: str = "/learn/#/"
    read_at: Optional[datetime] = None
    created_at: datetime = Field(default_factory=utcnow)


class EmailOutbox(SQLModel, table=True):
    __tablename__ = "platform_email_outbox"
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: Optional[int] = Field(default=None, foreign_key="users.id")
    event_key: str = Field(unique=True, index=True)
    recipient: str
    subject: str
    body: str
    # Recipient's interface language when queued (button, footer and direction of the HTML email).
    lang: Optional[str] = Field(default=None, max_length=10)
    # A ready-made HTML version (capsules); other emails get the shared layout built from `body` at send time.
    html: Optional[str] = None
    status: str = "pending"
    attempts: int = 0
    error: Optional[str] = None
    created_at: datetime = Field(default_factory=utcnow)
    sent_at: Optional[datetime] = None


class MediaAsset(SQLModel, table=True):
    __tablename__ = "platform_media_assets"
    id: str = Field(primary_key=True)
    user_id: int = Field(foreign_key="users.id")
    filename: str
    storage_name: str
    media_type: str
    size: int
    created_at: datetime = Field(default_factory=utcnow)


class QuestionVersion(SQLModel, table=True):
    __tablename__ = "platform_question_versions"
    id: Optional[int] = Field(default=None, primary_key=True)
    question_id: int = Field(index=True)
    snapshot: dict = Field(sa_column=Column(JSON, nullable=False))
    edited_by: int = Field(foreign_key="users.id")
    created_at: datetime = Field(default_factory=utcnow)


class UserSecurity(SQLModel, table=True):
    __tablename__ = "platform_user_security"
    user_id: int = Field(foreign_key="users.id", primary_key=True)
    session_version: int = 0


class Integration(SQLModel, table=True):
    """The SUPERADMIN's AI connection: any OpenAI-compatible endpoint, an optional key and a model.

    One row, keyed by the platform Organization and provider="default" (the historical primary key is kept).
    """
    __tablename__ = "platform_integrations"
    organization_id: int = Field(foreign_key="organizations.id", primary_key=True)
    provider: str = Field(primary_key=True, max_length=50)
    base_url: Optional[str] = Field(default=None, max_length=500)
    api_key_encrypted: Optional[str] = None
    model: Optional[str] = Field(default=None, max_length=200)
    updated_at: datetime = Field(default_factory=utcnow)



class GenerationJob(SQLModel, table=True):
    """A long-running AI generation polled by the browser, so no request outlives proxy timeouts.

    created_by has no foreign key on purpose: jobs are short-lived and must never block deleting an
    account. Jobs left "running" by a restart are marked failed at startup; old jobs are pruned.
    """
    __tablename__ = "platform_generation_jobs"
    id: str = Field(primary_key=True, max_length=32)
    kind: str = Field(max_length=50)
    provider: str = Field(max_length=50)
    status: str = Field(default="running", max_length=20, index=True)  # running | succeeded | failed
    result: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    error: Optional[str] = None
    error_status: Optional[int] = None
    created_by: Optional[int] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)

class CourseExam(SQLModel, table=True):
    """Exam settings of a catalogue item. On a course (kind "course"): its final exam, drawn from its own question
    pool. On an exam (kind "exam"): a thematic exam drawn from the pools of `source_course_ids`."""
    __tablename__ = "platform_course_exams"
    course_id: int = Field(foreign_key="courses.id", primary_key=True)
    enabled: bool = False
    question_count: int = Field(default=10, ge=1, le=100)
    pass_score: Optional[int] = Field(default=None, ge=0, le=100)  # None: the organisation's minimum score
    time_limit_minutes: Optional[int] = Field(default=None, ge=1, le=600)
    max_attempts: int = Field(default=3, ge=1, le=20)
    # after_pass: score and topics to review after each attempt, full corrections once passed or out of attempts.
    corrections: str = Field(default="after_pass", max_length=20)  # after_pass | always | never
    source_course_ids: Optional[list] = Field(default=None, sa_column=Column(JSON))
    require_sources_completed: bool = True
    updated_at: datetime = Field(default_factory=utcnow)


class ExamAttempt(SQLModel, table=True):
    """One exam attempt: the questions drawn by the server when it starts, the answers saved as the learner goes,
    and the graded result once submitted (or once the time limit is over)."""
    __tablename__ = "platform_exam_attempts"
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    course_id: int = Field(foreign_key="courses.id", index=True)
    question_ids: list = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    answers: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    started_at: datetime = Field(default_factory=utcnow)
    deadline_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    score: Optional[float] = None
    raw_score: int = 0
    max_score: int = 0
    passed: Optional[bool] = None
    review: Optional[dict] = Field(default=None, sa_column=Column(JSON))


class ExamGrant(SQLModel, table=True):
    """One extra exam attempt granted to a learner by a manager or an admin."""
    __tablename__ = "platform_exam_grants"
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    course_id: int = Field(foreign_key="courses.id", index=True)
    granted_by: Optional[int] = None  # no foreign key: never blocks deleting the granting account
    created_at: datetime = Field(default_factory=utcnow)


class Capsule(SQLModel, table=True):
    """A short read-only awareness message (tip, security news, reminder), emailed and shown in the app.

    Like courses: the SUPERADMIN's capsules (in the "default" Organization) form the shared library, and
    each Organization ADMIN may write its own, private ones. Written in one language by its author.
    """
    __tablename__ = "platform_capsules"
    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    kind: str = Field(default="tip", max_length=20)  # tip | news | reminder
    title: str = Field(max_length=200)
    body: str
    reflex: Optional[str] = None  # the "right reflex" highlighted at the end
    course_id: Optional[int] = None  # optional course to review (no FK: deleting a course never blocks)
    link_url: Optional[str] = Field(default=None, max_length=500)  # optional source, e.g. a security advisory
    status: str = Field(default="draft", max_length=20, index=True)  # draft | published
    created_by: Optional[int] = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class CapsuleSettings(SQLModel, table=True):
    """An Organization's automatic capsule schedule (one capsule per week, at a set day and hour)."""
    __tablename__ = "platform_capsule_settings"
    organization_id: int = Field(foreign_key="organizations.id", primary_key=True)
    enabled: bool = False
    weekday: int = 0  # 0 = Monday
    hour: int = 9  # local time (SENSI_TIMEZONE, Europe/Paris by default)
    include_catalog: bool = True  # also draw from the shared library, not only the Organization's capsules
    updated_at: datetime = Field(default_factory=utcnow)


class CapsuleDelivery(SQLModel, table=True):
    """One capsule sent to an Organization (all members, or some teams). The content is copied, so later
    edits or deletion of the capsule never change what people already received."""
    __tablename__ = "platform_capsule_deliveries"
    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    capsule_id: Optional[int] = Field(default=None, index=True)
    kind: str = Field(max_length=20)
    title: str = Field(max_length=200)
    body: str
    reflex: Optional[str] = None
    course_id: Optional[int] = None
    link_url: Optional[str] = Field(default=None, max_length=500)
    team_ids: Optional[list] = Field(default=None, sa_column=Column(JSON))  # None = the whole Organization
    scheduled: bool = False
    sent_by: Optional[int] = None
    recipients: int = 0
    emails: int = 0
    sent_at: datetime = Field(default_factory=utcnow, index=True)


class SsoSettings(SQLModel, table=True):
    """An Organization's single sign-on: which providers its members may use (with the platform's Microsoft and
    Google apps), which email domains and Microsoft tenant are accepted, and whether passwords are refused."""
    __tablename__ = "platform_sso_settings"
    organization_id: int = Field(foreign_key="organizations.id", primary_key=True)
    microsoft_enabled: bool = False
    google_enabled: bool = False
    microsoft_tenant_id: Optional[str] = Field(default=None, max_length=64)
    allowed_domains: Optional[list] = Field(default=None, sa_column=Column(JSON))
    enforce_sso: bool = False
    updated_at: datetime = Field(default_factory=utcnow)


class PhishingDomain(SQLModel, table=True):
    """A domain bought only for phishing simulations (its DNS points its mail to the dedicated Postfix server
    and its web traffic to Waresens). Managed by the SUPERADMIN; admins pick one per campaign."""
    __tablename__ = "platform_phishing_domains"
    id: Optional[int] = Field(default=None, primary_key=True)
    domain: str = Field(max_length=253, unique=True, index=True)
    is_active: bool = True
    created_at: datetime = Field(default_factory=utcnow)


class PhishingTemplate(SQLModel, table=True):
    """A simulated phishing email and its landing page. The SUPERADMIN's templates (in the "default"
    Organization) form the shared library; each Organization ADMIN may write its own."""
    __tablename__ = "platform_phishing_templates"
    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    name: str = Field(max_length=150)
    category: str = Field(default="other", max_length=30)  # delivery | invoice | account | share | hr | other
    difficulty: int = Field(default=1, ge=1, le=3)
    sender_name: str = Field(max_length=120)
    sender_local: str = Field(max_length=64)  # the part before @ in the simulation domain
    subject: str = Field(max_length=200)
    body_html: str
    landing: str = Field(default="click", max_length=20)  # click | credentials
    landing_title: Optional[str] = Field(default=None, max_length=120)  # header of the fake sign-in page
    clues: Optional[list] = Field(default=None, sa_column=Column(JSON))  # what should have raised suspicion
    status: str = Field(default="draft", max_length=20, index=True)  # draft | published
    created_by: Optional[int] = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class PhishingCampaign(SQLModel, table=True):
    """One simulation sent to an Organization's members. The template is copied, so editing it later never
    changes a running or finished campaign."""
    __tablename__ = "platform_phishing_campaigns"
    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    name: str = Field(max_length=150)
    template_id: Optional[int] = None
    category: str = Field(max_length=30)
    difficulty: int = 1
    sender_name: str = Field(max_length=120)
    sender_local: str = Field(max_length=64)
    subject: str = Field(max_length=200)
    body_html: str
    landing: str = Field(max_length=20)
    landing_title: Optional[str] = Field(default=None, max_length=120)
    clues: Optional[list] = Field(default=None, sa_column=Column(JSON))
    domain: str = Field(max_length=253)
    team_ids: Optional[list] = Field(default=None, sa_column=Column(JSON))  # None = the whole Organization
    starts_at: datetime
    spread_hours: int = 0
    remediation_course_id: Optional[int] = None
    status: str = Field(default="scheduled", max_length=20, index=True)  # scheduled | running | completed | cancelled
    created_by: Optional[int] = None
    created_at: datetime = Field(default_factory=utcnow)
    completed_at: Optional[datetime] = None


class PhishingTarget(SQLModel, table=True):
    """One recipient of a campaign: their personal link token and what they did. Never stores what was typed."""
    __tablename__ = "platform_phishing_targets"
    id: Optional[int] = Field(default=None, primary_key=True)
    campaign_id: int = Field(foreign_key="platform_phishing_campaigns.id", index=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    token: str = Field(max_length=40, unique=True, index=True)
    send_at: datetime = Field(index=True)
    sent_at: Optional[datetime] = None
    send_error: Optional[str] = Field(default=None, max_length=300)
    opened_at: Optional[datetime] = None
    link_fetched_at: Optional[datetime] = None  # any fetch of the link, link scanners included
    clicked_at: Optional[datetime] = None  # a person in a browser (confirmed by the page's script)
    submitted_at: Optional[datetime] = None  # the fake form was submitted (its values are never sent)
    remediated: bool = False


PLATFORM_TABLES = [TeamManager.__table__, CourseException.__table__, ProfileCourse.__table__, Notification.__table__,
                   EmailOutbox.__table__, MediaAsset.__table__, QuestionVersion.__table__, UserSecurity.__table__,
                   Integration.__table__, GenerationJob.__table__,
                   CourseExam.__table__, ExamAttempt.__table__, ExamGrant.__table__,
                   Capsule.__table__, CapsuleSettings.__table__, CapsuleDelivery.__table__, SsoSettings.__table__,
                   PhishingDomain.__table__, PhishingTemplate.__table__, PhishingCampaign.__table__, PhishingTarget.__table__]
