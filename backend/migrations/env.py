from alembic import context
from sqlalchemy import create_engine, pool

from app.config import Settings
from app.db import Base

url = Settings().connection_url(migration=True)


def include_name(name, type_, parent_names):
    # LangGraph creates and migrates its own checkpoint tables.
    return not (type_ == "table" and name.startswith("checkpoint"))


if context.is_offline_mode():
    context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(url, poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=Base.metadata,
            include_name=include_name,
        )
        with context.begin_transaction():
            context.run_migrations()
