from datetime import datetime
from typing import Optional
from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel


class Translation(SQLModel, table=True):
    """A single translated field, for any language other than the source (French).

    French stays the canonical/source language, stored directly on the owning row (Course.title,
    Module.title, QuizQuestion.question_text, ...) or inside a learning_blocks block's JSON. Every
    OTHER language for that same field lives here instead of a new `_xx` column — adding a 31st
    language never touches the schema, never duplicates a course, and never touches a React
    component: it's just more rows in this one table.

    `scope_id` is always the integer id of the owning Course/Module/QuizQuestion row. For
    scope="block" it is the MODULE id (a block lives inside that module's JSON, not as its own
    row), and `block_id` (the LearningBlock/Panel/Card's own stable string id) disambiguates which
    block/panel/card within that module's content the field belongs to. `block_id` is "" (never
    NULL) for course/module/question-scoped rows, so the unique index below actually holds under
    both SQLite and Postgres (NULL <> NULL would otherwise let duplicates through).
    """

    __tablename__ = "translations"
    __table_args__ = (
        UniqueConstraint("scope", "scope_id", "block_id", "field", "lang", name="ux_translation_target"),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    scope: str = Field(max_length=20, index=True)  # "course" | "module" | "question" | "block"
    scope_id: int = Field(index=True)
    block_id: str = Field(default="", max_length=64)
    # "title" | "description" | "body" | "choices" | "explanation" |
    # "cards.<card_id>.front" | "cards.<card_id>.back" | "items.<panel_id>.title" | "items.<panel_id>.body"
    field: str = Field(max_length=80)
    lang: str = Field(max_length=8, index=True)  # never the source language; French has no row here
    value: str
    status: str = Field(default="generated", max_length=12)  # generated | reviewed | outdated
    source_hash: str = Field(max_length=64)  # hash of the French value this translation was made from
    updated_at: datetime = Field(default_factory=datetime.utcnow)
