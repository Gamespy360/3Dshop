FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
ENV HOST=0.0.0.0
ENV PORT=8080
ENV ORDERS_DIR=/app/orders

WORKDIR /app

COPY server.py ./
COPY config/pricing.json ./config/pricing.json
COPY config/products.json ./config/products.json
COPY public ./public

RUN mkdir -p /app/orders

EXPOSE 8080

CMD ["python", "server.py"]
