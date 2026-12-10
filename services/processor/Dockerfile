FROM python:3.13-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY services/processor/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY legacy/core ./legacy/core
COPY ["legacy/In-Active Data.xlsx", "./legacy/In-Active Data.xlsx"]
COPY ["legacy/Neha_Ma`am Calling Data.xlsx", "./legacy/Neha_Ma`am Calling Data.xlsx"]
COPY services ./services
RUN mkdir -p /data
EXPOSE 8001
CMD ["uvicorn", "services.processor.main:app", "--host", "0.0.0.0", "--port", "8001"]
