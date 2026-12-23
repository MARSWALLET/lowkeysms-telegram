# Node.js 20 LTS lightweight base image
FROM node:20-alpine AS base

# Set working directo
# Install production dependencies cleanly
RUN npm install --omit=dev --no-audit --no-fund

# Copy application source code
COPY . .

# Set default production environment variables
ENV NODE_ENV=production
ENV PORT=3005

# Expose internal healthcheck server port
EXPOSE 3005

# Define container healthcheck
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:3005/health || exit 1

# Start the Telegram Bot service
CMD ["node", "src/index.js"]
