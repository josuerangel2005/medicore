FROM node:22-alpine

# node:22-alpine is multi-arch; the CI/CD workflow builds linux/arm64 for t4g.
ENV NODE_ENV=production

WORKDIR /app

# Install backend dependencies (no backend lockfile exists yet, so npm install).
COPY backend/package*.json ./backend/
RUN cd backend && npm install --omit=dev

# Copiar código del backend, scripts SQL y frontend estático
COPY backend ./backend
COPY database ./database
COPY frontend ./frontend

WORKDIR /app/backend
EXPOSE 3000

CMD ["npm", "start"]
