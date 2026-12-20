"""Generate local Compose secrets once; never overwrite existing configuration."""
from pathlib import Path
import secrets
target = Path(__file__).resolve().parents[1] / ".env"
if target.exists():
    raise SystemExit(".env already exists; update it manually if needed.")
password = secrets.token_urlsafe(20)
target.write_text(
    "# Local development configuration. Use HTTPS and Secure cookies for public deployments.\n"
    f"POSTGRES_PASSWORD={secrets.token_urlsafe(32)}\n"
    f"SENSI_SECRET_KEY={secrets.token_urlsafe(48)}\n"
    "SENSI_ADMIN_EMAIL=admin@sensiapp.local\n"
    f"SENSI_ADMIN_PASSWORD={password}\n"
    "SENSI_ADMIN_NAME=Administration\n"
    "SENSI_COOKIE_SECURE=false\n"
    "SENSI_PUBLIC_URL=http://localhost:8001\n",
    encoding="utf-8")
target.chmod(0o600)
print("Local .env created. The initial admin credentials are stored there. Do not commit this file.")

