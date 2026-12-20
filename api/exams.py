"""Exams: the final exam of a course and thematic exams.

A course's question pool is made of the questions whose `exam_course_id` is that course (they have no
`module_id`, so they never appear in a module's quiz). A final exam draws from its own course's pool; a
thematic exam (a catalogue item of kind "exam") draws from the pools of its source courses. Questions are
drawn by the server when an attempt starts and stored with it, answers are saved as the learner goes, and the
attempt is graded once, at submission or when its time limit is over. Nothing about the right answers reaches
the learner before that; afterwards, corrections follow the exam's `corrections` rule.
"""
import json
import random
from datetime import timedelta

from sqlmodel import select

from models import Course, Module, QuizQuestion
from models.translation import Translation
from api.languages import lookup_chain
from api.platform_models import CourseExam, ExamAttempt, ExamGrant, utcnow

GRACE = timedelta(seconds=60)  # network latency allowance after a time limit
CORRECTIONS = ("after_pass", "always", "never")


def settings_of(session, course):
    return session.get(CourseExam, course.id)


def source_ids(course, settings):
    """Courses whose pools the exam draws from."""
    if course.kind == "exam":
        return [int(value) for value in (settings.source_course_ids or []) if isinstance(value, int)] if settings else []
    return [course.id]


def pool(session, course, settings=None):
    settings = settings or settings_of(session, course)
    ids = source_ids(course, settings)
    if not ids:
        return []
    return list(session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id.in_(ids)).order_by(QuizQuestion.id)).all())


def active(session, course):
    """The exam settings when the exam is enabled and has questions, else None."""
    settings = settings_of(session, course)
    if not settings or not settings.enabled:
        return None
    return settings if pool(session, course, settings) else None


def draw(questions, count, level=None, rng=None):
    """Up to `count` questions of the learner's level or below, spread across the modules (or source courses):
    one per group in turn, groups and questions shuffled, so that every attempt gets a different set."""
    rng = rng or random.SystemRandom()
    eligible = [question for question in questions if level is None or question.level <= level]
    groups = {}
    for question in eligible:
        groups.setdefault((question.exam_course_id, question.exam_module_id), []).append(question)
    buckets = list(groups.values())
    for bucket in buckets:
        rng.shuffle(bucket)
    rng.shuffle(buckets)
    chosen = []
    while len(chosen) < count and any(buckets):
        for bucket in buckets:
            if bucket and len(chosen) < count:
                chosen.append(bucket.pop())
    rng.shuffle(chosen)
    return chosen


def question_translations(session, question_ids, lang):
    """{question_id: {field: value}} along the language fallback chain; {} for French."""
    chain = lookup_chain(lang)
    if not chain or not question_ids:
        return {}
    rows = session.exec(select(Translation).where(Translation.scope == "question", Translation.scope_id.in_(question_ids),
                                                  Translation.lang.in_(chain))).all()
    result = {}
    for row in sorted(rows, key=lambda row: chain.index(row.lang), reverse=True):
        result.setdefault(row.scope_id, {})[row.field] = row.value
    return result


def _choices(question, fields):
    from api.learning_schema import translated_choices
    source = translated_choices(fields.get("choices"), list(question.choices or []))
    return [str(item.get("text", item.get("label", ""))) if isinstance(item, dict) else str(item) for item in (source or [])]


def expected_of(question):
    raw = question.correct_answer
    if question.question_type == "true_false":
        return str(raw).lower() == "true"
    value = json.loads(raw) if isinstance(raw, str) else raw
    if question.question_type == "mcq_multiple":
        return sorted(int(item) for item in (value if isinstance(value, list) else [value]))
    return int(value[0] if isinstance(value, list) else value)


def public_question(question, fields):
    """What the learner sees during the exam: no answer, no explanation."""
    data = {"id": question.id, "type": "mcq_single" if question.question_type == "scenario" else question.question_type,
            "text": fields.get("question_text", question.question_text)}
    if question.question_type != "true_false":
        data["choices"] = _choices(question, fields)
    return data


def is_correct(question, answer):
    if answer is None:
        return False
    expected = expected_of(question)
    if isinstance(expected, list):
        return isinstance(answer, list) and sorted(answer) == expected
    return type(answer) is type(expected) and answer == expected


