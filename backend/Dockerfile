FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
RUN useradd --create-home director
COPY --chown=director:director app ./app
COPY --chown=director:director migrations ./migrations
COPY --chown=director:director alembic.ini ./
USER director
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
