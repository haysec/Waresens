"""Create the first administrator explicitly from environment; never change an existing account."""
import os
import re
import bcrypt
from sqlmodel import Session, select
from models import User
from models.config import GlobalConfig
from models.organization import Organization

def bootstrap_admin(engine):
    email=os.environ.get("SENSI_ADMIN_EMAIL","").strip().lower()
    password=os.environ.get("SENSI_ADMIN_PASSWORD","")
    with Session(engine) as session:
        org=session.exec(select(Organization).where(Organization.slug=="default")).first()
        if not org:
            org=Organization(name="Default Organization",slug="default")
            session.add(org)
            session.flush()
        if not session.exec(select(GlobalConfig).where(GlobalConfig.organization_id==org.id)).first():
            session.add(GlobalConfig(organization_id=org.id,company_name="Waresens"))
        existing=session.exec(select(User).where(User.email==email)).first() if email else None
        if existing and existing.role!="admin":
            raise RuntimeError("SENSI_ADMIN_EMAIL belongs to an existing non-admin account; choose a different email.")
        if email and not existing:
            if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+",email) or len(email)>255:
                raise RuntimeError("SENSI_ADMIN_EMAIL must be a valid email.")
            if len(password)<12 or len(password.encode())>72:
                raise RuntimeError("SENSI_ADMIN_PASSWORD requires at least 12 characters and at most 72 bytes.")
            session.add(User(email=email,name=os.environ.get("SENSI_ADMIN_NAME","Administration")[:150],
                hashed_password=bcrypt.hashpw(password.encode(),bcrypt.gensalt()).decode(),role="admin",
                organization_id=org.id))
        elif not session.exec(select(User).where(User.role=="admin",User.is_active==True)).first():
            raise RuntimeError("Configure an available administrator. Existing passwords are never reset during startup.")
        session.commit()

