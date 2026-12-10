FROM python:3.13-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    FILES_ROOT=/data/Files \
    PROCESSOR_STORAGE_DIR=/data/Files/data/object-store \
    AGENT_INSIGHTS_DB_PATH=/data/Files/data/agent_insights.sqlite3
COPY services/processor/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY legacy/core ./legacy/core
COPY services ./services
RUN mkdir -p /data/Files
EXPOSE 8001
CMD ["uvicorn", "services.processor.main:app", "--host", "0.0.0.0", "--port", "8001"]
