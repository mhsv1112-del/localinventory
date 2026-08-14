# Minimal container for the Express + Vite app (backend serves API only)
FROM node:18-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --production
COPY . .
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "server/index.js"]
