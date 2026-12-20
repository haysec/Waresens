"""Video bookmarks are independent of learning completion and assessment scores."""
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field as InputField
from sqlmodel import SQLModel, Field, Session, select
from api.content import SUPPORTED_TYPES, content_version, parse_content
from api.content import LangCode
from api.platform import can_access_course, content_language, hydrate_questions
from models import Course, Module


class MediaBookmark(SQLModel, table=True):
    __tablename__ = "native_media_bookmarks"
    user_id: int = Field(foreign_key="users.id", primary_key=True)
    module_id: int = Field(foreign_key="modules.id", primary_key=True)
    block_id: str = Field(max_length=128, primary_key=True)
    lang: str = Field(max_length=10, primary_key=True)
    content_version: str
    seconds: float = 0
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class BookmarkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = InputField(min_length=1, max_length=128)
    block_id: str = InputField(min_length=1, max_length=128)
    seconds: float = InputField(ge=0, le=86400, allow_inf_nan=False, strict=True)


def register_media_progress(app, session_dependency, current_user, same_origin):
    router = APIRouter(prefix="/api/native")
    SessionDep, UserDep = Depends(session_dependency), Depends(current_user)

    def video_blocks(session, user, module_id, lang):
        module = session.get(Module, module_id)
        course = session.get(Course, module.course_id) if module else None
        if not course or course.status != "published" or module.content_type not in SUPPORTED_TYPES or not can_access_course(session, user, course):
            raise HTTPException(404, "Module not found")
        hydrate_questions(session, module, user)
        try:
            public, _, _ = parse_content(module, lang)
        except (ValueError, TypeError, KeyError, AttributeError):
            raise HTTPException(422, "Invalid learning content") from None
        return content_version(module), {block["id"] for block in public.get("blocks", []) if block["kind"] == "video"}

    @router.get("/modules/{module_id}/media-progress")
    def read_bookmarks(module_id: int, lang: LangCode | None = None,
                       user=UserDep, session: Session = SessionDep):
        selected = str(content_language(session, user, lang))
        version, blocks = video_blocks(session, user, module_id, selected)
        rows = session.exec(select(MediaBookmark).where(MediaBookmark.user_id == user.id,
            MediaBookmark.module_id == module_id, MediaBookmark.lang == selected,
            MediaBookmark.content_version == version)).all()
        saved = {row.block_id: row.seconds for row in rows}
        return {"version": version, "bookmarks": [{"block_id": block, "seconds": saved.get(block, 0)} for block in sorted(blocks)]}

    @router.patch("/modules/{module_id}/media-progress", dependencies=[Depends(same_origin)])
    def save_bookmark(module_id: int, data: BookmarkInput, lang: LangCode | None = None,
                      user=UserDep, session: Session = SessionDep):
        selected = str(content_language(session, user, lang))
        version, blocks = video_blocks(session, user, module_id, selected)
        if data.version != version:
            raise HTTPException(409, "Content changed. Reload the module.")
        if data.block_id not in blocks:
            raise HTTPException(422, "A video block in this module is required")
        if session.bind.dialect.name == "postgresql":
            from sqlalchemy.dialects.postgresql import insert
        else:
            from sqlalchemy.dialects.sqlite import insert
        values = {"content_version": version, "seconds": data.seconds,
                  "updated_at": datetime.now(timezone.utc).replace(tzinfo=None)}
        statement = insert(MediaBookmark).values(user_id=user.id, module_id=module_id,
            block_id=data.block_id, lang=selected, **values)
        session.exec(statement.on_conflict_do_update(index_elements=["user_id", "module_id", "block_id", "lang"], set_=values))
        session.commit()
        return {"version": version, "block_id": data.block_id, "seconds": data.seconds}

    app.include_router(router)
