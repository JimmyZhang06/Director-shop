import os

DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.environ["REDIS_URL"]
SECRET = os.environ["APP_SECRET_KEY"].encode()
FRONTEND_ORIGIN = os.environ.get("FRONTEND_ORIGIN", "http://localhost:5173")
DEVELOPMENT = os.environ.get("APP_ENV") == "development"
SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USERNAME = os.environ.get("SMTP_USERNAME")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD")
SMTP_STARTTLS = os.environ.get("SMTP_STARTTLS", "true") == "true"
SMTP_ALLOWED_HOSTS = os.environ.get("SMTP_ALLOWED_HOSTS", "smtp.qq.com,smtp.resend.com")
EMAIL_FROM = os.environ["EMAIL_FROM"]

if len(SECRET) < 32:
    raise RuntimeError("APP_SECRET_KEY must contain at least 32 bytes")
if not DEVELOPMENT and not SMTP_STARTTLS and SMTP_PORT != 465:
    raise RuntimeError("SMTP_STARTTLS is required outside development unless SMTP uses implicit TLS on port 465")
