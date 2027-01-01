import os
import secrets

# Keep tests independent of developer credentials and the live database.
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["MIGRATION_DATABASE_URL"] = ""
os.environ["JWT_SECRET"] = secrets.token_urlsafe(48)
os.environ["COOKIE_SECURE"] = "false"
os.environ["REDIS_URL"] = ""
os.environ["CELERY_BROKER_URL"] = ""
os.environ["APP_ENV"] = "test"
os.environ["OTEL_EXPORTER_OTLP_ENDPOINT"] = ""
