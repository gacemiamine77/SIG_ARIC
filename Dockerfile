# Application Node (API + front-end) — utilisable aussi sur Render (runtime docker)
FROM node:22-slim
WORKDIR /app
COPY package.json ./
RUN npm install --legacy-peer-deps --include=dev
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
USER node
CMD ["npm", "start"]
