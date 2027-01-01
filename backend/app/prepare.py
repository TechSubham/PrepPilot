"""Run once before a production rollout, outside any API or worker replica."""
from alembic import command
from alembic.config import Config
from langgraph.checkpoint.postgres import PostgresSaver

from .config import Settings


def main():
    settings = Settings()
    command.upgrade(Config("alembic.ini"), "head")
    url = settings.connection_url(migration=True)
    if url.get_backend_name() == "postgresql":
        direct = url.set(drivername="postgresql").render_as_string(hide_password=False)
        with PostgresSaver.from_conn_string(direct) as saver:
            saver.setup()


if __name__ == "__main__":
    main()
