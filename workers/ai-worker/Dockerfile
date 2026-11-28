FROM python:3.13-slim
WORKDIR /app
COPY workers/ai-worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY workers/ai-worker/worker ./worker
USER nobody
CMD ["python", "-m", "worker.main"]
