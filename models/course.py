import uuid
from datetime import datetime
from typing import Optional, List
from sqlmodel import Field, SQLModel, Relationship


class Course(SQLModel, table=True):
    """Training course containing multiple modules."""

    __tablename__ = "courses"

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    title: str = Field(max_length=255)  # canonical/source language (French); other languages live in `translations`
    description: Optional[str] = Field(default=None)
    category: str = Field(
        max_length=100, index=True
    )  # phishing | passwords | rgpd | social-engineering | ransomware ...
    status: str = Field(
        default="draft", max_length=20
    )  # draft | published | archived
    level: int = Field(default=1, ge=1, le=3)  # 1=basic, 2=intermediate, 3=advanced
    # "course": structured learning (Mes formations); "simulation": immersive scenarios (Simulations), whose
    # modules are all `simulation` modules. Same catalogue, assignments, progress and translations.
    kind: str = Field(default="course", max_length=20, index=True, sa_column_kwargs={"server_default": "course"})
    # Stable identity across instances (staging → production): the catalogue import updates the course with
    # the same uid instead of creating a duplicate. Database ids differ from one instance to another.
    uid: Optional[str] = Field(default_factory=lambda: str(uuid.uuid4()), max_length=36, index=True, unique=True)
    published_at: Optional[datetime] = Field(default=None)
    created_at: datetime = Field(default_factory=datetime.utcnow)

    # Relationships
    modules: List["Module"] = Relationship(back_populates="course")
    assignments: List["Assignment"] = Relationship(back_populates="course")


class Module(SQLModel, table=True):
    """A single learning unit within a course (video, PDF, or article)."""

    __tablename__ = "modules"

    id: Optional[int] = Field(default=None, primary_key=True)
    course_id: int = Field(foreign_key="courses.id", index=True)
    title: str = Field(max_length=255)  # canonical/source language (French); other languages live in `translations`
    content_type: str = Field(
        max_length=20
    )  # video | pdf | article | phishing_sim | interactive_slides | learning_blocks | simulation
    # Legacy per-language pair, kept as-is (out of scope for the translations table — see api/learning_schema.py
    # module docstring): only meaningful for content_type in {video, pdf}, where each language is a distinct asset.
    content_url_fr: Optional[str] = Field(default=None, max_length=500)
    content_url_en: Optional[str] = Field(default=None, max_length=500)
    # For content_type in {article, phishing_sim, interactive_slides} (legacy, pre-native-blocks formats):
    # article_fr/en stay an independent embedded-bilingual pair exactly as before — untouched, out of scope for
    # the translations table (see api/learning_schema.py's module docstring). These formats are not part of the
    # 11 native block kinds and are meant to be converted away via the editor's "rebuild as native blocks" path.
    # For content_type == "learning_blocks": article_fr holds the ONE canonical (French) JSON blob (no more `_en`
    # fields inside it); article_en is unused (kept only for legacy schema compatibility, always "__interactive__").
    article_fr: Optional[str] = Field(default=None)
    article_en: Optional[str] = Field(default=None)
    order_index: int = Field(default=0)  # ordering within the course

    # Relationships
    course: Optional[Course] = Relationship(back_populates="modules")
    quiz_questions: List["QuizQuestion"] = Relationship(back_populates="module")
    progress_records: List["Progress"] = Relationship(back_populates="module")
    quiz_attempts: List["QuizAttempt"] = Relationship(back_populates="module")


# Circular import fix
from models.quiz import QuizQuestion, QuizAttempt  # noqa: E402
from models.progress import Progress  # noqa: E402
from models.progress import Assignment  # noqa: E402
