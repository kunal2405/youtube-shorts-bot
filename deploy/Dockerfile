FROM n8nio/n8n:latest

USER root

# Install FFmpeg, Chromium runtime dependencies, curl, and unzip
RUN apk add --no-cache \
    bash \
    curl \
    unzip \
    ffmpeg \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont

# Install Bun for running scripts/pipeline.mjs and HyperFrames CLI
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash
ENV PATH="/usr/local/bin:${PATH}"

# Point HyperFrames / Puppeteer-style tooling to the installed Chromium binary
ENV CHROME_PATH=/usr/bin/chromium-browser
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

USER node
