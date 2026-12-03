# One Dockerfile for every Node service. docker-compose.yml passes SERVICE as a build arg.
# Build context is the repository root so shared/ and contracts/ can be copied in.
FROM node:20-alpine
ARG SERVICE
WORKDIR /app
COPY services/${SERVICE}/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY shared ./shared
COPY contracts ./contracts
COPY services/${SERVICE}/src ./src
ENV NODE_ENV=production
USER node
CMD ["node", "src/index.js"]
