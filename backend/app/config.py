from pathlib import Path
from typing import Literal

from pydantic import Field, HttpUrl, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL, make_url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        hide_input_in_errors=True, env_file=Path(__file__).parents[1] / ".env"
    )

    cors_origins: list[HttpUrl] = [
        HttpUrl("http://localhost:3000"),
        HttpUrl("http://127.0.0.1:3000"),
    ]
    database_url: SecretStr = Field(min_length=1)
    migration_database_url: SecretStr | None = None
    jwt_secret: SecretStr = Field(min_length=32)
    cookie_secure: bool = False
    app_env: Literal["development", "production", "test"] = "development"
    otel_exporter_otlp_endpoint: str | None = None
    auth_requests_per_minute: int = Field(default=10, ge=1, le=1000)
    redis_url: SecretStr | None = None
    celery_broker_url: SecretStr | None = None
    ai_requests_per_minute: int = Field(default=30, ge=1, le=10000)
    cache_ttl_seconds: int = Field(default=600, ge=1, le=86400)
    semantic_cache_enabled: bool = True
    semantic_cache_threshold: float = Field(default=0.95, ge=0.9, le=1.0)
    gemini_embedding_usd_per_million: float | None = Field(default=None, ge=0)
    groq_input_usd_per_million: float | None = Field(default=None, ge=0)
    groq_output_usd_per_million: float | None = Field(default=None, ge=0)
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-helium"  # Accepted for compatibility with existing .env files.
    brave_search_api_key: SecretStr | None = None
    groq_api_key: SecretStr | None = None
    groq_model: str = "openai/gpt-oss-20b"

    @model_validator(mode="after")
    def production_defaults(self):
        if self.app_env == "production":
            self.cookie_secure = True
            if not self.redis_url or not self.celery_broker_url:
                raise ValueError("Production requires Redis and a Celery broker.")
            if self.connection_url().get_backend_name() != "postgresql":
                raise ValueError("Production requires PostgreSQL.")
        return self

    def connection_url(self, *, migration: bool = False) -> URL:
        direct = self.migration_database_url if migration else None
        url = make_url((direct or self.database_url).get_secret_value())
        if url.get_backend_name() == "postgresql":
            url = url.set(drivername="postgresql+psycopg")
            if (
                migration
                and not direct
                and url.host
                and url.host.endswith(".neon.tech")
            ):
                url = url.set(host=url.host.replace("-pooler.", ".", 1))
        return url
