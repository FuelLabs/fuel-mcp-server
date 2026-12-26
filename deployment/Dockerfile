FROM node:lts

RUN apt-get update \
 && apt-get install -y \
      python3 \
      g++ \
      make \
      libvips-dev \
      curl \
      unzip \
 && rm -rf /var/lib/apt/lists/*

# Install bun outside /root so the non-root runtime user can execute it.
ENV BUN_INSTALL=/usr/local
RUN curl -fsSL https://bun.sh/install | bash \
 && bun --version

WORKDIR /app

COPY package.json ./
RUN bun install --no-cache
RUN npm install sharp
RUN npm rebuild sharp

COPY src/ ./src/
COPY docs/ ./docs/
COPY sway/ ./sway/
# provideStdContext reads this file at runtime; fail the build if it is missing.
RUN test -s ./sway/std_paths_data.txt

ENV NODE_OPTIONS="--max-old-space-size=2048"

COPY deployment/entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh

 
EXPOSE 3500

# Run as the unprivileged "node" user (uid/gid 1000) from the base image.
# Writable paths at runtime: /tmp (model cache) and the index volume only.
ENV TRANSFORMERS_CACHE_DIR=/tmp/hf-cache \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
USER 1000:1000

ENTRYPOINT ["./entrypoint.sh"]
