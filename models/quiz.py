from datetime import datetime
from typing import Optional, List, Any
from sqlmodel import Field, SQLModel, Relationship, Column
from sqlalchemy import JSON


class QuizQuestion(SQLModel, table=True):
    """A quiz question with bilingual content and explanations."""

    __tablename__ = "quiz_questions"

    id: Optional[int] = Field(default=None, primary_key=True)
    organization_id: int = Field(foreign_key="organizations.id", index=True)
    # module_id is optional — questions can exist standalone (domain-only)
    module_id: Optional[int] = Field(default=None, foreign_key="modules.id", index=True)
    # Exam pool: the course whose final (and thematic) exams may draw this question, and the module it covers.
    # A pool question has no module_id, so it is never appended to a module's quiz.
    exam_course_id: Optional[int] = Field(default=None, foreign_key="courses.id", index=True)
    exam_module_id: Optional[int] = Field(default=None, index=True)
    category: str = Field(default="other", max_length=100, index=True)
    # phishing | passwords | rgpd | social_engineering | ransomware | malware | network | other
    level: int = Field(default=1, ge=1, le=3)  # matches formation_profile level

    # Question content — canonical/source language (French); other languages live in `translations`.
    question_text: str
    question_type: str = Field(
        max_length=30
    )  # mcq_single | mcq_multiple | true_false | scenario

    # Answer choices stored as one JSON array (source language); translated sets live in `translations`.
    choices: Optional[List[Any]] = Field(default=None, sa_column=Column(JSON))

    # Correct answer: index (int) for single, list of indexes for multiple,
    # "true"/"false" for true_false
    correct_answer: str = Field(max_length=255)

    # Explanation — canonical/source language (French); other languages live in `translations`.
    explanation_text: Optional[str] = Field(default=None)
    # Distinct media assets per language, not a translation — left untouched, out of scope for `translations`.
    explanation_video_url_fr: Optional[str] = Field(default=None, max_length=500)
    explanation_video_url_en: Optional[str] = Field(default=None, max_length=500)
    explanation_course_ref: Optional[str] = Field(
        default=None, max_length=255
    )  # e.g. "module-3-chapter-2"

    score: int = Field(default=1, ge=0)  # points awarded for correct answer

    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

    # Relationships
    module: Optional["Module"] = Relationship(back_populates="quiz_questions")


class QuizAttempt(SQLModel, table=True):
    """Records a user's quiz attempt on a module."""

    __tablename__ = "quiz_attempts"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    module_id: int = Field(foreign_key="modules.id", index=True)
    score: float = Field(ge=0.0, le=100.0)  # percentage 0-100
    raw_score: int = Field(default=0)       # points obtained
    max_score: int = Field(default=0)       # total possible points
    passed: bool = Field(default=False)     # score >= min_pass_score
    attempted_at: datetime = Field(default_factory=datetime.utcnow)

    # Relationships
    user: Optional["User"] = Relationship(back_populates="quiz_attempts")
    module: Optional["Module"] = Relationship(back_populates="quiz_attempts")


# Circular import fix
from models.course import Module  # noqa: E402
from models.user import User  # noqa: E402
