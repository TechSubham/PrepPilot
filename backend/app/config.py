from pathlib import Path

from pydantic import Field, HttpUrl, SecretStr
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
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-helium"  # Accepted for compatibility with existing .env files.
    groq_api_key: SecretStr | None = None
    groq_model: str = "openai/gpt-oss-20b"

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
