"""api/cli.py is invoked only via container/server access (docker exec, Coolify Terminal).
No FastAPI route may ever call
add_superadmin/remove_superadmin/list_superadmins — that is what keeps SUPERADMIN account
management off every HTTP path, however privileged the caller.
"""
from pathlib import Path

import pytest
from sqlmodel import Session, SQLModel, create_engine, select

from api import cli
from models import User


def test_superadmin_functions_are_never_referenced_by_the_http_app():
    root = Path(__file__).resolve().parents[1] / "api"
    names = ("add_superadmin", "remove_superadmin", "list_superadmins")
    for path in root.glob("*.py"):
        if path.name == "cli.py":
            continue
        text = path.read_text(encoding="utf-8")
        for name in names:
            assert name not in text, f"{name} must not be referenced from {path.name}"


@pytest.fixture
def database(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'cli.sqlite3'}"
    monkeypatch.setenv("DATABASE_URL", url)
    engine = create_engine(url)
    SQLModel.metadata.create_all(engine)
    return engine


def run(*argv):
    cli.main(list(argv))


def test_add_list_and_remove_superadmin(database, capsys):
    run("add", "superadmin", "-u", "Root@Example.Test", "-p", "a-strong-password-123")
    created = capsys.readouterr().out
    assert "Created superadmin id=" in created

    with Session(database) as session:
        row = session.exec(select(User).where(User.email == "root@example.test")).first()
        assert row.role == "superadmin" and row.organization_id is None

    run("list", "superadmin")
    assert "root@example.test" in capsys.readouterr().out

    run("remove", "superadmin", "-u", "root@example.test", "--force")
    assert "Removed superadmin" in capsys.readouterr().out
    with Session(database) as session:
        assert session.exec(select(User).where(User.email == "root@example.test")).first() is None


def test_add_rejects_invalid_email_and_short_password(database):
    with pytest.raises(SystemExit):
        run("add", "superadmin", "-u", "not-an-email", "-p", "a-strong-password-123")
    with pytest.raises(SystemExit):
        run("add", "superadmin", "-u", "root@example.test", "-p", "short")


def test_add_rejects_duplicate_email(database):
    run("add", "superadmin", "-u", "root@example.test", "-p", "a-strong-password-123")
    with pytest.raises(SystemExit):
        run("add", "superadmin", "-u", "root@example.test", "-p", "another-strong-password")


def test_remove_refuses_to_delete_the_last_superadmin(database):
    run("add", "superadmin", "-u", "root@example.test", "-p", "a-strong-password-123")
    with pytest.raises(SystemExit):
        run("remove", "superadmin", "-u", "root@example.test")
    with Session(database) as session:
        assert session.exec(select(User).where(User.email == "root@example.test")).first() is not None


def test_remove_allows_deleting_a_non_last_superadmin(database):
    run("add", "superadmin", "-u", "root@example.test", "-p", "a-strong-password-123")
    run("add", "superadmin", "-u", "root2@example.test", "-p", "a-strong-password-123")
    run("remove", "superadmin", "-u", "root@example.test")
    with Session(database) as session:
        assert session.exec(select(User).where(User.email == "root@example.test")).first() is None
        assert session.exec(select(User).where(User.email == "root2@example.test")).first() is not None


def test_remove_refuses_a_non_superadmin_account(database):
    with Session(database) as session:
        session.add(User(email="user@example.test", name="User", role="user",
                         organization_id=None, hashed_password="unused"))
        session.commit()
    with pytest.raises(SystemExit):
        run("remove", "superadmin", "-u", "user@example.test")
