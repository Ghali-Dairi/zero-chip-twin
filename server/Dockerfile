FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY data/bouclier_sweep.json data/trapmap_ports.json ./data/
ENV NODE_ENV=production HMI_HOST=0.0.0.0
EXPOSE 8095
USER node
CMD ["node", "src/index.js"]
