"""Operator CLI for tasks that must never be reachable over HTTP.

Invoked only via container/server access (docker exec, a Coolify Terminal, etc.), never by any
FastAPI route. Nothing here ever creates or removes a SUPERADMIN except a
direct `sensi add/remove superadmin` invocation — that stays deliberately excluded from every
API path (see api/superadmin.py), so that no authenticated session, however privileged, can
mint a new platform operator; only someone with direct access to the running container can.
That is also what makes this CLI the right place to bootstrap the very first SUPERADMIN, since
none can log in yet to invite one.

Usage (inside the container):
    sensi add superadmin -u admin@example.com -p "a strong password"
    sensi list superadmin
    sensi remove superadmin -u admin@example.com
"""
import argparse
import os
import sys

import bcrypt
from sqlmodel import Session, create_engine, select

from api.platform import EMAIL_RE
from models import User

def _engine():
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        sys.exit("DATABASE_URL is not set.")
    return create_engine(database_url)


def _hash_password(password):
    if len(password) < 12 or len(password.encode()) > 72:
        sys.exit("Password must be 12 to 72 characters.")
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def add_superadmin(args):
    email = args.email.strip().lower()
    if not EMAIL_RE.fullmatch(email) or len(email) > 255:
        sys.exit("Invalid email address.")
    hashed = _hash_password(args.password)
    with Session(_engine()) as session:
        if session.exec(select(User).where(User.email == email)).first():
            sys.exit(f"An account with email {email} already exists.")
        user = User(email=email, name=(args.name or "Super Admin")[:150], role="superadmin",
                    organization_id=None, hashed_password=hashed)
        session.add(user)
        session.commit()
        session.refresh(user)
        print(f"Created superadmin id={user.id} email={user.email}")


def remove_superadmin(args):
    email = args.email.strip().lower()
    with Session(_engine()) as session:
        user = session.exec(select(User).where(User.email == email)).first()
        if not user:
            sys.exit(f"No account found with email {email}.")
        if user.role != "superadmin":
            sys.exit(f"{email} is not a superadmin (role={user.role}).")
        if not args.force:
            other = session.exec(select(User).where(User.role == "superadmin", User.id != user.id)).first()
            if not other:
                sys.exit("Refusing to remove the last superadmin account. Pass --force to override.")
        from fastapi import HTTPException
        from api.superadmin import release_user_references
        try:
            release_user_references(session, user.id)
        except HTTPException as exc:
            sys.exit(exc.detail)
        session.delete(user)
        session.commit()
        print(f"Removed superadmin {email}")


def list_superadmins(args):
    with Session(_engine()) as session:
        rows = session.exec(select(User).where(User.role == "superadmin").order_by(User.id)).all()
    if not rows:
        print("No superadmin accounts.")
        return
    for row in rows:
        print(f"{row.id}\t{row.email}\t{'active' if row.is_active else 'inactive'}")


RESOURCE_HANDLERS = {
    "superadmin": {"add": add_superadmin, "remove": remove_superadmin, "list": list_superadmins},
}


def build_parser():
    parser = argparse.ArgumentParser(prog="sensi", description="Waresens operator CLI (container-local only)")
    subparsers = parser.add_subparsers(dest="command", required=True)

    add = subparsers.add_parser("add", help="Create an account")
    add.add_argument("resource", choices=["superadmin"])
    add.add_argument("-u", "--email", required=True)
    add.add_argument("-p", "--password", required=True)
    add.add_argument("-n", "--name", default=None)

    remove = subparsers.add_parser("remove", help="Delete an account")
    remove.add_argument("resource", choices=["superadmin"])
    remove.add_argument("-u", "--email", required=True)
    remove.add_argument("--force", action="store_true", help="Allow removing the last superadmin")

    listing = subparsers.add_parser("list", help="List accounts")
    listing.add_argument("resource", choices=["superadmin"])

    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    RESOURCE_HANDLERS[args.resource][args.command](args)


if __name__ == "__main__":
    main()
