FROM nginxinc/nginx-unprivileged:stable-alpine AS replay
USER root
COPY deploy/replay.conf /etc/nginx/conf.d/default.conf
WORKDIR /srv/replay
COPY visualization/*.js visualization/index.html visualization/style.css ./
COPY visualization/vendor/ ./vendor/
COPY --chmod=0644 visualization/football-games.json ./football-games.seed.json
COPY --chmod=0644 visualization/basketball-games.json ./basketball-games.seed.json
COPY --chmod=0644 visualization/baseball-games.json ./baseball-games.seed.json
RUN mkdir data state basketball-state
USER 101
EXPOSE 8080

FROM python:3.13-slim AS football
WORKDIR /opt/replay
RUN mkdir /state && chown 10001:10001 /state
COPY visualization/sync_football.py visualization/football_store.py visualization/football-worker.py ./
COPY --chmod=0644 visualization/football-games.json ./football-games.seed.json
USER 10001:10001
CMD ["python", "-u", "football-worker.py"]

FROM python:3.13-slim AS basketball
WORKDIR /opt/replay
RUN mkdir /state && chown 10001:10001 /state
COPY visualization/sync_basketball.py visualization/football_store.py ./
COPY --chmod=0644 visualization/basketball-games.json ./basketball-games.seed.json
USER 10001:10001
CMD ["python", "-u", "sync_basketball.py", "--watch", "--seed", "basketball-games.seed.json", "--db", "/state/basketball.sqlite", "--output", "/state/basketball-games.json"]