def valid_answer(question, answer):
    if answer is None:
        return True
    if question.question_type == "true_false":
        return type(answer) is bool
    count = len(question.choices or [])
    if question.question_type == "mcq_multiple":
        return isinstance(answer, list) and len(set(answer)) == len(answer) and all(type(item) is int and 0 <= item < count for item in answer)
    return type(answer) is int and 0 <= answer < count


def grade(session, attempt, questions, threshold):
    """Scores the attempt (weights = question points; unanswered = wrong) and builds its review: per question
    correctness, and the modules / courses whose questions were missed (the topics to review)."""
    by_id = {question.id: question for question in questions}
    raw = maximum = 0
    items, missed = [], {}
    for question_id in attempt.question_ids:
        question = by_id.get(question_id)
        if question is None:
            continue
        answer = attempt.answers.get(str(question_id))
        correct = is_correct(question, answer)
        weight = max(1, question.score or 1)
        maximum += weight
        raw += weight if correct else 0
        items.append({"id": question_id, "correct": correct})
        if not correct:
            key = (question.exam_course_id, question.exam_module_id)
            missed[key] = missed.get(key, 0) + 1
    score = round(raw / maximum * 100, 2) if maximum else 0.0
    topics = []
    for (course_id, module_id), count in sorted(missed.items(), key=lambda item: -item[1]):
        module = session.get(Module, module_id) if module_id else None
        course = session.get(Course, course_id) if course_id else None
        topics.append({"course_id": course_id, "module_id": module.id if module else None,
                       "course_title": course.title if course else "", "module_title": module.title if module else "", "missed": count})
    attempt.score, attempt.raw_score, attempt.max_score = score, raw, maximum
    attempt.passed = score >= threshold
    attempt.review = {"questions": items, "topics": topics, "threshold": threshold}
    attempt.submitted_at = utcnow()


def attempts_of(session, user_id, course_id):
    # By id, in creation order (date ordering is not reliable on SQLite text timestamps).
    return list(session.exec(select(ExamAttempt).where(ExamAttempt.user_id == user_id, ExamAttempt.course_id == course_id)
                             .order_by(ExamAttempt.id)).all())


def allowed_attempts(session, user_id, course_id, settings):
    grants = len(session.exec(select(ExamGrant.id).where(ExamGrant.user_id == user_id, ExamGrant.course_id == course_id)).all())
    return settings.max_attempts + grants


def expired(attempt):
    return attempt.submitted_at is None and attempt.deadline_at is not None and utcnow() > attempt.deadline_at + GRACE


def summary(session, user, course):
    """The learner-facing state of an exam, shared by the course lists and the dashboards."""
    settings = active(session, course)
    if not settings:
        return None
    attempts = attempts_of(session, user.id, course.id)
    done = [attempt for attempt in attempts if attempt.submitted_at is not None]
    passed = next((attempt for attempt in done if attempt.passed), None)
    best = max((attempt.score or 0 for attempt in done), default=None)
    allowed = allowed_attempts(session, user.id, course.id, settings)
    running = next((attempt for attempt in attempts if attempt.submitted_at is None), None)
    return {"enabled": True, "passed": passed is not None, "passed_at": passed.submitted_at if passed else None,
            "best_score": best, "attempts_used": len(done), "attempts_allowed": allowed,
            "in_progress": running is not None, "question_count": settings.question_count,
            "first_score": done[0].score if done else None, "first_passed": bool(done[0].passed) if done else None}


def corrections_visible(settings, attempt, used, allowed):
    if settings.corrections == "always":
        return True
    if settings.corrections == "never":
        return False
    return bool(attempt.passed) or used >= allowed


def start_attempt(session, user, course, settings, level):
    questions = draw(pool(session, course, settings), settings.question_count, level)
    if not questions:
        return None
    now = utcnow()
    attempt = ExamAttempt(user_id=user.id, course_id=course.id, question_ids=[question.id for question in questions], answers={},
                          started_at=now, deadline_at=now + timedelta(minutes=settings.time_limit_minutes) if settings.time_limit_minutes else None)
    session.add(attempt)
    session.flush()
    return attempt


def correction_items(session, attempt, lang):
    """Full corrections: each question with the learner's answer, the expected answer and the explanation."""
    questions = {question.id: question for question in session.exec(select(QuizQuestion).where(QuizQuestion.id.in_(attempt.question_ids or [-1]))).all()}
    fields = question_translations(session, list(questions), lang)
    items = []
    for question_id in attempt.question_ids:
        question = questions.get(question_id)
        if not question:
            continue
        own = fields.get(question_id, {})
        items.append({**public_question(question, own), "answer": attempt.answers.get(str(question_id)), "expected": expected_of(question),
                      "correct": is_correct(question, attempt.answers.get(str(question_id))),
                      "explanation": own.get("explanation_text", question.explanation_text or "")})
    return items


