FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
EXPOSE 8080
ENV PORT=8080
ENV NODE_ENV=production
CMD ["node","--import","./oriSynthetic.mjs","--max-old-space-size=256","--experimental-strip-types","server.ts"]
