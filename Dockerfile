FROM node:22-alpine

WORKDIR /app

# Instalar dependencias del backend
COPY backend/package*.json ./backend/
RUN cd backend && npm install --omit=dev

# Copiar código del backend, scripts SQL y frontend estático
COPY backend ./backend
COPY database ./database
COPY frontend ./frontend

WORKDIR /app/backend
EXPOSE 3000

CMD ["npm", "start"]
