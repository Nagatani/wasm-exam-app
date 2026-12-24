# Runs scripts/lan.sh on a host without bash (scripts/lan.cmd, Windows). It
# drives the host's Docker through its socket. After a change here, raise the
# tag in lan.cmd.
FROM docker:29-cli
RUN apk add --no-cache bash tzdata
# Names the backups by local time.
ENV TZ=Asia/Tokyo LAN_COMMAND=scripts\\lan.cmd
WORKDIR /repo
ENTRYPOINT ["bash", "scripts/lan.sh"]