def generated_questions(data):
    """An AI answer (see api/integrations.py) as question values ready to store in a pool: validated, normalised,
    duplicates dropped. Raises ValueError with the reasons when nothing usable remains."""
    rows, seen, problems = [], set(), []
    for index, item in enumerate(data.get("questions", [])):
        kind = item.get("type")
        text = (item.get("text") or "").strip()
        choices = [str(choice).strip() for choice in item.get("choices") or []]
        explanation = (item.get("explanation") or "").strip()
        level = item.get("level") if item.get("level") in (1, 2, 3) else 1
        key = text.lower()
        if not text or key in seen or not explanation:
            problems.append(f"question {index + 1}: missing text or explanation, or duplicate")
            continue
        if kind == "true_false":
            if type(item.get("answer_bool")) is not bool:
                problems.append(f"question {index + 1}: true/false needs answer_bool")
                continue
            correct, choices = "true" if item["answer_bool"] else "false", []
        elif kind in ("mcq_single", "mcq_multiple"):
            answers = sorted(set(item.get("answers") or []))
            if not 2 <= len(choices) <= 8 or any(not choice for choice in choices) or not answers \
                    or any(type(answer) is not int or not 0 <= answer < len(choices) for answer in answers) \
                    or (kind == "mcq_single" and len(answers) != 1):
                problems.append(f"question {index + 1}: invalid choices or answers")
                continue
            correct = json.dumps(answers) if kind == "mcq_multiple" else str(answers[0])
        else:
            problems.append(f"question {index + 1}: unknown type")
            continue
        seen.add(key)
        rows.append({"question_type": kind, "question_text": text, "choices": choices, "correct_answer": correct,
                     "explanation_text": explanation, "level": level, "module_index": item.get("module_index"), "score": 1})
    if not rows:
        raise ValueError("; ".join(problems[:5]) or "No question generated")
    return rows


def generation_schema():
    question = {"type": "object", "additionalProperties": False, "required": ["type", "text", "choices", "answers", "answer_bool",
                                                                                "explanation", "level", "module_index"],
                "properties": {"type": {"type": "string", "enum": ["mcq_single", "mcq_multiple", "true_false"]},
                               "text": {"type": "string"}, "choices": {"type": "array", "items": {"type": "string"}},
                               "answers": {"type": "array", "items": {"type": "integer"}}, "answer_bool": {"type": "boolean"},
                               "explanation": {"type": "string"}, "level": {"type": "integer", "enum": [1, 2, 3]},
                               "module_index": {"type": "integer"}}}
    return {"type": "object", "additionalProperties": False, "required": ["questions"],
            "properties": {"questions": {"type": "array", "items": question}}}


def course_context(session, course, limit=24000):
    """The course as text for the AI: its modules (numbered, as `module_index`), their blocks, and the questions
    already asked in them, so that the exam asks different ones."""
    from api.content import _plain_article
    modules = list(session.exec(select(Module).where(Module.course_id == course.id).order_by(Module.order_index, Module.id)).all())
    parts, asked = [f"Course: {course.title}\n{course.description or ''}"], []
    for index, module in enumerate(modules):
        lines = [f"\n## Module {index}: {module.title}"]
        try:
            raw = json.loads(module.article_fr or "{}")
        except ValueError:
            raw = {}
        for block in raw.get("blocks", []) if isinstance(raw, dict) else []:
            text = " ".join(str(block.get(key) or "") for key in ("title", "body", "transcript", "explanation"))
            for item in block.get("items", []) + block.get("cards", []):
                text += " " + " ".join(str(value) for value in item.values() if isinstance(value, str))
            if block.get("kind") in ("mcq_single", "mcq_multiple", "true_false", "scenario"):
                asked.append(str(block.get("body") or block.get("title") or ""))
            lines.append(text.strip())
        if module.content_type in ("article", "video", "pdf"):
            lines.append(_plain_article(module.article_fr or ""))
        for question in session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module.id)).all():
            asked.append(question.question_text)
        parts.append("\n".join(line for line in lines if line))
    for question in session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course.id)).all():
        asked.append(question.question_text)
    text = "\n".join(parts)[:limit]
    return text, modules, [line for line in asked if line.strip()][:200]
