"""Standalone React/API server for containers. No Reflex runtime or production demo seeding."""
import os
import secrets
from pathlib import Path
import uvicorn
from api.main import create_app
from api.bootstrap import bootstrap_admin

def build_app():
    directory = Path(os.environ.get("SENSI_DATA_DIR", ".data")).resolve()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.environ.get("SENSI_DEMO", "").lower() == "true":
        from api.demo import seed_demo
        key_path = directory / "session.key"
        if not key_path.exists():
            key_path.write_text(secrets.token_urlsafe(48), encoding="utf-8")
            key_path.chmod(0o600)
        application = create_app("sqlite:///" + (directory / "demo.sqlite3").as_posix(),
            key_path.read_text(encoding="utf-8").strip(), create_tables=True, secure_cookies=False)
        seed_demo(application.state.engine)
        print("Waresens demonstration ready. Demo accounts are documented in README.md.")
    else:
        os.environ.setdefault("SENSI_REMINDERS_ENABLED", "true")
        application = create_app(create_tables=True)
        bootstrap_admin(application.state.engine)
    return application

if __name__ == "__main__":
    # Container entrypoint must listen on all interfaces; exposure is controlled by Docker and the reverse proxy.
    uvicorn.run(build_app(), host="0.0.0.0", port=8001, proxy_headers=True, forwarded_allow_ips=os.environ.get("SENSI_FORWARDED_ALLOW_IPS", "127.0.0.1"))  # nosec B104

