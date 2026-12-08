# Use Node.js LTS version
# Build stage
FROM node:22.23.5-slim AS builder

# Set working directory
WORKDIR /app

# Install pnpm globally
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.23.0
RUN npm install -g pnpm@"${PNPM_VERSION}"

# Copy package files
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
COPY shared/booking-completion /shared/booking-completion

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy the rest of the application
COPY frontend/ .

# Build the application
RUN pnpm build

# Runtime stage
FROM node:22.22.2-slim

WORKDIR /app

# => currently we don't have production dependencies, so skipping this step <=
# # Install pnpm in runtime image
# # renovate: datasource=npm depName=pnpm
# ARG PNPM_VERSION=x.y.z
# RUN npm install -g pnpm@"${PNPM_VERSION}"

# Copy built files from builder
COPY --from=builder /app/build ./build
COPY LICENSE ./build/client/LICENSE.txt
COPY scripts/image-inventory.cjs /tmp/image-inventory.cjs
RUN node /tmp/image-inventory.cjs /app /usr/local/lib/node_modules && rm /tmp/image-inventory.cjs
COPY --from=builder /app/package.json ./
# => currently we don't have production dependencies, so skipping these steps <=
# COPY --from=builder /app/pnpm-lock.yaml ./

# => currently we don't have production dependencies, so skipping this step <=
# # Install production dependencies only
# RUN pnpm install --prod --frozen-lockfile

COPY frontend/docker-startup.sh .
RUN chmod +x docker-startup.sh

# Set environment variables
ENV PORT=3000
ENV NODE_ENV=production

EXPOSE 3000

USER node
# Start the application
CMD ["./docker-startup.sh"]
