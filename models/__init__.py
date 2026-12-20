"""SQLModel models — single import point.

Usage:
    from models import User, Team, Course, Module, QuizQuestion, ...
"""

from models.organization import Organization
from models.user import User, Team, FormationProfile
from models.course import Course, Module
from models.quiz import QuizQuestion, QuizAttempt
from models.progress import Progress, Assignment
from models.email_template import EmailTemplate
from models.activity_log import ActivityLog
from models.translation import Translation

__all__ = [
    "Organization",
    "User",
    "Team",
    "FormationProfile",
    "Course",
    "Module",
    "QuizQuestion",
    "QuizAttempt",
    "Progress",
    "Assignment",
    "EmailTemplate",
    "ActivityLog",
    "Translation",
]
